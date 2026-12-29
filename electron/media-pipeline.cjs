'use strict';
const MIB = 1024 * 1024;
const number = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
const positive = n => (number(n) || 0) > 0 ? n : null;

function webUrl(value) {
  if (typeof value !== 'string' || value.length > 16384) throw new Error('Enter a valid HTTP or HTTPS media URL.');
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error('Enter a valid HTTP or HTTPS media URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only HTTP or HTTPS URLs without embedded credentials are supported.');
  return url.href;
}

function thumbnailCandidates(info) {
  const candidates = [info.thumbnail, ...(Array.isArray(info.thumbnails) ? [...info.thumbnails].sort((a,b) => ((b?.width || 0) * (b?.height || 0)) - ((a?.width || 0) * (a?.height || 0))).map(t => t?.url) : [])];
  const urls = new Set();
  for (const value of candidates) {
    try { urls.add(webUrl(value)); } catch { /* ignore invalid extractor metadata */ }
    if (urls.size >= 8) break;
  }
  return [...urls];
}

function sourceBytes(format, duration) {
  if (positive(format?.filesize)) return { bytes: format.filesize, exact: true };
  if (positive(format?.filesize_approx)) return { bytes: format.filesize_approx, exact: false };
  const rate = positive(format?.tbr) || positive(format?.vbr) || positive(format?.abr);
  return { bytes: rate && positive(duration) ? Math.round(rate * 1000 * duration / 8) : null, exact: false };
}
const hasVideo = f => typeof f.vcodec === 'string' && f.vcodec !== 'none';
const hasAudio = f => typeof f.acodec === 'string' && f.acodec !== 'none';
const codec = (value, audio = false) => {
  if (!value || value === 'none') return audio ? 'none' : 'copy';
  const v = value.toLowerCase();
  if (/^av01|^av1/.test(v)) return 'av01';
  if (/^vp0?9/.test(v)) return 'vp9';
  if (/^hev|^hvc|^h265/.test(v)) return 'hevc';
  if (/^avc|^h264/.test(v)) return 'avc1';
  if (/^mp4a|^aac/.test(v)) return 'mp4a';
  if (/^opus/.test(v)) return 'opus';
  if (/^flac/.test(v)) return 'flac';
  return audio ? 'unknown' : 'copy';
};
const heightLabel = h => h === 4320 ? '4320p (8K)' : h === 2160 ? '2160p (4K)' : h === 1440 ? '1440p (2K)' : positive(h) ? h + 'p' : 'Source quality';
const safeId = f => typeof f?.format_id === 'string' && /^[a-zA-Z0-9_.-]+$/.test(f.format_id);
const supported = f => f && !f.has_drm && safeId(f) && (hasVideo(f) || hasAudio(f) || (f.vcodec == null && f.acodec == null));
function containerFor(video, audio) {
  if (!audio) return typeof video.ext === 'string' && /^[a-z0-9]{1,8}$/i.test(video.ext) ? video.ext : 'source';
  if (video.ext === 'webm' && audio.ext === 'webm') return 'webm';
  if (video.ext === 'mp4' && ['m4a','mp4'].includes(audio.ext)) return 'mp4';
  return 'mkv';
}
function makeFormat(video, audio, duration, audioOnly = false) {
  const streams = [video, ...(audio ? [audio] : [])].map(f => ({ id: f.format_id, ...sourceBytes(f, duration) }));
  const measured = streams.every(s => s.bytes !== null);
  const total = measured ? streams.reduce((sum, s) => sum + s.bytes, 0) / MIB : null;
  const exact = measured && streams.every(s => s.exact);
  return {
    formatId: streams.map(s => s.id).join('+'),
    resolution: audioOnly ? 'Audio Only' : heightLabel(video.height),
    fps: positive(video.fps) || 0,
    videoCodec: audioOnly ? 'copy' : codec(video.vcodec),
    audioCodec: codec((audio || video).acodec, true),
    ext: containerFor(video, audio),
    baseBitrateKbps: Math.round([video, ...(audio ? [audio] : [])].reduce((sum,f) => sum + (positive(f.tbr) || positive(f.vbr) || positive(f.abr) || 0), 0)),
    exactSizeMB: exact ? total : null,
    estimatedSizeMB: !exact ? total : null,
    streams,
    note: audio ? 'Separate video + audio streams' : audioOnly ? 'Source audio stream' : 'Source stream'
  };
}
function buildMediaFormats(info) {
  if (info.has_drm === true) throw new Error('Protected media is not supported. Use an authorized download provided by the site.');
  const raw = Array.isArray(info.formats) && info.formats.length ? info.formats : [info];
  const formats = raw.filter(supported);
  if (!formats.length) throw new Error(raw.some(f => f?.has_drm) ? 'Protected media is not supported. Use an authorized download provided by the site.' : 'No supported media streams were reported.');
  const audio = formats.filter(f => hasAudio(f) && !hasVideo(f)).sort((a,b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0));
  const videos = formats.filter(f => hasVideo(f) || (!hasAudio(f) && f.vcodec == null && f.acodec == null))
    .sort((a,b) => (b.height || 0) - (a.height || 0) || (b.fps || 0) - (a.fps || 0) || (b.tbr || 0) - (a.tbr || 0));
  const result = [];
  const ids = new Set();
  for (const f of videos) {
    const pair = hasVideo(f) && !hasAudio(f) ? audio.find(a => (f.ext === 'webm' && a.ext === 'webm') || (f.ext === 'mp4' && a.ext === 'm4a')) || audio[0] : undefined;
    const plan = makeFormat(f, pair, info.duration);
    if (!ids.has(plan.formatId)) { result.push(plan); ids.add(plan.formatId); }
  }
  for (const a of audio) {
    const plan = makeFormat(a, undefined, info.duration, true);
    if (!ids.has(plan.formatId)) { result.push(plan); ids.add(plan.formatId); }
  }
  return result;
}

function parseProgress(line) {
  if (!line.startsWith('ANYDL_PROGRESS ')) return null;
  try {
    const parsed = JSON.parse(line.slice('ANYDL_PROGRESS '.length));
    const p = parsed.progress;
    if (!p || !['downloading','finished'].includes(p.status)) return null;
    const key = typeof parsed.format === 'string' ? parsed.format : typeof p.filename === 'string' ? p.filename : 'stream';
    const bytes = number(p.downloaded_bytes);
    const exact = positive(p.total_bytes);
    const estimate = positive(p.total_bytes_estimate);
    const total = exact || estimate || (p.status === 'finished' ? positive(bytes) : null);
    return { key, filename: typeof p.filename === 'string' ? p.filename : '', bytes: bytes ?? (p.status === 'finished' ? total : null), total, exact: !!exact || (p.status === 'finished' && total !== null && total === bytes), speed: number(p.speed), eta: number(p.eta) };
  } catch { return null; }
}

function createProgressTracker(planned = []) {
  const streams = new Map();
  for (const s of Array.isArray(planned) ? planned : []) {
    if (typeof s?.id === 'string') streams.set(s.id, { bytes: 0, total: positive(s.bytes), exact: !!s.exact });
  }
  return update => {
    if (!update || update.bytes === null) return null;
    // A sole combined stream may expose a filename rather than the format ID.
    // Do not double count a planned stream if yt-dlp doesn't label it identically.
    let key = update.key;
    // yt-dlp may emit the combined selector, while the per-stream output
    // filename contains .f<format_id>. Use that identity where available.
    for (const id of streams.keys()) {
      if (update.filename?.includes('.f' + id + '.')) { key = id; break; }
    }
    if (!streams.has(key) && streams.size === 1) {
      const old = [...streams.entries()][0];
      if (old[1].bytes === 0) { streams.delete(old[0]); streams.set(key, old[1]); }
    }
    if (!streams.has(key) && planned.length > 1) {
      const remaining = [...streams.entries()].filter(([,value]) => value.bytes === 0);
      if (remaining.length === 1) key = remaining[0][0];
      else return { percent:null, downloadedMB:update.bytes / MIB, totalMB:null, totalExact:false, speedMBps:update.speed === null ? null : update.speed / MIB, eta:null };
    }
    const previous = streams.get(key);
    const total = update.total || previous?.total || null;
    const exact = update.total ? update.exact : previous?.exact || false;
    streams.set(key, { bytes: update.bytes, total, exact });
    const values = [...streams.values()];
    const downloaded = values.reduce((sum, s) => sum + s.bytes, 0);
    const known = values.every(s => s.total !== null);
    const totalBytes = known ? values.reduce((sum, s) => sum + Math.max(s.bytes, s.total), 0) : null;
    const percent = totalBytes ? Math.min(99.9, downloaded / totalBytes * 100) : null;
    const eta = totalBytes && update.speed > 0 ? Math.ceil(Math.max(0, totalBytes - downloaded) / update.speed) : null;
    return {
      percent, downloadedMB: downloaded / MIB, totalMB: totalBytes === null ? null : totalBytes / MIB,
      totalExact: known && values.every(s => s.exact), speedMBps: update.speed === null ? null : update.speed / MIB,
      eta: eta === null ? null : String(Math.floor(eta / 60)) + ':' + String(eta % 60).padStart(2,'0')
    };
  };
}

function validateOutputProbe(probe, params) {
  const tracks = (Array.isArray(probe?.streams) ? probe.streams : []).filter(track => !track.disposition?.attached_pic);
  const has = kind => tracks.some(track => track.codec_type === kind);
  if (!has('audio') && !has('video')) throw new Error('No playable audio or video stream');
  if ((params.extractAudio || params.resolution === 'Audio Only') && !has('audio')) throw new Error('Missing audio stream');
  if (!params.extractAudio && params.resolution && params.resolution !== 'Audio Only' && params.resolution !== 'Source quality' && !has('video')) throw new Error('Missing video stream');
  if (!params.extractAudio && params.streams?.length > 1 && !has('audio')) throw new Error('Missing merged audio stream');
  const expected = positive(params.expectedDurationSeconds);
  const actual = Number(probe?.format?.duration);
  // Only compare when metadata describes the full, unedited, finite source.
  // Allow container/metadata rounding and timestamp differences.
  if (expected && Number.isFinite(actual) && actual < expected - Math.max(2, expected * 0.03))
    throw new Error('Partial media: expected approximately ' + expected + 's, got ' + actual.toFixed(2) + 's');
}

function transportArgs({ useAria2, aria2Path, concurrentFragments, retries, limitRateKBps }) {
  const clamp = (n, fallback, max) => Number.isFinite(n) ? Math.max(1, Math.min(max, Math.floor(n))) : fallback;
  const parallel = clamp(concurrentFragments, 4, 32);
  const connections = Math.min(16, parallel);
  const retry = clamp(retries, 5, 20);
  const capped = positive(limitRateKBps);
  const args = ['--continue','--retries',String(retry),'--fragment-retries',String(retry),'--abort-on-unavailable-fragments','--concurrent-fragments',String(parallel),'--socket-timeout','30'];
  // Native HLS/DASH keeps protocol-specific handling and resume.
  if (useAria2 && aria2Path && !capped) {
    args.push('--downloader', 'http,https:' + aria2Path, '--downloader-args', 'aria2c:-x ' + connections + ' -s ' + connections + ' -k 1M --file-allocation=none');
  }
  if (capped) args.push('--limit-rate', Math.max(1,Math.floor(capped)) + 'K');
  return args;
}
function explainFailure(message) {
  const text = String(message || '');
  if (/drm|protected media/i.test(text)) return 'Protected media is not supported. Use the site’s authorized download option.';
  if (/\b(401|403)\b|sign in|login required|private video/i.test(text)) return 'The source requires access or refused this request. Use an authorized public download link.';
  if (/\b429\b|too many requests/i.test(text)) return 'The source rate-limited the request. Wait before retrying.';
  if (/unsupported url|no suitable extractor/i.test(text)) return 'This site is not currently supported by the installed extractor. Check for an official download or extractor update.';
  return text || 'Download failed.';
}
async function probeDirectSize(url, info, proxyUrl, fetcher = globalThis.fetch) {
  // Only probe the exact URL requested by the user and only for direct files.
  // Never probe extractor-discovered URLs, redirects, manifests or proxy sessions.
  if (proxyUrl || typeof fetcher !== 'function') return;
  const formats = Array.isArray(info.formats) && info.formats.length ? info.formats : [info];
  const direct = formats.filter(f => f.url === url && ['http','https'].includes(f.protocol) && !f.has_drm && !positive(f.filesize));
  if (!direct.length) return;
  try {
    const response = await fetcher(webUrl(url), { method:'HEAD', redirect:'manual', signal:AbortSignal.timeout(5000), headers:{'Accept-Encoding':'identity'} });
    const size = Number(response.headers.get('content-length'));
    const type = response.headers.get('content-type') || '';
    const encoding = response.headers.get('content-encoding');
    if (response.ok && Number.isSafeInteger(size) && size > 0 && /^(video|audio)\//i.test(type) && (!encoding || encoding === 'identity')) {
      direct.forEach(f => { f.filesize = size; });
    }
  } catch { /* size remains unknown; download progress may establish it later */ }
}
function upscalePlan(probe, requestedScale = 2) {
  const video = probe?.streams?.find(stream=>stream.codec_type==='video' && !stream.disposition?.attached_pic);
  const width = video?.width, height = video?.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new Error('Cannot determine source video dimensions.');
  const scale = requestedScale === 4 ? 4 : 2;
  // The bundled general-purpose network is a native 4x model. For 2x output
  // downsample the native result, rather than passing an incompatible model scale.
  if (Math.max(width,height)*4 > 8192 || width*height*16 > 34000000) throw new Error('Source is too large for the bounded 4x intermediate. Original retained.');
  return {scale,width:width*scale,height:height*scale,modelScale:4,
    filter:scale===2 ? 'scale=iw/2:ih/2:flags=lanczos' : null,
    audioTracks:probe.streams.filter(stream=>stream.codec_type==='audio').length,
    duration:Number(probe.format?.duration)||0};
}
function verifyUpscaledProbe(probe, plan) {
  validateOutputProbe(probe,{resolution:'1080p',expectedDurationSeconds:plan.duration});
  const video=probe.streams.find(stream=>stream.codec_type==='video' && !stream.disposition?.attached_pic);
  if (video.width!==plan.width || video.height!==plan.height) throw new Error('Upscale output dimensions do not match requested scale.');
  if (probe.streams.filter(stream=>stream.codec_type==='audio').length < plan.audioTracks) throw new Error('Upscaled file is missing original audio tracks.');
}
function encoderCandidates(gpus, crf, available) {
  const quality = Number.isFinite(crf) ? Math.max(16, Math.min(32, Math.round(crf))) : 20;
  const names = (gpus || []).map(g => (String(g.vendor || '') + ' ' + String(g.model || '')).toLowerCase()).join(' ');
  const candidates = [];
  if (/nvidia|geforce|quadro/.test(names) && available.includes('h264_nvenc')) candidates.push({ name:'h264_nvenc', args:['-c:v','h264_nvenc','-preset','p5','-rc','vbr','-cq',String(quality),'-b:v','0'] });
  if (/intel/.test(names) && available.includes('h264_qsv')) candidates.push({ name:'h264_qsv', args:['-c:v','h264_qsv','-global_quality',String(quality)] });
  if (/amd|radeon/.test(names) && available.includes('h264_amf')) candidates.push({ name:'h264_amf', args:['-c:v','h264_amf','-rc','cqp','-qp_i',String(quality),'-qp_p',String(quality)] });
  candidates.push({ name:'libx264', args:['-c:v','libx264','-preset','medium','-crf',String(quality)] });
  return candidates;
}
module.exports = { upscalePlan, verifyUpscaledProbe, validateOutputProbe, thumbnailCandidates, webUrl, sourceBytes, buildMediaFormats, parseProgress, createProgressTracker, transportArgs, explainFailure, encoderCandidates, probeDirectSize };
