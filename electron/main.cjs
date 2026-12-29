'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store.cjs');
const engine = require('./engine.cjs');
const aiAgent = require('./aiAgent.cjs');
const { isLocalProvider, localClient } = require('./local-ai.cjs');
const subtitleGrant = require('./subtitle-ai.cjs').createSubtitleGrant();
const { isLocalDevUrl, isTrustedMainNavigation, allowedExternalBrowserLink } = require('./app-navigation.cjs');
const { authorizeWebviewAttach } = require('./webview-policy.cjs');

// Real fix for GPU-driven black-screen/render crashes some Windows machines
// hit with Electron apps (usually integrated GPU + webview/backdrop-filter
// combinations). Must run before app.whenReady(). Off by default since it
// costs some rendering performance; opt-in via Settings if you hit a black
// screen.
if (store.getAll().disableHardwareAcceleration) {
  app.disableHardwareAcceleration();
}

let mainWindow = null;
let statsInterval = null;
let si = null; // lazy-loaded `systeminformation`

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#080b11',
    title: 'AnyDL Pro Ultra',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true
    }
  });

  Menu.setApplicationMenu(null);

  const requestedDevUrl = process.env.VITE_DEV_SERVER_URL;
  const devServerUrl = requestedDevUrl && isLocalDevUrl(requestedDevUrl) ? requestedDevUrl : null;
  if (requestedDevUrl && !devServerUrl) console.warn('[security] Ignoring non-loopback Vite dev server URL.');
  const trustedFile = path.join(__dirname, '..', 'dist', 'index.html');
  // Defense in depth: the embedded page never chooses its own privileged preload.
  // Enforce Chromium sandbox even for the trusted app UI; the preload uses
  // only the Electron IPC/contextBridge shim and no Node.js filesystem APIs.
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    if (!authorizeWebviewAttach(webPreferences, params,
      path.join(__dirname, 'webview-preload.cjs'), BROWSER_PARTITION)) {
      event.preventDefault();
    }
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedMainNavigation(url, trustedFile, devServerUrl)) event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (allowedExternalBrowserLink(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(trustedFile);
  }

  mainWindow.on('closed', () => { mainWindow = null; });

  // Real self-healing for the exact "whole UI goes black" failure mode:
  // if Chromium's renderer or GPU process dies mid-session (the common
  // real-world trigger on Windows is a GPU driver hiccup under heavy
  // compositing load — webview + backdrop-filter blur are both real GPU
  // cost), Electron leaves a blank black window with no automatic
  // recovery. We detect that and reload the page ourselves.
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[recovery] Renderer process gone:', details.reason, '— reloading window.');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.reload();
    }
  });
  mainWindow.on('unresponsive', () => {
    console.error('[recovery] Window became unresponsive.');
  });
  mainWindow.on('responsive', () => {
    console.log('[recovery] Window responsive again.');
  });
}

const BROWSER_PARTITION = 'persist:anydl-browser';
const seenMediaUrls = new Set();

const MEDIA_URL_RE = /\.(m3u8|mpd|mp4|webm|mov|m4a|mp3)(\?|#|$)/i;
const MEDIA_HOST_RE = /googlevideo\.com|videoplayback|\/manifest\b|\/hls\b|\/dash\b/i;
const MEDIA_CT_RE = /video\/|audio\/|application\/vnd\.apple\.mpegurl|application\/x-mpegurl|application\/dash\+xml/i;

function guessMediaKind(url, contentType) {
  const ct = (contentType || '').toLowerCase();
  if (/m3u8|mpegurl/i.test(url) || ct.includes('mpegurl')) return 'HLS Manifest (.m3u8)';
  if (/\.mpd/i.test(url) || ct.includes('dash+xml')) return 'DASH Manifest (.mpd)';
  if (/\.mp4/i.test(url) || ct.includes('video/mp4')) return 'MP4 Video';
  if (/\.webm/i.test(url) || ct.includes('video/webm')) return 'WebM Video';
  if (/\.(m4a|mp3)/i.test(url) || ct.startsWith('audio/')) return 'Audio Stream';
  return 'Media Stream';
}

async function applyProxyToSession(ses) {
  const settings = store.getAll();
  try {
    if (settings.proxyEnabled && settings.proxyUrl) {
      await ses.setProxy({ proxyRules: settings.proxyUrl });
    } else {
      await ses.setProxy({ mode: 'direct' });
    }
  } catch (e) {
    console.error('[proxy] failed to apply', e);
  }
}

function setupBrowserNetworkSniffer() {
  const { session } = require('electron');
  const ses = session.fromPartition(BROWSER_PARTITION);
  applyProxyToSession(ses);

  ses.webRequest.onHeadersReceived((details, callback) => {
    try {
      const headers = details.responseHeaders || {};
      const ctKey = Object.keys(headers).find(k => k.toLowerCase() === 'content-type');
      const contentType = ctKey ? headers[ctKey][0] : '';

      const urlMatches = MEDIA_URL_RE.test(details.url) || MEDIA_HOST_RE.test(details.url);
      const ctMatches = MEDIA_CT_RE.test(contentType || '');

      if ((urlMatches || ctMatches) && !seenMediaUrls.has(details.url)) {
        seenMediaUrls.add(details.url);
        if (seenMediaUrls.size > 500) seenMediaUrls.clear(); // basic memory cap for long sessions
        send('browser:media-detected', {
          url: details.url,
          kind: guessMediaKind(details.url, contentType),
          contentType: contentType || null,
          resourceType: details.resourceType,
          timestamp: Date.now()
        });
      }
    } catch { /* never let a sniffing error break the actual page load */ }
    callback({});
  });
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function applyAutoStart(enabled) {
  try {
    app.setLoginItemSettings({
      openAtLogin: !!enabled,
      path: process.execPath
    });
  } catch (e) {
    console.error('[autostart] failed', e);
  }
}

async function ensureDownloadDir() {
  const settings = store.getAll();
  if (!settings.downloadPath) {
    const def = path.join(app.getPath('downloads'), 'AnyDL Pro Ultra');
    store.set('downloadPath', def);
  }
  const dir = store.getAll().downloadPath;
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
  return dir;
}

let clipboardWatchTimer = null;
let lastClipboardText = '';
const URL_DETECT_RE = /^https?:\/\/[^\s]+$/i;

function startClipboardWatch() {
  if (clipboardWatchTimer) return;
  const { clipboard } = require('electron');
  clipboardWatchTimer = setInterval(() => {
    if (!store.getAll().clipboardWatch) return;
    try {
      const text = (clipboard.readText() || '').trim();
      if (text && text !== lastClipboardText && URL_DETECT_RE.test(text)) {
        lastClipboardText = text;
        send('clipboard:url-detected', text);
      } else if (text) {
        lastClipboardText = text;
      }
    } catch { /* clipboard can throw on some platforms/states — ignore */ }
  }, 1500);
}

function startSystemStats() {
  if (statsInterval) return;
  statsInterval = setInterval(async () => {
    try {
      if (!si) si = require('systeminformation');
      const [cpu, mem, net, fsSize, temp] = await Promise.all([
        si.currentLoad(),
        si.mem(),
        si.networkStats(),
        si.fsSize(),
        si.cpuTemperature()
      ]);
      const primaryNet = net && net[0] ? net[0] : { rx_sec: 0, tx_sec: 0 };
      const networkSpeedMBps = ((primaryNet.rx_sec || 0) + (primaryNet.tx_sec || 0)) / (1024 * 1024);
      const diskFree = Array.isArray(fsSize)
        ? fsSize.reduce((sum, d) => sum + (d.size - d.used), 0) / (1024 ** 3)
        : 0;
      send('system:stats', {
        cpuUsage: Math.round(cpu.currentLoad || 0),
        ramUsage: Math.round((mem.active / mem.total) * 100),
        ramUsedGB: Number((mem.active / (1024 ** 3)).toFixed(1)),
        ramTotalGB: Number((mem.total / (1024 ** 3)).toFixed(1)),
        networkSpeed: Number(networkSpeedMBps.toFixed(2)),
        activeConnections: engine.activeCount(),
        diskSpaceGB: Math.round(diskFree),
        temperature: temp && typeof temp.main === 'number' && temp.main > 0 ? Math.round(temp.main) : 0
      });
    } catch (e) {
      // systeminformation can fail in sandboxed/VM environments — fail silently per tick.
    }
  }, 2000);
}

// Real fix for the gap in the earlier renderer-crash recovery: Electron
// runs the GPU compositor in its own separate process. If THAT crashes
// (common real trigger: a burst of new GPU-composited layers all at once,
// like a download starting mid-animation) while the renderer stays alive,
// 'render-process-gone' never fires and the window is left rendering
// black forever with no self-heal. This catches that specific case.
app.on('child-process-gone', (_event, details) => {
  if (details.type === 'GPU') {
    console.error('[recovery] GPU process gone:', details.reason, '— reloading window.');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.reload();
    }
  }
});

app.whenReady().then(async () => {
  store.ensureMigration(); // OS key vault is ready; migrate any legacy plaintext credentials.
  await ensureDownloadDir();
  applyAutoStart(store.getAll().autoStart);
  createWindow();
  startSystemStats();
  setupBrowserNetworkSniffer();
  startClipboardWatch();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (statsInterval) clearInterval(statsInterval);
  if (clipboardWatchTimer) clearInterval(clipboardWatchTimer);
  if (process.platform !== 'darwin') app.quit();
});

// ---------------------------------------------------------------------------
// IPC handlers
// ---------------------------------------------------------------------------
// Privileged handlers are never callable from embedded third-party webviews.
const { trustedRenderer } = require('./ipc-authorization.cjs');
function trustedHandle(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trustedRenderer(event, mainWindow)) throw new Error('Unauthorized IPC sender');
    return handler(event, ...args);
  });
}

trustedHandle('settings:getAll', () => store.getPublic());
trustedHandle('settings:set', (_e, key, value) => {
  const data = store.set(key, value); // Public, redacted settings only.
  if (key === 'autoStart') applyAutoStart(value);
  if (key === 'proxyEnabled' || key === 'proxyUrl') {
    const { session } = require('electron');
    applyProxyToSession(session.fromPartition(BROWSER_PARTITION));
  }
  return data;
});

trustedHandle('dialog:chooseFolder', async () => {
  const res = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
  if (res.canceled || !res.filePaths.length) return null;
  store.set('downloadPath', res.filePaths[0]);
  return res.filePaths[0];
});

trustedHandle('dialog:chooseSubtitleFile', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: 'Subtitle files', extensions: ['srt'] }]
  });
  if (res.canceled || !res.filePaths.length) return null;
  return subtitleGrant.choose(res.filePaths[0]);
});

trustedHandle('shell:openPath', async (_e, targetPath) => {
  if (!targetPath) return false;
  const err = await shell.openPath(targetPath);
  return !err;
});
trustedHandle('shell:showInFolder', (_e, targetPath) => {
  if (!targetPath || !fs.existsSync(targetPath)) return false;
  shell.showItemInFolder(targetPath);
  return true;
});

trustedHandle('engine:info', () => engine.getEngineInfo(store.getAll()));
trustedHandle('engine:updateYtDlp', () => engine.updateYtDlp(store.getAll()));
trustedHandle('engine:gpuCheck', () => engine.checkGpuCapability());

function getAiProviderAndKey() {
  const s = store.getAll();
  const provider = ['anthropic', 'groq', 'openrouter', 'ollama', 'lmstudio'].includes(s.aiProvider) ? s.aiProvider : 'groq';
  const key = provider === 'anthropic' ? s.anthropicApiKey : provider === 'openrouter' ? s.openrouterApiKey : s.groqApiKey;
  const model = provider === 'ollama' ? s.ollamaModel : provider === 'lmstudio' ? s.lmStudioModel : undefined;
  return { provider, key: isLocalProvider(provider) ? '' : key, model, ready: isLocalProvider(provider) ? !!model : !!key };
}

trustedHandle('ai:localModels', async () => {
  const { provider } = getAiProviderAndKey();
  if (!isLocalProvider(provider)) return { ok:false, message:'Select a local provider first.', models:[] };
  try { return { ok:true, models:await localClient.listModels(provider), message:'Local server connected.' }; }
  catch (error) { return { ok:false, models:[], message:error.message }; }
});
trustedHandle('ai:checkKey', () => {
  const { provider, key, model, ready } = getAiProviderAndKey();
  return aiAgent.checkApiKey(provider, key, model);
});
trustedHandle('ai:parseIntent', async (_e, instruction) => {
  const { provider, key, model, ready } = getAiProviderAndKey();
  if (!ready) return { ok: false, error: 'Configure the selected AI provider and model or API key in Settings.' };
  try {
    return { ok: true, data: await aiAgent.parseIntent(provider, key, instruction, model) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});
trustedHandle('ai:explainError', async (_e, logText) => {
  const { provider, key, model, ready } = getAiProviderAndKey();
  if (!ready) return { ok: false, error: 'Configure the selected AI provider and model or API key in Settings.' };
  try {
    return { ok: true, data: await aiAgent.explainError(provider, key, logText, model) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});
trustedHandle('ai:suggestFilename', async (_e, rawTitle) => {
  const { provider, key, model, ready } = getAiProviderAndKey();
  if (!ready) return { ok: false, error: 'Configure the selected AI provider and model or API key in Settings.' };
  try {
    return { ok: true, data: await aiAgent.suggestFilename(provider, key, rawTitle, model) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

trustedHandle('ai:translateSubtitles', async (_e, filePath, targetLanguageName) => {
  const { provider, key, model, ready } = getAiProviderAndKey();
  if (!ready) return { ok: false, error: 'Configure the selected AI provider and model or API key in Settings.' };
  try {
    const srtContent = subtitleGrant.read(filePath);
    const result = await aiAgent.translateSubtitles(provider, key, srtContent, targetLanguageName, model);
    const outPath = subtitleGrant.save(filePath,targetLanguageName,result.translated);
    return { ok: true, data: { outputPath: outPath, truncated: result.truncated } };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

trustedHandle('ai:summarizeVideo', async (_e, url, title) => {
  const { provider, key, model, ready } = getAiProviderAndKey();
  if (!ready) return { ok: false, error: 'Configure the selected AI provider and model or API key in Settings.' };
  try {
    const captionText = await engine.fetchCaptionText(url, store.getAll());
    if (!captionText) {
      return { ok: false, error: 'No captions/subtitles found for this video — a real summary needs real captions to work from.' };
    }
    const result = await aiAgent.summarizeVideo(provider, key, title, captionText, model);
    return { ok: true, data: result };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

trustedHandle('video:analyze', async (_e, url) => {
  try {
    const result = await engine.analyzeUrl(url, store.getAll());
    return { ok: true, data: result };
  } catch (e) {
    return { ok: false, error: e.message || 'Analysis failed' };
  }
});

trustedHandle('playlist:analyze', async (_e, url) => {
  try {
    const result = await engine.analyzePlaylist(url, store.getAll());
    return { ok: true, data: result };
  } catch (e) {
    return { ok: false, error: e.message || 'Playlist analysis failed' };
  }
});

function makeDownloadEventHandler(task, settings) {
  return async (evt) => {
    if (evt.type !== 'complete') { send('download:event', evt); return; }
    let final = evt;
    if (evt.filePath && task.smartTools?.upscaleAI && !task.extractAudio && task.resolution !== 'Audio Only') {
      send('download:event', { id: task.id, type:'status', status:'post-processing', processingProgress:0, message:'Preparing AI upscale' });
      try {
        const result = await engine.runUpscale(task.id, evt.filePath, settings, (uEvt) => send('download:event', uEvt), task.crf, task.smartTools?.upscaleScale);
        final = { ...evt, ...result };
      } catch (error) {
        send('download:event', { id:task.id,type:'log',message:'[upscale] Original preserved: ' + error.message });
      }
    }
    store.addHistoryEntry({
      id: task.id, title: task.title || task.url, url: task.url,
      filePath: final.filePath || null, resolution: task.resolution || null, completedAt: Date.now()
    });
    send('download:event', final);
  };
}

trustedHandle('history:get', () => store.getHistory());
trustedHandle('history:clear', () => store.clearHistory());

trustedHandle('download:start', async (_e, task) => {
  const settings = store.getAll();
  const outputDir = settings.downloadPath || await ensureDownloadDir();
  const id = task.id;
  const proxyUrl = settings.proxyEnabled && settings.proxyUrl ? settings.proxyUrl : undefined;
  const useAria2 = settings.useAria2 !== false && task.useAria2 !== false;
  engine.startDownload(id, { ...task, outputDir, proxyUrl, useAria2 }, settings, makeDownloadEventHandler(task, settings));
  return { ok: true, id };
});

trustedHandle('download:cancel', (_e, id) => ({ ok: engine.cancelDownload(id) }));
trustedHandle('download:pause', (_e, id) => ({ ok: engine.pauseDownload(id) }));
trustedHandle('download:resume', async (_e, task) => {
  const settings = store.getAll();
  const outputDir = settings.downloadPath || await ensureDownloadDir();
  const proxyUrl = settings.proxyEnabled && settings.proxyUrl ? settings.proxyUrl : undefined;
  const useAria2 = settings.useAria2 !== false && task.useAria2 !== false;
  engine.startDownload(task.id, { ...task, outputDir, proxyUrl, useAria2 }, settings, makeDownloadEventHandler(task, settings));
  return { ok: true };
});

trustedHandle('app:platform', () => process.platform);
trustedHandle('app:logRendererError', (_e, detail) => {
  try {
    const logPath = path.join(app.getPath('userData'), 'renderer-crash.log');
    const entry = `\n[${new Date().toISOString()}]\n${detail}\n`;
    fs.appendFileSync(logPath, entry, 'utf-8');
  } catch (e) {
    console.error('[crash-log] failed to write:', e);
  }
  return true;
});
trustedHandle('browser:partition', () => BROWSER_PARTITION);
trustedHandle('browser:preload-path', () => `file://${path.join(__dirname, 'webview-preload.cjs')}`);
