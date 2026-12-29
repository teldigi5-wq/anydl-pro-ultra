import { VideoAnalysisResult } from '../types';

export interface EngineInfo {
  ytdlpPath: string;
  ytdlpBundled: boolean;
  ytdlpVersion: string | null;
  ffmpegPath: string;
  ffmpegBundled: boolean;
  ffmpegVersion: string | null;
  ffprobePath: string;
  ffprobeVersion: string | null;
}

export type AiProvider = 'groq' | 'anthropic' | 'openrouter' | 'ollama' | 'lmstudio';
export interface AppSettings {
  downloadPath: string;
  notifications: boolean;
  autoStart: boolean;
  maxConcurrent: number;
  theme: string;
  embedSubtitles: boolean;
  selectedSubLanguages: string[];
  speedProfile: string;
  customConcurrent: number;
  customBuffer: number;
  customRetries: number;
  smartTools: Record<string, any>;
  useSystemYtDlp: boolean;
  clipboardWatch: boolean;
  globalLimitRateKBps: number;
  proxyEnabled: boolean;
  proxyUrl: string;
  useAria2: boolean;
  anthropicApiKey: string;
  anthropicApiKeyConfigured?: boolean;
  aiProvider: AiProvider;
  ollamaModel: string;
  lmStudioModel: string;
  groqApiKey: string;
  groqApiKeyConfigured?: boolean;
  openrouterApiKey: string;
  openrouterApiKeyConfigured?: boolean;
  disableHardwareAcceleration: boolean;
}

export interface DownloadStartTask {
  id: string;
  url: string;
  formatSelector: string;
  expectedDurationSeconds?: number;
  streams?: { id: string; bytes: number | null; exact: boolean }[];
  container: string;
  crf: number;
  embedThumbnail: boolean;
  embedSubtitles: boolean;
  extractAudio: boolean;
  useSponsorBlock: boolean;
  burnInSubtitles: boolean;
  subtitleLangs: string[];
  concurrentFragments: number;
  retries: number;
  limitRateKBps?: number;
  useAria2?: boolean;
  smartTools?: Record<string, any>;
  title?: string;
  resolution?: string;
}

export interface DownloadEvent {
  id: string;
  type: 'log' | 'progress' | 'status' | 'complete' | 'error';
  message?: string;
  percent?: number | null;
  totalMB?: number | null;
  totalExact?: boolean;
  finalSizeMB?: number;
  processingProgress?: number;
  downloadedMB?: number;
  speedMBps?: number | null;
  eta?: string | null;
  status?: string;
  filePath?: string | null;
}

export interface SystemStatsPayload {
  cpuUsage: number;
  ramUsage: number;
  ramUsedGB: number;
  ramTotalGB: number;
  networkSpeed: number;
  activeConnections?: number;
  diskSpaceGB: number;
  temperature: number;
}

export interface DetectedMediaEvent {
  url: string;
  kind: string;
  contentType: string | null;
  resourceType: string;
  timestamp: number;
}

export interface GpuCheckResult {
  hasCapableGpu: boolean;
  gpus: { vendor?: string; model?: string; vramMB: number }[];
  note: string | null;
}

export interface HistoryEntry {
  id: string;
  title: string;
  url: string;
  filePath: string | null;
  resolution: string | null;
  completedAt: number;
}

export interface AiIntent {
  url: string | null;
  resolutionHint: string | null;
  crf: number | null;
  audioOnly: boolean;
  subtitleLanguages: string[];
  reasoning: string;
}

export interface PlaylistEntry {
  index: number;
  id: string;
  title: string;
  url: string;
  durationSeconds: number | null;
  uploader: string | null;
}
export interface PlaylistAnalysis {
  title: string;
  uploader: string;
  platform: string;
  entryCount: number;
  entries: PlaylistEntry[];
}

interface AnydlBridge {
  isElectron: true;
  platform: string;
  getSettings(): Promise<AppSettings>;
  setSetting(key: string, value: any): Promise<AppSettings>;
  chooseFolder(): Promise<string | null>;
  chooseSubtitleFile(): Promise<string | null>;
  openPath(p: string): Promise<boolean>;
  showInFolder(p: string): Promise<boolean>;
  getEngineInfo(): Promise<EngineInfo>;
  updateYtDlp(): Promise<{ ok: boolean; message: string }>;
  checkGpu(): Promise<GpuCheckResult>;
  analyzeUrl(url: string): Promise<{ ok: true; data: VideoAnalysisResult } | { ok: false; error: string }>;
  analyzePlaylist(url: string): Promise<{ ok: true; data: PlaylistAnalysis } | { ok: false; error: string }>;
  startDownload(task: DownloadStartTask): Promise<{ ok: boolean; id: string }>;
  cancelDownload(id: string): Promise<{ ok: boolean }>;
  pauseDownload(id: string): Promise<{ ok: boolean }>;
  resumeDownload(task: DownloadStartTask): Promise<{ ok: boolean }>;
  onDownloadEvent(cb: (evt: DownloadEvent) => void): () => void;
  onSystemStats(cb: (stats: SystemStatsPayload) => void): () => void;
  getBrowserPartition(): Promise<string>;
  getBrowserPreloadPath(): Promise<string>;
  onMediaDetected(cb: (evt: DetectedMediaEvent) => void): () => void;
  logRendererError(detail: string): Promise<boolean>;
  getHistory(): Promise<HistoryEntry[]>;
  clearHistory(): Promise<HistoryEntry[]>;
  onClipboardUrl(cb: (url: string) => void): () => void;
  listLocalModels(): Promise<{ok:boolean; models:string[]; message:string}>;
  checkAiKey(): Promise<{ ok: boolean; message: string }>;
  aiParseIntent(instruction: string): Promise<{ ok: true; data: AiIntent } | { ok: false; error: string }>;
  aiExplainError(logText: string): Promise<{ ok: true; data: string } | { ok: false; error: string }>;
  aiSuggestFilename(rawTitle: string): Promise<{ ok: true; data: string } | { ok: false; error: string }>;
  aiTranslateSubtitles(filePath: string, targetLanguageName: string): Promise<{ ok: true; data: { outputPath: string; truncated: boolean } } | { ok: false; error: string }>;
  aiSummarizeVideo(url: string, title: string): Promise<{ ok: true; data: { summary: string; truncated: boolean } } | { ok: false; error: string }>;
}

declare global {
  interface Window {
    anydl?: AnydlBridge;
  }
}

export const isElectron = typeof window !== 'undefined' && !!window.anydl?.isElectron;

/**
 * Thin wrapper so components never touch `window.anydl` directly. When the
 * app is opened in a plain browser tab (e.g. `npm run dev` for UI-only
 * preview) these calls resolve with clear "not available" errors instead of
 * throwing, so the UI stays usable for layout work.
 */
export const api = {
  isElectron,

  async getSettings(): Promise<AppSettings | null> {
    if (!window.anydl) return null;
    return window.anydl.getSettings();
  },
  async setSetting(key: string, value: any) {
    if (!window.anydl) return null;
    return window.anydl.setSetting(key, value);
  },
  async chooseFolder() {
    if (!window.anydl) return null;
    return window.anydl.chooseFolder();
  },
  async chooseSubtitleFile() {
    if (!window.anydl) return null;
    return window.anydl.chooseSubtitleFile();
  },
  async openPath(p: string) {
    if (!window.anydl) return false;
    return window.anydl.openPath(p);
  },
  async showInFolder(p: string) {
    if (!window.anydl) return false;
    return window.anydl.showInFolder(p);
  },
  async getEngineInfo(): Promise<EngineInfo | null> {
    if (!window.anydl) return null;
    return window.anydl.getEngineInfo();
  },
  async updateYtDlp() {
    if (!window.anydl) return { ok: false, message: 'Not running inside the desktop app.' };
    return window.anydl.updateYtDlp();
  },
  async checkGpu(): Promise<GpuCheckResult | null> {
    if (!window.anydl) return null;
    return window.anydl.checkGpu();
  },
  async analyzeUrl(url: string) {
    if (!window.anydl) {
      return { ok: false as const, error: 'This preview is running in a plain browser tab. Install/run the desktop app for real analysis.' };
    }
    return window.anydl.analyzeUrl(url);
  },
  async analyzePlaylist(url: string) {
    if (!window.anydl) {
      return { ok: false as const, error: 'Not running inside the desktop app.' };
    }
    return window.anydl.analyzePlaylist(url);
  },
  async startDownload(task: DownloadStartTask) {
    if (!window.anydl) return { ok: false, id: task.id };
    return window.anydl.startDownload(task);
  },
  async cancelDownload(id: string) {
    if (!window.anydl) return { ok: false };
    return window.anydl.cancelDownload(id);
  },
  async pauseDownload(id: string) {
    if (!window.anydl) return { ok: false };
    return window.anydl.pauseDownload(id);
  },
  async resumeDownload(task: DownloadStartTask) {
    if (!window.anydl) return { ok: false };
    return window.anydl.resumeDownload(task);
  },
  onDownloadEvent(cb: (evt: DownloadEvent) => void) {
    if (!window.anydl) return () => {};
    return window.anydl.onDownloadEvent(cb);
  },
  onSystemStats(cb: (stats: SystemStatsPayload) => void) {
    if (!window.anydl) return () => {};
    return window.anydl.onSystemStats(cb);
  },
  async getBrowserPartition(): Promise<string | null> {
    if (!window.anydl) return null;
    return window.anydl.getBrowserPartition();
  },
  async getBrowserPreloadPath(): Promise<string | null> {
    if (!window.anydl) return null;
    return window.anydl.getBrowserPreloadPath();
  },
  onMediaDetected(cb: (evt: DetectedMediaEvent) => void) {
    if (!window.anydl) return () => {};
    return window.anydl.onMediaDetected(cb);
  },
  async getHistory(): Promise<HistoryEntry[]> {
    if (!window.anydl) return [];
    return window.anydl.getHistory();
  },
  async clearHistory(): Promise<HistoryEntry[]> {
    if (!window.anydl) return [];
    return window.anydl.clearHistory();
  },
  onClipboardUrl(cb: (url: string) => void) {
    if (!window.anydl) return () => {};
    return window.anydl.onClipboardUrl(cb);
  },
  async listLocalModels() {
    if (!window.anydl) return {ok:false, models:[] as string[], message:'Local AI requires the desktop app.'};
    return window.anydl.listLocalModels();
  },
  async checkAiKey() {
    if (!window.anydl) return { ok: false, message: 'Not running inside the desktop app.' };
    return window.anydl.checkAiKey();
  },
  async aiParseIntent(instruction: string) {
    if (!window.anydl) return { ok: false as const, error: 'Not running inside the desktop app.' };
    return window.anydl.aiParseIntent(instruction);
  },
  async aiExplainError(logText: string) {
    if (!window.anydl) return { ok: false as const, error: 'Not running inside the desktop app.' };
    return window.anydl.aiExplainError(logText);
  },
  async aiSuggestFilename(rawTitle: string) {
    if (!window.anydl) return { ok: false as const, error: 'Not running inside the desktop app.' };
    return window.anydl.aiSuggestFilename(rawTitle);
  },
  async aiTranslateSubtitles(filePath: string, targetLanguageName: string) {
    if (!window.anydl) return { ok: false as const, error: 'Not running inside the desktop app.' };
    return window.anydl.aiTranslateSubtitles(filePath, targetLanguageName);
  },
  async aiSummarizeVideo(url: string, title: string) {
    if (!window.anydl) return { ok: false as const, error: 'Not running inside the desktop app.' };
    return window.anydl.aiSummarizeVideo(url, title);
  },
  async logRendererError(detail: string) {
    if (!window.anydl) return false;
    return window.anydl.logRendererError(detail);
  }
};
