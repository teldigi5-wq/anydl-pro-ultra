'use strict';
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { upscalePlan, verifyUpscaledProbe, validateOutputProbe, thumbnailCandidates, webUrl, buildMediaFormats, parseProgress, createProgressTracker, transportArgs, explainFailure, encoderCandidates, probeDirectSize } = require('./media-pipeline.cjs');

const IS_WIN = process.platform === 'win32';

// ---------------------------------------------------------------------------
// Binary resolution: prefer bundled yt-dlp.exe / ffmpeg.exe / ffprobe.exe
// shipped in resources/bin, fall back to whatever is on PATH.
// ---------------------------------------------------------------------------
function bundledBinDir() {
  // Packaged app: resources/bin sits next to the asar (extraResources).
  // Dev mode: <project>/resources/bin
  const packaged = path.join(process.resourcesPath || '', 'bin');
  const dev = path.join(__dirname, '..', 'resources', 'bin');
  if (app.isPackaged && fs.existsSync(packaged)) return packaged;
  if (fs.existsSync(dev)) return dev;
  return packaged;
}

function exeName(base) {
  return IS_WIN ? `${base}.exe` : base;
}

function resolveBinary(base, useSystem) {
  const bundled = path.join(bundledBinDir(), exeName(base));
  if (!useSystem && fs.existsSync(bundled)) {
    return { path: bundled, bundled: true };
  }
  // Fall back to PATH — the OS resolver will find it if installed system-wide.
  return { path: base, bundled: false };
}

function getPaths(settings) {
  const useSystem = !!(settings && settings.useSystemYtDlp);
  return {
    ytdlp: resolveBinary('yt-dlp', useSystem),
    ffmpeg: resolveBinary('ffmpeg', useSystem),
    ffprobe: resolveBinary('ffprobe', useSystem)
  };
}

function getRealesrganPaths() {
  const dir = path.join(bundledBinDir(), 'realesrgan');
  const exe = path.join(dir, exeName('realesrgan-ncnn-vulkan'));
  const modelsDir = path.join(dir, 'models');
  return {
    exe,
    modelsDir,
    available: fs.existsSync(exe) && fs.existsSync(modelsDir)
  };
}

function getAria2Path() {
  const exe = path.join(bundledBinDir(), exeName('aria2c'));
  return { exe, available: fs.existsSync(exe) };
}

function getVersion(binPath) {
  return new Promise((resolve) => {
    execFile(binPath, ['--version'], { timeout: 8000 }, (err, stdout) => {
      if (!err) return resolve((stdout || '').trim().split('\n')[0]);
      execFile(binPath, ['-version'], { timeout: 8000 }, (err2, stdout2) => {
        if (!err2) return resolve((stdout2 || '').trim().split('\n')[0]);
        resolve(null);
      });
    });
  });
}

async function getEngineInfo(settings) {
  const { ytdlp, ffmpeg, ffprobe } = getPaths(settings);
  const [ytdlpVersion, ffmpegVersion, ffprobeVersion] = await Promise.all([
    getVersion(ytdlp.path),
    getVersion(ffmpeg.path), getVersion(ffprobe.path)
  ]);
  return {
    ytdlpPath: ytdlp.path,
    ytdlpBundled: ytdlp.bundled,
    ytdlpVersion,
    ffmpegPath: ffmpeg.path,
    ffmpegBundled: ffmpeg.bundled,
    ffmpegVersion,
    ffprobePath: ffprobe.path, ffprobeVersion
  };
}

function updateYtDlp(settings) {
  const { ytdlp } = getPaths(settings);
  return new Promise((resolve) => {
    execFile(ytdlp.path, ['-U'], { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) return resolve({ ok: false, message: (stderr || err.message || '').trim() });
      resolve({ ok: true, message: (stdout || '').trim() });
    });
  });
}

// ---------------------------------------------------------------------------
// Analyze: run `yt-dlp -j` and map the real metadata into the app's shape.
// ---------------------------------------------------------------------------
const PLATFORM_MAP = {
  youtube: 'YouTube', 'youtube:tab': 'YouTube',
  tiktok: 'TikTok',
  twitter: 'Twitter/X', twitterspaces: 'Twitter/X',
  instagram: 'Instagram',
  vimeo: 'Vimeo',
  twitch: 'Twitch', 'twitch:vod': 'Twitch', 'twitch:clips': 'Twitch',
  reddit: 'Reddit'
};

function guessPlatform(extractorKey) {
  if (!extractorKey) return 'Custom Stream';
  const key = extractorKey.toLowerCase();
  for (const k of Object.keys(PLATFORM_MAP)) {
    if (key.startsWith(k)) return PLATFORM_MAP[k];
  }
  return 'Custom Stream';
}

function runYtDlpJSON(ytdlpPath, url, proxyUrl) {
  return new Promise((resolve, reject) => {
    const args = ['-J', '--no-warnings', '--no-playlist', '--ignore-config'];
    if (proxyUrl) args.push('--proxy', proxyUrl);
    args.push('--', webUrl(url));
    execFile(ytdlpPath, args, { maxBuffer: 64 * 1024 * 1024, timeout: 45000 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || 'yt-dlp failed').split('\n').filter(Boolean).pop() || 'yt-dlp failed';
        return reject(new Error(explainFailure(msg)));
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (e) {
        reject(new Error('Could not parse yt-dlp metadata'));
      }
    });
  });
}

function runYtDlpFlatPlaylist(ytdlpPath, url, proxyUrl) {
  return new Promise((resolve, reject) => {
    const args = ['-J', '--flat-playlist', '--no-warnings', '--ignore-config', '--playlist-items', '1-500'];
    if (proxyUrl) args.push('--proxy', proxyUrl);
    args.push('--', webUrl(url));
    execFile(ytdlpPath, args, { maxBuffer: 128 * 1024 * 1024, timeout: 60000 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || 'yt-dlp failed').split('\n').filter(Boolean).pop() || 'yt-dlp failed';
        return reject(new Error(explainFailure(msg)));
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (e) {
        reject(new Error('Could not parse playlist metadata'));
      }
    });
  });
}

// Real playlist/channel listing: uses --flat-playlist so this is fast (no
// full per-video extraction, just IDs/titles/durations), letting the UI
// show every real video in a playlist or channel before committing to
// downloading any of them.
async function analyzePlaylist(url, settings) {
  const { ytdlp } = getPaths(settings);
  const proxyUrl = settings?.proxyEnabled && settings.proxyUrl ? settings.proxyUrl : null;
  const info = await runYtDlpFlatPlaylist(ytdlp.path, url, proxyUrl);

  const entries = Array.isArray(info.entries) ? info.entries : [];
  if (entries.length === 0) {
    throw new Error('No playlist/channel entries found — this may be a single video, not a playlist.');
  }

  return {
    title: info.title || 'Playlist',
    uploader: info.uploader || info.channel || 'Unknown',
    platform: guessPlatform(info.extractor_key || info.extractor),
    entryCount: entries.length,
    entries: entries.map((e, i) => ({
      index: i + 1,
      id: e.id,
      title: e.title || `Video ${i + 1}`,
      url: e.url || e.webpage_url || (e.id ? `https://www.youtube.com/watch?v=${e.id}` : null),
      durationSeconds: typeof e.duration === 'number' ? Math.round(e.duration) : null,
      uploader: e.uploader || info.uploader || null
    })).filter(e => !!e.url)
  };
}

async function analyzeUrl(url, settings) {
  const { ytdlp } = getPaths(settings);
  const proxyUrl = settings?.proxyEnabled && settings.proxyUrl ? settings.proxyUrl : null;
  const info = await runYtDlpJSON(ytdlp.path, url, proxyUrl);

  await probeDirectSize(webUrl(url), info, proxyUrl);
  const availableFormats = buildMediaFormats(info);

  const subtitlesAvailable = Array.from(new Set([
    ...Object.keys(info.subtitles || {}),
    ...Object.keys(info.automatic_captions || {})
  ]));

  const thumbnails = thumbnailCandidates(info);

  return {
    id: (info.id ? `${info.extractor_key || 'src'}-${info.id}` : 'analysis-' + Date.now()),
    url: webUrl(url),
    title: info.title || 'Untitled',
    creator: info.uploader || info.channel || info.uploader_id || 'Unknown',
    creatorAvatar: info.uploader_url ? undefined : undefined,
    durationSeconds: Math.round(info.duration || 0),
    thumbnailUrl: thumbnails[0] || '',
    thumbnailUrls: thumbnails,
    platform: guessPlatform(info.extractor_key || info.extractor),
    viewCount: typeof info.view_count === 'number' ? `${info.view_count.toLocaleString()} views` : undefined,
    uploadDate: info.upload_date ? formatUploadDate(info.upload_date) : undefined,
    isLive: !!info.is_live,
    availableFormats,
    subtitlesAvailable
  };
}

function formatUploadDate(yyyymmdd) {
  if (!/^\d{8}$/.test(yyyymmdd)) return yyyymmdd;
  const y = yyyymmdd.slice(0, 4), m = yyyymmdd.slice(4, 6), d = yyyymmdd.slice(6, 8);
  return `${y}-${m}-${d}`;
}

// ---------------------------------------------------------------------------
// Downloads: real yt-dlp child processes with progress parsed from stdout.
// ---------------------------------------------------------------------------
const activeProcs = new Map(); // id -> { proc, args, cwd, killedForPause }

let subtitleCooldownUntil = 0;
const SUBTITLE_429_RE = /subtitle.*429|429.*too many requests/i;

function isSubtitleCooldownActive() {
  return Date.now() < subtitleCooldownUntil;
}

function buildDownloadArgs(params) {
  const {
    url, formatSelector, outputDir, container, embedThumbnail, embedSubtitles,
    extractAudio, useSponsorBlock, burnInSubtitles, subtitleLangs,
    concurrentFragments, retries, limitRateKBps, smartTools, proxyUrl,
    useAria2
  } = params;

  const args = ['--newline', '--no-warnings', '--no-playlist', '--ignore-config', '--no-simulate', '--progress',
    '--progress-template', 'download:ANYDL_PROGRESS {"format":%(info.format_id)j,"progress":%(progress)j}',
    '--print', 'after_move:ANYDL_OUTPUT %(filepath)j'];
  const aria2 = useAria2 ? getAria2Path() : { available: false };
  args.push(...transportArgs({ useAria2, aria2Path: aria2.available ? aria2.exe : null, concurrentFragments, retries, limitRateKBps }));
  if (proxyUrl) args.push('--proxy', proxyUrl);

  if (extractAudio) {
    args.push('-f', formatSelector, '-x', '--audio-format', container === 'mp3' ? 'mp3' : 'best', '--audio-quality', '0');
  } else {
    args.push('-f', formatSelector);
    const mergeContainer = ['mp4','mkv','webm'].includes(container) ? container : 'mkv';
    args.push('--merge-output-format', mergeContainer);
  }

  if (embedThumbnail) args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg', '--embed-metadata', '--no-embed-info-json');
  else args.push('--embed-metadata', '--no-embed-info-json');
  // Defensive: never leave sidecar files behind even if a postprocessor bails early.
  args.push('--no-write-info-json', '--no-write-thumbnail', '--no-write-description');
  if (smartTools?.chapterMarkers) args.push('--embed-chapters');

  if ((embedSubtitles || burnInSubtitles) && !isSubtitleCooldownActive()) {
    const langs = (subtitleLangs && subtitleLangs.length ? subtitleLangs : ['en.*']).join(',');
    args.push('--write-subs', '--write-auto-subs', '--sub-langs', langs, '--convert-subs', 'srt');
    // Real protection against YouTube's subtitle-endpoint rate limiting (HTTP 429),
    // which is what turned an otherwise-successful download into a false failure.
    args.push('--sleep-subtitles', '2', '--extractor-retries', '3');
    if (burnInSubtitles) {
      // Burn-in requires a real ffmpeg re-encode pass; embed as soft subs otherwise.
      args.push('--postprocessor-args', 'EmbedSubtitle+ffmpeg:-c:v libx264 -crf 20');
    }
    if (embedSubtitles) args.push('--embed-subs');
  } else if ((embedSubtitles || burnInSubtitles) && isSubtitleCooldownActive()) {
    const minsLeft = Math.ceil((subtitleCooldownUntil - Date.now()) / 60000);
    params.__subtitleSkippedNote = `Subtitles skipped for this download — YouTube rate-limited the subtitle endpoint recently, cooling down for ~${minsLeft} more minute(s) to avoid repeating the failure. The video itself downloads normally.`;
  }

  if (useSponsorBlock && /(^|\.)youtube\.com$|^youtu\.be$/i.test(new URL(url).hostname)) args.push('--sponsorblock-remove', 'all');

  if (smartTools?.trimEnabled && smartTools.trimStart && smartTools.trimEnd) {
    args.push('--download-sections', `*${smartTools.trimStart}-${smartTools.trimEnd}`);
    args.push('--force-keyframes-at-cuts');
  }

  const postArgs = [];
  if (smartTools?.audioNormalize) postArgs.push('-af', 'loudnorm=I=-14:TP=-1.5:LRA=11');
  if (smartTools?.noiseReduction) postArgs.push('-af', 'afftdn=nf=-25');

  if (smartTools?.watermarkRemove && smartTools.watermarkRegion) {
    const r = smartTools.watermarkRegion;
    const x = Math.max(0, Math.min(1, r.xPct / 100));
    const y = Math.max(0, Math.min(1, r.yPct / 100));
    const w = Math.max(0.01, Math.min(1, r.wPct / 100));
    const h = Math.max(0.01, Math.min(1, r.hPct / 100));

    if (smartTools.watermarkMode === 'delogo') {
      postArgs.push('-vf', `delogo=x=iw*${x}:y=ih*${y}:w=iw*${w}:h=ih*${h}`);
    } else {
      // Real crop -> boxblur -> overlay chain: blurs only the selected region, leaves the rest untouched.
      const filterComplex = `[0:v]split=2[bg][fg];[fg]crop=iw*${w}:ih*${h}:iw*${x}:ih*${y},boxblur=12:3[blurred];[bg][blurred]overlay=iw*${x}:ih*${y}`;
      postArgs.push('-filter_complex', filterComplex);
    }
  }

  if (postArgs.length) {
    args.push('--postprocessor-args', `ffmpeg:${postArgs.join(' ')}`);
  }
  if (smartTools?.multiAudioTracks) args.push('--audio-multistreams');
  if (smartTools?.splitByChapters) args.push('--split-chapters');

  const suffix = params.id;
  const outTemplate = path.join(outputDir, '%(title).120B [%(id).40B] [' + suffix + '].%(ext)s');
  args.push('-o', outTemplate);
  args.push('--', webUrl(url));
  return args;
}

function verifiedOutput(dir, candidate) {
  if (typeof candidate !== 'string') return null;
  try {
    const root = fs.realpathSync(dir);
    const full = fs.realpathSync(path.resolve(dir, candidate));
    const relative = path.relative(root, full);
    if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) return null;
    const stat = fs.statSync(full);
    return stat.isFile() && stat.size > 0 ? { filePath: full, finalSizeMB: stat.size / (1024 * 1024) } : null;
  } catch { return null; }
}

function startDownload(id, params, settings, onEvent) {
  if (activeProcs.has(id)) throw new Error('Transfer already running');
  const { ytdlp, ffmpeg, ffprobe } = getPaths(settings);
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error('Invalid transfer ID');
  if (typeof params.formatSelector !== 'string' || !params.formatSelector.trim() || params.formatSelector.length > 1024) throw new Error('Invalid stream selection');
  params = { ...params, id, url: webUrl(params.url) };
  const args = buildDownloadArgs(params);
  onEvent({ id, type: 'log', message: '[engine] Starting selected media streams with ' + path.basename(ytdlp.path) });
  if (params.__subtitleSkippedNote) {
    onEvent({ id, type: 'log', message: `[engine] ${params.__subtitleSkippedNote}` });
  }

  const env = { ...process.env };
  // Make sure yt-dlp can find our bundled ffmpeg for merging/postprocessing.
  env.PATH = `${path.dirname(ffmpeg.path)}${path.delimiter}${env.PATH || ''}`;

  const proc = spawn(ytdlp.path, [...(ffmpeg.bundled ? ['--ffmpeg-location', path.dirname(ffmpeg.path)] : []), ...args], {
    cwd: params.outputDir,
    env,
    windowsHide: true
  });

  activeProcs.set(id, { proc, params });

  let lastFilePath = null;
  let lastErrorLine = null;
  let buffer = '';
  let errorBuffer = '';
  const track = createProgressTracker(params.streams);

  const handleLine = (line) => {
    if (!line || activeProcs.get(id)?.proc !== proc) return;
    if (line.startsWith('ANYDL_PROGRESS ')) {
      const parsed = parseProgress(line);
      const telemetry = parsed && track(parsed);
      if (telemetry) onEvent({ id, type: 'progress', ...telemetry, status: 'downloading' });
      return;
    }
    if (line.startsWith('ANYDL_OUTPUT ')) {
      try { lastFilePath = JSON.parse(line.slice('ANYDL_OUTPUT '.length)); } catch { /* do not trust malformed path */ }
      return;
    }
    onEvent({ id, type: 'log', message: line });
    if (/^ERROR:|^\[error\]/i.test(line)) lastErrorLine = line;

    if (SUBTITLE_429_RE.test(line) && !isSubtitleCooldownActive()) {
      subtitleCooldownUntil = Date.now() + 5 * 60 * 1000;
      onEvent({ id, type: 'log', message: '[engine] YouTube rate-limited the subtitle endpoint (429) — pausing subtitle fetching for 5 minutes across all downloads so this stops recurring. Video downloads are unaffected.' });
    }

    if (/\[Merger\]|\[ffmpeg\]|\[VideoConvertor\]|\[EmbedSubtitle\]|\[Metadata\]/.test(line)) {
      onEvent({ id, type: 'status', status: 'merging', message: line });
    }
  };

  proc.stdout.setEncoding('utf-8');
  proc.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    lines.forEach(handleLine);
  });
  proc.stderr.setEncoding('utf-8');
  proc.stderr.on('data', chunk => {
    errorBuffer += chunk;
    const lines = errorBuffer.split(/\r?\n/);
    errorBuffer = lines.pop() || '';
    lines.forEach(handleLine);
  });

  proc.on('close', async (code) => {
    const entry = activeProcs.get(id);
    if (!entry || entry.proc !== proc) return;
    if (buffer) handleLine(buffer);
    if (errorBuffer) handleLine(errorBuffer);
    if (entry.pausedByUser) {
      activeProcs.delete(id);
      onEvent({ id, type: 'status', status: 'paused', message: 'Paused by user' });
      return;
    }
    const output = verifiedOutput(params.outputDir, lastFilePath);
    if (code === 0 && output) {
      onEvent({ id, type: 'status', status: 'merging', message: 'Checking final media with FFprobe' });
      try {
        const probe = await new Promise((resolve, reject) => {
          execFile(ffprobe.path, ['-v','error','-show_streams','-show_format','-of','json',output.filePath],
            { encoding: 'utf8', timeout: 30000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
              if (error) return reject(error);
              try { resolve(JSON.parse(stdout)); } catch (err) { reject(err); }
            });
        });
        validateOutputProbe(probe, params);
        if (activeProcs.get(id) !== entry) return;
        activeProcs.delete(id);
        if (entry.pausedByUser) onEvent({ id, type:'status', status:'paused', message:'Paused by user' });
        else onEvent({ id, type: 'complete', status: 'completed', ...output });
      } catch (error) {
        if (activeProcs.get(id) !== entry) return;
        activeProcs.delete(id);
        onEvent({ id, type: 'error', status: 'error', message: 'Final media verification failed (file retained): ' + error.message });
      }
    } else {
      activeProcs.delete(id);
      onEvent({ id, type: 'error', status: 'error', message: explainFailure(lastErrorLine || (code === 0 ? 'No verified output file was reported.' : 'yt-dlp exited with code ' + code)) });
    }
  });

  proc.on('error', (err) => {
    if (activeProcs.get(id)?.proc !== proc) return;
    activeProcs.delete(id);
    onEvent({ id, type: 'error', status: 'error', message: err.message });
  });

  return proc;
}

function cancelDownload(id) {
  const entry = activeProcs.get(id);
  if (!entry) return false;
  entry.cancelled = true;
  killProc(entry.proc);
  activeProcs.delete(id);
  return true;
}

function pauseDownload(id) {
  const entry = activeProcs.get(id);
  if (!entry) return false;
  entry.pausedByUser = true;
  killProc(entry.proc);
  // yt-dlp writes .part files and resumes automatically thanks to --continue
  // (which is on by default), so "resume" just re-invokes the same command.
  return true;
}

function killProc(proc) {
  if (!proc || proc.killed) return;
  if (IS_WIN) {
    try { execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F']); } catch { /* ignore */ }
  } else {
    try { proc.kill('SIGTERM'); } catch { /* ignore */ }
  }
}

function isActive(id) {
  return activeProcs.has(id);
}

// ---------------------------------------------------------------------------
// AI Upscale (Real-ESRGAN): real frame extraction -> real neural upscaling ->
// real ffmpeg reassembly. This is genuinely slow, especially without a GPU,
// so we gate it on a real (heuristic) GPU capability check first.
// ---------------------------------------------------------------------------
// Fetches only the real caption/subtitle text for a video (no video download
// at all) — used by the AI video summary feature so it can summarize from
// actual captions rather than guessing from the title alone.
async function fetchCaptionText(url, settings) {
  const { ytdlp } = getPaths(settings);
  const proxyUrl = settings?.proxyEnabled && settings.proxyUrl ? settings.proxyUrl : null;
  const workDir = path.join(os.tmpdir(), 'anydl-captions-' + Date.now());
  fs.mkdirSync(workDir, { recursive: true });
  const cleanup = () => { try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ } };

  try {
    const args = ['--ignore-config', '--skip-download', '--write-auto-subs', '--write-subs', '--sub-langs', 'en.*',
      '--convert-subs', 'srt', '--no-warnings', '--no-playlist', '-o', path.join(workDir, 'caption')];
    if (proxyUrl) args.push('--proxy', proxyUrl);
    args.push('--', webUrl(url));

    await new Promise((resolve, reject) => {
      execFile(ytdlp.path, args, { timeout: 30000, maxBuffer: 16 * 1024 * 1024 }, (err) => {
        // Non-fatal even on error — we check for a real output file next.
        resolve();
      });
    });

    const files = fs.readdirSync(workDir).filter(f => f.endsWith('.srt'));
    if (files.length === 0) {
      cleanup();
      return null; // no real captions available — caller should say so honestly
    }
    const raw = fs.readFileSync(path.join(workDir, files[0]), 'utf-8');
    cleanup();
    // Strip SRT timing/index lines, keep only real spoken text for summarization.
    const text = raw
      .split(/\r?\n\r?\n/)
      .map(block => block.split(/\r?\n/).slice(2).join(' '))
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return text || null;
  } catch (e) {
    cleanup();
    return null;
  }
}

async function checkGpuCapability() {
  try {
    const si = require('systeminformation');
    const graphics = await si.graphics();
    const controllers = graphics.controllers || [];
    const usable = controllers.filter(c => {
      const name = `${c.vendor || ''} ${c.model || ''}`.toLowerCase();
      const isVirtual = /microsoft basic|vmware|virtualbox|parallels|remote desktop/i.test(name);
      const hasMemory = (c.vram || c.vramDynamic || 0) >= 512;
      return !isVirtual && hasMemory;
    });
    return {
      hasCapableGpu: usable.length > 0,
      gpus: controllers.map(c => ({ vendor: c.vendor, model: c.model, vramMB: c.vram || c.vramDynamic || 0 })),
      note: usable.length > 0
        ? null
        : 'No dedicated GPU with usable video memory was detected. Real-ESRGAN needs Vulkan GPU acceleration to run at a reasonable speed — on CPU it can take many minutes per short clip, so this is disabled.'
    };
  } catch (e) {
    return { hasCapableGpu: false, gpus: [], note: 'Could not query GPU info: ' + e.message };
  }
}

function ffprobeGetFps(ffprobePath, inputPath) {
  return new Promise((resolve) => {
    execFile(ffprobePath, [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=r_frame_rate', '-of', 'csv=p=0', inputPath
    ], { timeout: 15000 }, (err, stdout) => {
      if (err) return resolve(30);
      const raw = (stdout || '').trim(); // e.g. "30000/1001"
      const [num, den] = raw.split('/').map(Number);
      const fps = den ? num / den : Number(raw);
      resolve(Number.isFinite(fps) && fps > 0 ? fps : 30);
    });
  });
}

function countFiles(dir) {
  try { return fs.readdirSync(dir).filter(f => f.endsWith('.png')).length; } catch { return 0; }
}

// Drain child-process streams so an encoder cannot stall on a full pipe.
function runProcess(executable, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore','ignore','pipe'] });
    let tail = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { tail = (tail + chunk).slice(-4000); });
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error('Process exited ' + code + ': ' + tail.slice(-350))));
  });
}
function availableEncoders(ffmpeg) {
  return new Promise(resolve => execFile(ffmpeg, ['-hide_banner','-encoders'], { timeout: 10000 }, (err, stdout) => resolve(err ? [] : (stdout || '').split(/\r?\n/).map(line => line.trim().split(/\s+/)[1]).filter(Boolean))));
}
function probeMedia(probePath, filePath) {
  return new Promise((resolve,reject)=>execFile(probePath,['-v','error','-show_streams','-show_format','-of','json',filePath],
    {encoding:'utf8',timeout:30000,windowsHide:true,maxBuffer:4*1024*1024},(error,stdout)=>{
      if(error) return reject(error);
      try {resolve(JSON.parse(stdout));} catch(err) {reject(err);}
    }));
}
async function runUpscale(id, inputPath, settings, onEvent, crf = 20, requestedScale = 2) {
  const original = { filePath: inputPath, finalSizeMB: fs.statSync(inputPath).size / (1024 * 1024) };
  const report = (message, processingProgress) => onEvent({ id, type: 'status', status: 'post-processing', message, processingProgress });
  const esrgan = getRealesrganPaths();
  if (!esrgan.available) { report('[upscale] Real-ESRGAN binary or models unavailable; original kept.'); return original; }
  const gpuCheck = await checkGpuCapability();
  if (!gpuCheck.hasCapableGpu) { report('[upscale] No usable GPU detected; original kept.'); return original; }
  const { ffmpeg, ffprobe } = getPaths(settings);
  let workDir;
  try {
    const plan = upscalePlan(await probeMedia(ffprobe.path,inputPath),requestedScale);
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anydl-upscale-'));
    const framesDir = path.join(workDir, 'frames');
    const upscaledDir = path.join(workDir, 'upscaled');
    fs.mkdirSync(framesDir); fs.mkdirSync(upscaledDir);
    const outputPath = inputPath.replace(/(\.[^.]+)$/, '_upscaled_' + plan.scale + 'x.mkv');
    const tempOutput = path.join(workDir, 'result.mkv');
    report('[upscale] Extracting source frames…', 0);
    const fps = await ffprobeGetFps(ffprobe.path, inputPath);
    await runProcess(ffmpeg.path, ['-v','error','-i',inputPath,'-map','0:v:0','-vf','fps='+fps,path.join(framesDir,'frame_%06d.png')]);
    const totalFrames = countFiles(framesDir);
    if (totalFrames === 0) throw new Error('No source video frames extracted.');
    report('[upscale] Neural processing of ' + totalFrames + ' frames…', 10);
    const timer = setInterval(() => {
      const done = countFiles(upscaledDir);
      report('[upscale] Real-ESRGAN: ' + done + '/' + totalFrames + ' frames', Math.min(90, 10 + Math.round(done / totalFrames * 80)));
    }, 2000);
    try {
      await runProcess(esrgan.exe, ['-i',framesDir,'-o',upscaledDir,'-n','realesrgan-x4plus','-s',String(plan.modelScale),'-m',esrgan.modelsDir]);
    } finally { clearInterval(timer); }
    if (countFiles(upscaledDir) !== totalFrames) throw new Error('Incomplete upscaled frame set.');
    const encoders = await availableEncoders(ffmpeg.path);
    let encoded = false;
    for (const candidate of encoderCandidates(gpuCheck.gpus, crf, encoders)) {
      report('[upscale] Encoding using ' + candidate.name, 90);
      try {
        await runProcess(ffmpeg.path, ['-v','error','-y','-framerate',String(fps),'-i',path.join(upscaledDir,'frame_%06d.png'),'-i',inputPath,
          '-map','0:v:0','-map','1:a?','-map','1:s?','-map_metadata','1',...candidate.args,...(plan.filter ? ['-vf',plan.filter] : []),'-pix_fmt','yuv420p','-c:a','copy','-c:s','copy',tempOutput]);
        if (fs.statSync(tempOutput).size <= 0) throw new Error('Empty encoder output');
        verifyUpscaledProbe(await probeMedia(ffprobe.path,tempOutput),plan);
        encoded = true; break;
      } catch (error) {
        report('[upscale] ' + candidate.name + ' failed; trying next supported encoder: ' + error.message, 90);
        try { fs.rmSync(tempOutput, { force:true }); } catch { /* cleanup below */ }
      }
    }
    if (!encoded) throw new Error('No encoder successfully completed the output.');
    fs.copyFileSync(tempOutput, outputPath, fs.constants.COPYFILE_EXCL);
    report('[upscale] Upscaled video saved; source preserved.', 100);
    return { filePath: outputPath, finalSizeMB: fs.statSync(outputPath).size / (1024 * 1024) };
  } catch (error) {
    report('[upscale] Failed; original preserved: ' + error.message);
    return original;
  } finally {
    if (workDir) try { fs.rmSync(workDir, { recursive:true, force:true }); } catch { /* optional cleanup */ }
  }
}

module.exports = {
  getEngineInfo,
  checkGpuCapability,
  runUpscale,
  updateYtDlp,
  analyzeUrl,
  analyzePlaylist,
  fetchCaptionText,
  startDownload,
  cancelDownload,
  pauseDownload,
  isActive,
  activeCount: () => activeProcs.size,
  getPaths
};
