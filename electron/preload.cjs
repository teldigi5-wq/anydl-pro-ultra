'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('anydl', {
  isElectron: true,
  platform: process.platform,

  // Settings
  getSettings: () => ipcRenderer.invoke('settings:getAll'),
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', key, value),

  // Filesystem / shell
  chooseFolder: () => ipcRenderer.invoke('dialog:chooseFolder'),
  chooseSubtitleFile: () => ipcRenderer.invoke('dialog:chooseSubtitleFile'),
  openPath: (p) => ipcRenderer.invoke('shell:openPath', p),
  showInFolder: (p) => ipcRenderer.invoke('shell:showInFolder', p),

  // Engine
  getEngineInfo: () => ipcRenderer.invoke('engine:info'),
  updateYtDlp: () => ipcRenderer.invoke('engine:updateYtDlp'),
  checkGpu: () => ipcRenderer.invoke('engine:gpuCheck'),

  // Analysis
  analyzeUrl: (url) => ipcRenderer.invoke('video:analyze', url),
  analyzePlaylist: (url) => ipcRenderer.invoke('playlist:analyze', url),

  // Downloads
  startDownload: (task) => ipcRenderer.invoke('download:start', task),
  cancelDownload: (id) => ipcRenderer.invoke('download:cancel', id),
  pauseDownload: (id) => ipcRenderer.invoke('download:pause', id),
  resumeDownload: (task) => ipcRenderer.invoke('download:resume', task),
  onDownloadEvent: (cb) => {
    const listener = (_e, evt) => cb(evt);
    ipcRenderer.on('download:event', listener);
    return () => ipcRenderer.removeListener('download:event', listener);
  },

  // System stats
  onSystemStats: (cb) => {
    const listener = (_e, stats) => cb(stats);
    ipcRenderer.on('system:stats', listener);
    return () => ipcRenderer.removeListener('system:stats', listener);
  },

  // Embedded browser + real network sniffer
  getBrowserPartition: () => ipcRenderer.invoke('browser:partition'),
  getBrowserPreloadPath: () => ipcRenderer.invoke('browser:preload-path'),
  onMediaDetected: (cb) => {
    const listener = (_e, evt) => cb(evt);
    ipcRenderer.on('browser:media-detected', listener);
    return () => ipcRenderer.removeListener('browser:media-detected', listener);
  },

  // Download history
  getHistory: () => ipcRenderer.invoke('history:get'),
  clearHistory: () => ipcRenderer.invoke('history:clear'),

  // Clipboard auto-watch
  onClipboardUrl: (cb) => {
    const listener = (_e, url) => cb(url);
    ipcRenderer.on('clipboard:url-detected', listener);
    return () => ipcRenderer.removeListener('clipboard:url-detected', listener);
  },

  // Real AI agents (BYO API key — Anthropic or free Groq — set in Settings)
  listLocalModels: () => ipcRenderer.invoke('ai:localModels'),
  checkAiKey: () => ipcRenderer.invoke('ai:checkKey'),
  aiParseIntent: (instruction) => ipcRenderer.invoke('ai:parseIntent', instruction),
  aiExplainError: (logText) => ipcRenderer.invoke('ai:explainError', logText),
  aiSuggestFilename: (rawTitle) => ipcRenderer.invoke('ai:suggestFilename', rawTitle),
  aiTranslateSubtitles: (filePath, targetLanguageName) => ipcRenderer.invoke('ai:translateSubtitles', filePath, targetLanguageName),
  aiSummarizeVideo: (url, title) => ipcRenderer.invoke('ai:summarizeVideo', url, title),
  logRendererError: (detail) => ipcRenderer.invoke('app:logRendererError', detail)
});
