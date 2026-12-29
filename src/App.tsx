import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import { Navbar } from './components/Navbar';
import { VideoAnalyzer } from './components/VideoAnalyzer';
import { BuiltInBrowser } from './components/BuiltInBrowser';
import { AgentsHub } from './components/AgentsHub';
import { WindowsBridgeModal } from './components/WindowsBridgeModal';
import { DownloadQueue } from './components/DownloadQueue';
import { CommandPalette } from './components/CommandPalette';
import { selectQueuedTasks } from './lib/transferModel';
import { SystemDashboard } from './components/SystemDashboard';
import { SpeedBoosterPanel } from './components/SpeedBoosterPanel';
import { BatchDownloader } from './components/BatchDownloader';
import { ToastSystem, useToast } from './components/ToastSystem';
import { QuickActionFab } from './components/QuickActionFab';
import { HeroBanner } from './components/HeroBanner';
import { SubtitleStudio } from './components/SubtitleStudio';
import { SmartToolbox, DEFAULT_SMART_TOOLS, SmartToolsState } from './components/SmartToolbox';
import { ThemeSelector } from './components/ThemeSelector';
import { SettingsPanel } from './components/SettingsPanel';
import { AppTab } from './components/Navbar';
import {
  VideoAnalysisResult, VideoFormatOption, DownloadTask,
  AgentLog, SystemStats, BatchDownloadItem, SpeedProfile
} from './types';
import { calculateEstimatedSizeMB, calculateETASeconds } from './utils/qualityEngine';
import { detectSubtitlesForPlatform } from './utils/subtitleEngine';
import { applyTheme, loadSavedTheme, ThemeId } from './themes/themeSystem';
import { api, isElectron, DownloadEvent, DownloadStartTask, type AiProvider } from './lib/api';

const DEFAULT_SPEED_PROFILE: SpeedProfile = {
  name: 'Turbo', concurrentFragments: 8, bufferSize: 4096, retries: 8,
  description: 'Multi-thread burst mode. 8 parallel fragments.'
};

const EMPTY_STATS: SystemStats = {
  cpuUsage: 0, ramUsage: 0, ramUsedGB: 0, ramTotalGB: 0,
  networkSpeed: 0, activeConnections: 0, diskSpaceGB: 0, temperature: 0
};

function parseEtaToSeconds(eta: string | null | undefined): number {
  if (!eta) return 0;
  const parts = eta.split(':').map(Number);
  if (parts.some(isNaN)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function agentForLog(message: string): { agentName: AgentLog['agentName']; agentRole: string } {
  if (/sponsorblock|\[SponsorBlock\]/i.test(message)) {
    return { agentName: 'SponsorHunter', agentRole: 'SponsorBlock Segment Remover' };
  }
  if (/delogo|boxblur|filter_complex|watermark/i.test(message)) {
    return { agentName: 'WatermarkWiper', agentRole: 'Region Blur / Delogo Filter' };
  }
  if (/upscale|realesrgan|real-esrgan/i.test(message)) {
    return { agentName: 'UpscaleEngine', agentRole: 'Real-ESRGAN Neural Upscaler' };
  }
  if (/\[EmbedSubtitle\]|\[SubtitlesConvertor\]|subtitle/i.test(message)) {
    return { agentName: 'SubtitleSync', agentRole: 'Subtitle Fetch & Embed' };
  }
  if (/thumbnail|EmbedThumbnail|convert-thumbnails/i.test(message)) {
    return { agentName: 'ThumbnailArtist', agentRole: 'Thumbnail & Metadata Tagger' };
  }
  if (/\[Merger\]|\[ffmpeg\]|\[VideoConvertor\]|\[Metadata\]|CRF|postprocessor/i.test(message)) {
    return { agentName: 'CodecMaster', agentRole: 'CRF & Merge Engine' };
  }
  if (/\[download\]/i.test(message)) {
    return { agentName: 'SpeedDaemon', agentRole: 'Network Accelerator' };
  }
  if (/proxy|--proxy/i.test(message)) {
    return { agentName: 'ProxyPilot', agentRole: 'Proxy / VPN Router' };
  }
  if (/retry|error|429/i.test(message)) {
    return { agentName: 'ProxyGuard', agentRole: 'Reliability & Retry Watcher' };
  }
  return { agentName: 'ScoutAgent', agentRole: 'Recon Specialist' };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('analyzer');
  const [commandOpen, setCommandOpen] = useState(false);
  const [pendingSection, setPendingSection] = useState<string | null>(null);
  const goToSection = useCallback((section: string) => { setActiveTab('analyzer'); setPendingSection(section); }, []);
  useEffect(() => {
    if (activeTab !== 'analyzer' || !pendingSection) return;
    const timer = window.setInterval(() => {
      const target = document.getElementById(pendingSection);
      if (target) {
        target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
        target.focus({ preventScroll: true });
        setPendingSection(null);
      }
    }, 80);
    const timeout = window.setTimeout(() => setPendingSection(null), 1500);
    return () => { window.clearInterval(timer); window.clearTimeout(timeout); };
  }, [activeTab, pendingSection]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); setCommandOpen(value => !value);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  const isWindowsConnected = isElectron;
  const [engineReady, setEngineReady] = useState<boolean | null>(null);
  const [currentVideo, setCurrentVideo] = useState<VideoAnalysisResult | null>(null);
  const [userSpeedMbps, setUserSpeedMbps] = useState<number>(100);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  // Theme system
  const [activeTheme, setActiveTheme] = useState<ThemeId>(() => loadSavedTheme());
  useEffect(() => { applyTheme(activeTheme); }, [activeTheme]);

  // Windows / desktop settings (persisted for real via electron-store-style JSON file)
  const [downloadPath, setDownloadPathState] = useState('');
  const [notifications, setNotificationsState] = useState(true);
  const [autoStart, setAutoStartState] = useState(true);
  const [clipboardWatch, setClipboardWatchState] = useState(false);
  const [history, setHistory] = useState<import('./lib/api').HistoryEntry[]>([]);
  const [maxConcurrent, setMaxConcurrentState] = useState(3);

  // Speed booster state
  const [speedProfile, setSpeedProfile] = useState<SpeedProfile>(DEFAULT_SPEED_PROFILE);
  const [customConcurrent, setCustomConcurrent] = useState(8);
  const [customBuffer, setCustomBuffer] = useState(4096);
  const [customRetries, setCustomRetries] = useState(8);

  // Toast system
  const { toasts, addToast, removeToast } = useToast();

  // Subtitle studio state
  const [embedSubtitles, setEmbedSubtitles] = useState(true);
  const [burnInSubtitles, setBurnInSubtitles] = useState(false);
  const [selectedSubLanguages, setSelectedSubLanguages] = useState<string[]>(['en']);

  // Smart toolbox state
  const [smartTools, setSmartTools] = useState<SmartToolsState>(DEFAULT_SMART_TOOLS);

  // Batch download state
  const [batchItems, setBatchItems] = useState<BatchDownloadItem[]>([]);

  // Real system stats, pushed from the Electron main process every 2s
  const [systemStats, setSystemStats] = useState<SystemStats>(EMPTY_STATS);

  // Tasks — starts empty. Every task here maps to a real yt-dlp child process.
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const taskParamsRef = useRef<Map<string, DownloadStartTask>>(new Map());
  const promotedIdsRef = useRef<Set<string>>(new Set());
  const speedHistoryRef = useRef<Map<string, number[]>>(new Map());
  const [globalLimitRateKBps, setGlobalLimitRateKBpsState] = useState(0);
  const [proxyEnabled, setProxyEnabledState] = useState(false);
  const [useAria2, setUseAria2State] = useState(true);
  const [aiProvider, setAiProviderState] = useState<AiProvider>('groq');
  const [ollamaModel, setOllamaModelState] = useState('');
  const [lmStudioModel, setLmStudioModelState] = useState('');
  const [groqApiKey, setGroqApiKeyState] = useState('');
  const [openrouterApiKey, setOpenrouterApiKeyState] = useState('');
  const [anthropicApiKey, setAnthropicApiKeyState] = useState('');
  const [configuredAiKeys, setConfiguredAiKeys] = useState({groqApiKey: false, openrouterApiKey: false, anthropicApiKey: false});
  const [disableHardwareAcceleration, setDisableHardwareAccelerationState] = useState(false);
  const [proxyUrl, setProxyUrlState] = useState('');

  const [agentLogs, setAgentLogs] = useState<AgentLog[]>([]);

  // -------------------------------------------------------------------
  // Load persisted settings + engine info once on boot
  // -------------------------------------------------------------------
  useEffect(() => {
    (async () => {
      const settings = await api.getSettings();
      if (settings) {
        setDownloadPathState(settings.downloadPath);
        setNotificationsState(settings.notifications);
        setAutoStartState(settings.autoStart);
        setMaxConcurrentState(settings.maxConcurrent);
        setEmbedSubtitles(settings.embedSubtitles);
        setSelectedSubLanguages(settings.selectedSubLanguages);
        setCustomConcurrent(settings.customConcurrent);
        setCustomBuffer(settings.customBuffer);
        setCustomRetries(settings.customRetries);
        setClipboardWatchState(!!settings.clipboardWatch);
        setGlobalLimitRateKBpsState(settings.globalLimitRateKBps || 0);
        setProxyEnabledState(!!settings.proxyEnabled);
        setUseAria2State(settings.useAria2 !== false);
        setAiProviderState(['groq','anthropic','openrouter','ollama','lmstudio'].includes(settings.aiProvider) ? settings.aiProvider : 'groq');
        setOllamaModelState(settings.ollamaModel || '');
        setLmStudioModelState(settings.lmStudioModel || '');
        // The settings IPC intentionally never returns saved provider API keys.
        setGroqApiKeyState('');
        setOpenrouterApiKeyState('');
        setAnthropicApiKeyState('');
        setConfiguredAiKeys({groqApiKey: !!settings.groqApiKeyConfigured, openrouterApiKey: !!settings.openrouterApiKeyConfigured, anthropicApiKey: !!settings.anthropicApiKeyConfigured});
        setDisableHardwareAccelerationState(!!settings.disableHardwareAcceleration);
        setProxyUrlState(settings.proxyUrl || '');
        if (settings.smartTools) setSmartTools({ ...DEFAULT_SMART_TOOLS, ...settings.smartTools });
      }
      setSettingsLoaded(true);
      api.getHistory().then(setHistory);

      const info = await api.getEngineInfo().catch(() => null);
      setEngineReady(!!(info?.ytdlpVersion && info?.ffmpegVersion && info?.ffprobeVersion));
      const nowTs = new Date().toLocaleTimeString();
      if (info) {
        setAgentLogs(prev => [...prev, {
          id: 'engine-info-' + Date.now(), timestamp: nowTs,
          agentName: 'ScoutAgent', agentRole: 'Recon Specialist',
          message: `Engine ${info.ytdlpVersion && info.ffmpegVersion && info.ffprobeVersion ? 'ready' : 'incomplete — check Engine tab'} — yt-dlp ${info.ytdlpVersion || 'unknown'} (${info.ytdlpBundled ? 'bundled' : 'system'}), ffmpeg ${info.ffmpegBundled ? 'bundled' : 'system'}.`,
          status: info.ytdlpVersion && info.ffmpegVersion && info.ffprobeVersion ? 'success' : 'warning'
        }]);
      } else {
        setAgentLogs(prev => [...prev, {
          id: 'no-engine-' + Date.now(), timestamp: nowTs,
          agentName: 'ScoutAgent', agentRole: 'Recon Specialist',
          message: 'Running in browser preview mode — install the desktop app for real downloads.',
          status: 'warning'
        }]);
      }
    })();
  }, []);

  // -------------------------------------------------------------------
  // Real system stats subscription
  // -------------------------------------------------------------------
  useEffect(() => {
    const unsubscribe = api.onSystemStats((stats) => {
      setSystemStats(prev => ({ ...prev, ...stats }));
    });
    return unsubscribe;
  }, []);

  // -------------------------------------------------------------------
  // Real download progress/log events from the yt-dlp child process.
  // yt-dlp can emit many lines per second; applying each one as its own
  // React state update was the real cause of scroll jank during active
  // downloads. We buffer incoming events in refs and flush them to state
  // in batches on a fixed tick instead.
  // -------------------------------------------------------------------
  const pendingProgressRef = useRef<Map<string, DownloadEvent>>(new Map());
  const pendingLogsRef = useRef<Map<string, string[]>>(new Map());
  const pendingAgentLogsRef = useRef<AgentLog[]>([]);
  const immediateEventsRef = useRef<DownloadEvent[]>([]);

  useEffect(() => {
    const flush = () => {
      if (pendingProgressRef.current.size === 0 && pendingLogsRef.current.size === 0 && immediateEventsRef.current.length === 0) return;

      const progressById = pendingProgressRef.current;
      const logsById = pendingLogsRef.current;
      const immediate = immediateEventsRef.current;
      pendingProgressRef.current = new Map();
      pendingLogsRef.current = new Map();
      immediateEventsRef.current = [];

      if (pendingAgentLogsRef.current.length) {
        const batch = pendingAgentLogsRef.current;
        pendingAgentLogsRef.current = [];
        setAgentLogs(prev => [...prev.slice(-80), ...batch].slice(-80));
      }

      setTasks(prev => prev.map(task => {
        let next = task;
        const extraLogs = logsById.get(task.id);
        const progress = progressById.get(task.id);
        const immediateForTask = immediate.filter(e => e.id === task.id);

        if (extraLogs?.length) next = { ...next, logs: [...next.logs.slice(-60), ...extraLogs].slice(-60) };
        if (progress) {
          const hist = speedHistoryRef.current.get(task.id) || [];
          hist.push(progress.speedMBps ?? 0);
          if (hist.length > 24) hist.shift();
          speedHistoryRef.current.set(task.id, hist);
          next = {
            ...next,
            status: 'downloading',
            progressPercent: progress.percent ?? next.progressPercent,
            progressUnknown: progress.percent == null,
            totalSizeMB: progress.totalMB ?? 0,
            sizeKind: progress.totalMB == null ? "unknown" : progress.totalExact ? "exact" : "estimated",
            downloadedMB: progress.downloadedMB ?? next.downloadedMB,
            downloadSpeedMbps: progress.speedMBps ?? 0,
            etaSeconds: parseEtaToSeconds(progress.eta),
            speedHistory: [...hist]
          };
        }
        for (const evt of immediateForTask) {
          if (evt.type === 'status') next = { ...next, status: (evt.status as DownloadTask['status']) || next.status, processingProgress: evt.processingProgress ?? next.processingProgress, logs: evt.message ? [...next.logs.slice(-59), evt.message] : next.logs, downloadSpeedMbps: 0 };
          else if (evt.type === 'complete') {
            if (notifications) addToast(`Download complete: ${next.title.slice(0, 40)}`, 'success');
            next = { ...next, status: 'completed', progressPercent: 100, progressUnknown: false, finalSizeMB: evt.finalSizeMB, outputFormat: evt.filePath?.split('.').pop() || next.outputFormat, totalSizeMB: evt.finalSizeMB ?? next.totalSizeMB, downloadedMB: evt.finalSizeMB ?? next.downloadedMB, sizeKind: evt.finalSizeMB != null ? 'final' : next.sizeKind, downloadSpeedMbps: 0, filePath: evt.filePath, completedAt: new Date() };
            api.getHistory().then(setHistory);
            setAgentLogs(prev => [...prev.slice(-80), {
              id: 'history-' + Date.now(), timestamp: new Date().toLocaleTimeString(),
              agentName: 'HistoryKeeper', agentRole: 'Download History Archivist',
              message: `Archived "${next.title.slice(0, 50)}" to persistent history.`, status: 'success'
            }]);
          } else if (evt.type === 'error') {
            if (notifications) addToast(`Download failed: ${next.title.slice(0, 40)}`, 'error');
            next = { ...next, status: 'error', errorMessage: evt.message };
          }
        }
        return next;
      }));
    };

    const timer = window.setInterval(flush, 250);

    const unsubscribe = api.onDownloadEvent((evt: DownloadEvent) => {
      if (evt.type === 'log' && evt.message) {
        const { agentName, agentRole } = agentForLog(evt.message);
        pendingAgentLogsRef.current.push({
          id: `log-${evt.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toLocaleTimeString(),
          agentName, agentRole, message: evt.message, status: 'info'
        });
        const arr = pendingLogsRef.current.get(evt.id) || [];
        arr.push(evt.message);
        pendingLogsRef.current.set(evt.id, arr);
        return;
      }
      if (evt.type === 'progress') {
        pendingProgressRef.current.set(evt.id, evt); // only the latest progress per task matters
        return;
      }
      // status/complete/error are infrequent and matter for correctness — apply on the next tick, not dropped/coalesced.
      immediateEventsRef.current.push(evt);
    });

    return () => { unsubscribe(); window.clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifications]);

  // -------------------------------------------------------------------
  // Keyboard shortcuts (Ctrl+V now triggers a REAL analyze + download)
  // -------------------------------------------------------------------
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'v' && !(e.target instanceof HTMLElement && (e.target.matches('input, textarea') || e.target.isContentEditable)) && !document.querySelector('dialog[open]')) {
        setTimeout(async () => {
          try {
            const text = await navigator.clipboard.readText();
            if (text && (text.includes('http') || text.includes('www'))) {
              addToast('Analyzing clipboard link...', 'info');
              const res = await api.analyzeUrl(text.trim());
              if (res.ok) {
                setCurrentVideo(res.data);
                setActiveTab('analyzer');
                addToast('Link analyzed — pick a quality below and hit Start Download.', 'success');
              } else {
                addToast(res.error, 'error');
              }
            }
          } catch { /* clipboard permission denied — ignore */ }
        }, 100);
      }
      if (e.ctrlKey && e.key === '1') { e.preventDefault(); setActiveTab('analyzer'); }
      if (e.ctrlKey && e.key === '2') { e.preventDefault(); setActiveTab('browser'); }
      if (e.ctrlKey && e.key === '3') { e.preventDefault(); setActiveTab('agents'); }
      if (e.ctrlKey && e.key === '4') { e.preventDefault(); setActiveTab('bridge'); }
      if (e.ctrlKey && e.key === '5') { e.preventDefault(); setActiveTab('settings'); }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // -------------------------------------------------------------------
  // Clipboard auto-watch: main process polls the real OS clipboard and
  // pushes a URL here the moment it changes to something link-shaped.
  // -------------------------------------------------------------------
  useEffect(() => {
    const unsubscribe = api.onClipboardUrl(async (url) => {
      if (!clipboardWatch) return;
      setAgentLogs(prev => [...prev.slice(-80), {
        id: 'clip-' + Date.now(), timestamp: new Date().toLocaleTimeString(),
        agentName: 'ClipboardWatcher', agentRole: 'Background Link Detector',
        message: `Detected new clipboard link: ${url.slice(0, 60)}`, status: 'action'
      }]);
      addToast('Clipboard watch: analyzing new link...', 'info');
      const res = await api.analyzeUrl(url);
      if (res.ok) {
        setCurrentVideo(res.data);
        setActiveTab('analyzer');
        addToast('Link analyzed — pick a quality below and hit Start Download.', 'success');
      } else {
        addToast(res.error, 'error');
      }
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipboardWatch]);

  // -------------------------------------------------------------------
  // Real concurrency-limited queue: whenever a slot frees up (a task
  // completes, errors, is paused, or maxConcurrent increases), promote
  // the next queued task — highest priority first — and actually start it.
  // -------------------------------------------------------------------
  useEffect(() => {
    const toPromote = selectQueuedTasks(tasks, maxConcurrent, promotedIdsRef.current);
    if (toPromote.length === 0) return;

    toPromote.forEach(t => promotedIdsRef.current.add(t.id));
    setAgentLogs(prev => [...prev.slice(-80), ...toPromote.map(t => ({
      id: 'queue-' + t.id + '-' + Date.now(), timestamp: new Date().toLocaleTimeString(),
      agentName: 'QueueGuard' as const, agentRole: 'Concurrency Queue Manager',
      message: `Promoted "${t.title.slice(0, 40)}" from queue — slot freed up.`, status: 'action' as const
    }))]);
    setTasks(prev => prev.map(t => toPromote.some(p => p.id === t.id) ? { ...t, status: 'downloading' } : t));
    toPromote.forEach(t => {
      const params = taskParamsRef.current.get(t.id);
      const fail = () => {
        promotedIdsRef.current.delete(t.id);
        addToast('Could not start the download engine.', 'error');
        setTasks(prev => prev.map(x => x.id === t.id ? { ...x, status: 'error', errorMessage: 'Engine unavailable' } : x));
      };
      if (!params) { fail(); return; }
      api.startDownload(params).then(res => { if (!res.ok) fail(); }).catch(fail);
    });
  }, [tasks, maxConcurrent, addToast]);

  const getEffectiveOptions = useCallback(() => ({
    embedThumbnail: true,
    embedSubtitles,
    extractAudio: false,
    useSponsorBlock: true,
    concurrentFragments: customConcurrent,
    bufferSize: customBuffer,
    retries: customRetries
  }), [customConcurrent, customBuffer, customRetries, embedSubtitles]);

  // -------------------------------------------------------------------
  // Real download start: builds the actual yt-dlp invocation and sends
  // it to the Electron main process over IPC.
  // -------------------------------------------------------------------
  const handleStartDownload = useCallback((params: {
    video: VideoAnalysisResult;
    format: VideoFormatOption;
    crf: number;
    overrides?: Partial<{embedThumbnail: boolean; embedSubtitles: boolean; useSponsorBlock: boolean; extractAudio: boolean}>;
    requestedLanguages?: string[];
  }) => {
    const opts = { ...getEffectiveOptions(), ...params.overrides };
    const { video, format, crf } = params;
    const id = 'task-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);

    const totalMB = format.exactSizeMB ?? format.estimatedSizeMB ?? calculateEstimatedSizeMB(format, video.durationSeconds, crf);
    const eta = calculateETASeconds(totalMB, userSpeedMbps);
    const subTracks = detectSubtitlesForPlatform(video.platform, video.subtitlesAvailable);
    // 'all' is now only ever present if the user explicitly picked it in Subtitle
    // Studio — requesting every language in one go is what triggers YouTube's
    // 429 rate limit, so even then we cap it rather than blindly requesting ~140.
    const languages = params.requestedLanguages?.length ? params.requestedLanguages : selectedSubLanguages;
    const subLangs = languages.includes('all')
      ? ['en.*', 'all']
      : languages.slice(0, 5).map(l => `${l}.*`);

    const outputFormat: DownloadTask['outputFormat'] = opts.extractAudio ? 'mp3' : (format.ext || 'source');


    const newTask: DownloadTask = {
      id, videoId: video.id, url: video.url, title: video.title,
      thumbnailUrl: video.thumbnailUrl, thumbnailUrls: video.thumbnailUrls, platform: video.platform,
      selectedFormatId: format.formatId, resolution: format.resolution,
      videoCodec: format.videoCodec, audioCodec: format.audioCodec, crf,
      outputFormat,
      status: 'queued',
      progressPercent: 0,
      downloadSpeedMbps: 0,
      totalSizeMB: totalMB,
      sizeKind: format.exactSizeMB != null ? "exact" : totalMB > 0 ? "estimated" : "unknown",
      progressUnknown: totalMB <= 0,
      downloadedMB: 0,
      etaSeconds: eta,
      options: opts,
      logs: [`[engine] Queued: ${video.title}`, `[engine] Format: ${format.resolution} (${format.videoCodec}/${format.audioCodec})`,
        `[engine] Subtitle tracks detected: ${subTracks.length ? subTracks.map(t => t.languageCode).join(', ') : 'none'}`],
      priority: 'normal',
      startedAt: new Date()
    };

    const startParams: DownloadStartTask = {
      id, url: video.url, formatSelector: format.formatId,
      expectedDurationSeconds: !video.isLive && !smartTools.trimEnabled && !(opts.useSponsorBlock && video.platform === 'YouTube') ? video.durationSeconds || undefined : undefined,
      container: opts.extractAudio ? "mp3" : format.ext, crf, streams: format.streams,
      embedThumbnail: opts.embedThumbnail, embedSubtitles: opts.embedSubtitles,
      extractAudio: opts.extractAudio, useSponsorBlock: opts.useSponsorBlock,
      burnInSubtitles, subtitleLangs: subLangs,
      concurrentFragments: opts.concurrentFragments, retries: opts.retries,
      smartTools, title: video.title, resolution: format.resolution,
      useAria2,
      limitRateKBps: globalLimitRateKBps > 0 ? globalLimitRateKBps : undefined
    };
    taskParamsRef.current.set(id, startParams);

    setTasks(prev => [...prev, newTask]);
    addToast(`Queued: ${video.title.slice(0, 40)}`, 'info');
    goToSection('transfer-queue');
  }, [getEffectiveOptions, userSpeedMbps, selectedSubLanguages, burnInSubtitles, smartTools, addToast, useAria2, globalLimitRateKBps, goToSection]);

  const handleBatchAdd = useCallback((urls: string[]) => {
    const newItems: BatchDownloadItem[] = urls.map(url => ({
      id: 'batch-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      url, status: 'pending'
    }));
    setBatchItems(prev => [...prev, ...newItems]);
    addToast(`Added ${urls.length} URL(s) to batch queue`, 'info');
  }, [addToast]);

  const handleBatchAnalyze = useCallback(async () => {
    const pending = batchItems.filter(i => i.status === 'pending');
    setBatchItems(prev => prev.map(i => i.status === 'pending' ? { ...i, status: 'analyzing' } : i));
    for (const item of pending) {
      const res = await api.analyzeUrl(item.url);
      setBatchItems(prev => prev.map(i => {
        if (i.id !== item.id) return i;
        return res.ok ? { ...i, status: 'ready', video: res.data } : { ...i, status: 'error', error: res.error };
      }));
    }
    addToast('Batch analysis complete. Ready items can now be downloaded.', 'success');
  }, [batchItems, addToast]);

  const handleBatchDownload = useCallback(() => {
    const ready = batchItems.filter(i => i.status === 'ready' && i.video);
    ready.forEach(item => {
      if (item.video) {
        handleStartDownload({ video: item.video, format: item.video.availableFormats[0], crf: 20 });
      }
    });
    setBatchItems(prev => prev.filter(i => i.status !== 'ready'));
    addToast(`Started ${ready.length} batch download(s)`, 'success');
    setActiveTab('analyzer');
  }, [batchItems, handleStartDownload, addToast]);

  const handleTogglePause = useCallback(async (id: string) => {
    const task = tasks.find(t => t.id === id);
    if (!task) return;
    if (task.status === 'downloading' || task.status === 'merging') {
      try {
        const result = await api.pauseDownload(id);
        if (!result.ok) addToast('Transfer could not be paused.', 'error');
        // Only the engine close event releases the concurrency slot.
      } catch { addToast('Transfer could not be paused.', 'error'); }
      return;
    }
    if ((task.status === 'paused' || task.status === 'error') && taskParamsRef.current.has(id)) {
      promotedIdsRef.current.delete(id);
      setTasks(prev => prev.map(t => t.id === id ? { ...t, status: 'queued', errorMessage: undefined, downloadSpeedMbps: 0 } : t));
    }
  }, [tasks, addToast]);

  const handleRetryWithUpdate = useCallback(async (task: DownloadTask) => {
    if (!taskParamsRef.current.has(task.id)) { addToast('Original transfer parameters unavailable.', 'error'); return; }
    addToast('Checking yt-dlp update before retrying…', 'info');
    try {
      const result = await api.updateYtDlp();
      promotedIdsRef.current.delete(task.id);
      setTasks(prev => prev.map(t => t.id === task.id && t.status === 'error' ? {
        ...t, status: 'queued', errorMessage: undefined, downloadSpeedMbps: 0,
        logs: [...t.logs, result.message || 'Update check finished.']
      } : t));
    } catch { addToast('Update check failed. Try resuming manually.', 'error'); }
  }, [addToast]);

  const handleRemoveTask = useCallback((id: string) => {
    api.cancelDownload(id);
    taskParamsRef.current.delete(id);
    promotedIdsRef.current.delete(id);
    speedHistoryRef.current.delete(id);
    setTasks(prev => prev.filter(t => t.id !== id));
    addToast('Task removed from queue', 'info');
  }, [addToast]);

  const handlePriorityChange = useCallback((id: string, priority: DownloadTask['priority']) => {
    setTasks(prev => prev.map(t => t.id === id ? { ...t, priority } : t));
  }, []);

  const handleOpenFolder = useCallback(async (task: DownloadTask) => {
    if (task.filePath) {
      const ok = await api.showInFolder(task.filePath);
      if (!ok) addToast('File not found on disk yet.', 'error');
    } else if (downloadPath) {
      await api.openPath(downloadPath);
    }
  }, [downloadPath, addToast]);

  // -------------------------------------------------------------------
  // Settings setters that persist to the real settings.json on disk
  // -------------------------------------------------------------------
  const setDownloadPath = useCallback((p: string) => { setDownloadPathState(p); api.setSetting('downloadPath', p); }, []);
  const setNotifications = useCallback((v: boolean) => { setNotificationsState(v); api.setSetting('notifications', v); }, []);
  const setAutoStart = useCallback((v: boolean) => { setAutoStartState(v); api.setSetting('autoStart', v); }, []);
  const setMaxConcurrent = useCallback((n: number) => { setMaxConcurrentState(n); api.setSetting('maxConcurrent', n); }, []);
  const setClipboardWatch = useCallback((v: boolean) => { setClipboardWatchState(v); api.setSetting('clipboardWatch', v); }, []);
  const setGlobalLimitRateKBps = useCallback((n: number) => { setGlobalLimitRateKBpsState(n); api.setSetting('globalLimitRateKBps', n); }, []);
  const setProxyEnabled = useCallback((v: boolean) => { setProxyEnabledState(v); api.setSetting('proxyEnabled', v); }, []);
  const setUseAria2 = useCallback((v: boolean) => { setUseAria2State(v); api.setSetting('useAria2', v); }, []);
  const setAiProvider = useCallback((v: AiProvider) => { setAiProviderState(v); api.setSetting('aiProvider', v); }, []);
  const setOllamaModel = useCallback((v: string) => { setOllamaModelState(v); api.setSetting('ollamaModel', v); }, []);
  const setLmStudioModel = useCallback((v: string) => { setLmStudioModelState(v); api.setSetting('lmStudioModel', v); }, []);
  const setGroqApiKey = useCallback((v: string) => { setGroqApiKeyState(v); setConfiguredAiKeys(p => ({...p, groqApiKey: !!v})); api.setSetting('groqApiKey', v); }, []);
  const setOpenrouterApiKey = useCallback((v: string) => { setOpenrouterApiKeyState(v); setConfiguredAiKeys(p => ({...p, openrouterApiKey: !!v})); api.setSetting('openrouterApiKey', v); }, []);
  const setAnthropicApiKey = useCallback((v: string) => { setAnthropicApiKeyState(v); setConfiguredAiKeys(p => ({...p, anthropicApiKey: !!v})); api.setSetting('anthropicApiKey', v); }, []);
  const setDisableHardwareAcceleration = useCallback((v: boolean) => { setDisableHardwareAccelerationState(v); api.setSetting('disableHardwareAcceleration', v); }, []);
  const setProxyUrl = useCallback((v: string) => { setProxyUrlState(v); api.setSetting('proxyUrl', v); }, []);

  useEffect(() => { if (settingsLoaded) api.setSetting('embedSubtitles', embedSubtitles); }, [embedSubtitles, settingsLoaded]);
  useEffect(() => { if (settingsLoaded) api.setSetting('selectedSubLanguages', selectedSubLanguages); }, [selectedSubLanguages, settingsLoaded]);
  useEffect(() => { if (settingsLoaded) api.setSetting('customConcurrent', customConcurrent); }, [customConcurrent, settingsLoaded]);
  useEffect(() => { if (settingsLoaded) api.setSetting('customBuffer', customBuffer); }, [customBuffer, settingsLoaded]);
  useEffect(() => { if (settingsLoaded) api.setSetting('customRetries', customRetries); }, [customRetries, settingsLoaded]);
  useEffect(() => { if (settingsLoaded) api.setSetting('smartTools', smartTools); }, [smartTools, settingsLoaded]);

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen flex flex-col relative theme-surface"
      style={{ background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
      <CommandPalette open={commandOpen} onClose={() => setCommandOpen(false)} commands={[
        { label: 'New download', description: 'Analyze a supported media URL', run: () => goToSection('analyze-link') },
        { label: 'Transfer queue', description: 'Inspect, pause or retry transfers', run: () => goToSection('transfer-queue') },
        { label: 'Batch downloads', description: 'Analyze multiple URLs', run: () => goToSection('batch-downloads') },
        { label: 'Media tools', description: 'Speed, subtitles and processing', run: () => goToSection('media-tools') },
        { label: 'Browser', description: 'Open embedded browser', run: () => setActiveTab('browser') },
        { label: 'AI agents', description: 'Open AI workspace', run: () => setActiveTab('agents') },
        { label: 'Desktop engine', description: 'Inspect native integration', run: () => setActiveTab('bridge') },
        { label: 'Settings', description: 'Themes, folders and preferences', run: () => setActiveTab('settings') }
      ]} />

      <div className="relative z-10 flex flex-col min-h-screen">
        <ToastSystem toasts={toasts} onRemove={removeToast} />
        <Navbar
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          isWindowsConnected={isWindowsConnected}
          activeDownloads={tasks.filter(t => t.status === 'downloading').length}
          onCommand={() => setCommandOpen(true)}
        />

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
          <AnimatePresence mode="wait">
            {activeTab === 'analyzer' && (
              <motion.div
                key="analyzer"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                transition={{ duration: 0.3 }}
                className="space-y-8"
              >
                <HeroBanner tasks={tasks} connected={isWindowsConnected} onNavigate={goToSection} onCommand={() => setCommandOpen(true)} />
                <div className="studio-jumps" aria-label="Workspace shortcuts">
                  {[['analyze-link','Analyze URL'],['transfer-queue','Transfer queue'],['batch-downloads','Batch downloads'],['media-tools','Media tools']].map(([id,label]) => <button key={id} onClick={() => goToSection(id)}>{label}</button>)}
                </div>
                <section id="analyze-link" className="studio-section" tabIndex={-1}>
                  <VideoAnalyzer currentVideo={currentVideo} onSelectVideo={setCurrentVideo} onStartDownload={handleStartDownload} userSpeedMbps={userSpeedMbps} setUserSpeedMbps={setUserSpeedMbps} />
                </section>
                <section id="transfer-queue" className="studio-section" tabIndex={-1}>
                  <DownloadQueue tasks={tasks} onRemoveTask={handleRemoveTask} onTogglePause={handleTogglePause} onPriorityChange={handlePriorityChange} onOpenFolder={handleOpenFolder} onRetryWithUpdate={handleRetryWithUpdate} />
                </section>
                <SystemDashboard stats={systemStats} />
                <section id="media-tools" className="studio-section space-y-5" tabIndex={-1}>
                <SpeedBoosterPanel
                  activeProfile={speedProfile}
                  onSelectProfile={(p) => {
                    setSpeedProfile(p);
                    setCustomConcurrent(p.concurrentFragments);
                    setCustomBuffer(p.bufferSize);
                    setCustomRetries(p.retries);
                    api.setSetting('speedProfile', p.name);
                    addToast(`Speed profile: ${p.name} (${p.concurrentFragments} fragments)`, 'info');
                  }}
                  customConcurrent={customConcurrent}
                  onCustomConcurrentChange={setCustomConcurrent}
                  customBuffer={customBuffer}
                  onCustomBufferChange={setCustomBuffer}
                  customRetries={customRetries}
                  onCustomRetriesChange={setCustomRetries}
                />
                <SubtitleStudio
                  video={currentVideo}
                  embedSubtitles={embedSubtitles}
                  setEmbedSubtitles={setEmbedSubtitles}
                  burnInSubtitles={burnInSubtitles}
                  setBurnInSubtitles={setBurnInSubtitles}
                  selectedLanguages={selectedSubLanguages}
                  setSelectedLanguages={setSelectedSubLanguages}
                />
                <SmartToolbox tools={smartTools} setTools={setSmartTools} previewThumbnail={currentVideo?.thumbnailUrl} previewThumbnailAlternatives={currentVideo?.thumbnailUrls} />
                </section>
                <section id="batch-downloads" className="studio-section" tabIndex={-1}>
                <BatchDownloader
                  items={batchItems}
                  onAddItems={handleBatchAdd}
                  onRemoveItem={(id) => setBatchItems(prev => prev.filter(i => i.id !== id))}
                  onAnalyzeAll={handleBatchAnalyze}
                  onDownloadAll={handleBatchDownload}
                />
                </section>
              </motion.div>
            )}

            {activeTab === 'browser' && (
              <motion.div
                key="browser"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                transition={{ duration: 0.3 }}
              >
                <BuiltInBrowser
                  onSelectVideoForAnalysis={(video) => {
                    setCurrentVideo(video);
                    setActiveTab('analyzer');
                  }}
                  onInstantDownload={(video) => {
                    setCurrentVideo(video);
                    handleStartDownload({ video, format: video.availableFormats[0], crf: 20 });
                  }}
                />
              </motion.div>
            )}

            {activeTab === 'agents' && (
              <motion.div
                key="agents"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                transition={{ duration: 0.3 }}
              >
                <AgentsHub
                  logs={agentLogs}
                  onAddLog={(log) => setAgentLogs(prev => [...prev, log])}
                  onSelectVideoForAnalysis={(video) => {
                    setCurrentVideo(video);
                    setActiveTab('analyzer');
                  }}
                  onStartAgentDownload={(video, chosenCrf, resolutionHint, audioOnly, subtitleLanguages) => {
                    setCurrentVideo(video);
                    const matches = video.availableFormats.filter(f => f.resolution !== 'Audio Only');
                    const matched = audioOnly ? video.availableFormats.find(f => f.resolution === 'Audio Only')
                      : resolutionHint ? matches.find(f => f.resolution.startsWith(resolutionHint)) || matches.find(f => Number.parseInt(f.resolution) <= Number(resolutionHint)) : null;
                    const format = matched || matches[0] || video.availableFormats[0];
                    if (!format) {addToast('No usable formats found.', 'error'); return;}
                    handleStartDownload({ video, format, crf: chosenCrf, overrides: {extractAudio: !!audioOnly, ...(subtitleLanguages?.length ? {embedSubtitles:true} : {})}, requestedLanguages:subtitleLanguages });
                  }}
                />
              </motion.div>
            )}

            {activeTab === 'bridge' && (
              <motion.div
                key="bridge"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                transition={{ duration: 0.3 }}
              >
                <WindowsBridgeModal />
              </motion.div>
            )}

            {activeTab === 'settings' && (
              <motion.div
                key="settings"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                transition={{ duration: 0.3 }}
                className="space-y-8"
              >
                <ThemeSelector
                  activeTheme={activeTheme}
                  onThemeChange={(id) => {
                    setActiveTheme(id);
                    api.setSetting('theme', id);
                    addToast(`Theme applied: ${id}`, 'success');
                  }}
                />
                <SettingsPanel
                  downloadPath={downloadPath}
                  setDownloadPath={setDownloadPath}
                  notifications={notifications}
                  setNotifications={setNotifications}
                  autoStart={autoStart}
                  setAutoStart={setAutoStart}
                  maxConcurrent={maxConcurrent}
                  setMaxConcurrent={setMaxConcurrent}
                  isWindowsConnected={isWindowsConnected}
                  clipboardWatch={clipboardWatch}
                  setClipboardWatch={setClipboardWatch}
                  history={history}
                  onClearHistory={() => api.clearHistory().then(setHistory)}
                  globalLimitRateKBps={globalLimitRateKBps}
                  setGlobalLimitRateKBps={setGlobalLimitRateKBps}
                  proxyEnabled={proxyEnabled}
                  setProxyEnabled={setProxyEnabled}
                  proxyUrl={proxyUrl}
                  setProxyUrl={setProxyUrl}
                  useAria2={useAria2}
                  setUseAria2={setUseAria2}
                  aiProvider={aiProvider}
                  ollamaModel={ollamaModel} setOllamaModel={setOllamaModel}
                  lmStudioModel={lmStudioModel} setLmStudioModel={setLmStudioModel}
                  setAiProvider={setAiProvider}
                  groqApiKey={groqApiKey}
                  groqApiKeyConfigured={configuredAiKeys.groqApiKey}
                  setGroqApiKey={setGroqApiKey}
                  openrouterApiKey={openrouterApiKey}
                  openrouterApiKeyConfigured={configuredAiKeys.openrouterApiKey}
                  setOpenrouterApiKey={setOpenrouterApiKey}
                  anthropicApiKey={anthropicApiKey}
                  anthropicApiKeyConfigured={configuredAiKeys.anthropicApiKey}
                  setAnthropicApiKey={setAnthropicApiKey}
                  disableHardwareAcceleration={disableHardwareAcceleration}
                  setDisableHardwareAcceleration={setDisableHardwareAcceleration}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        <footer className="border-t border-slate-800/80 bg-[#05070a]/90 backdrop-blur-md py-5 px-4 sm:px-8 mt-16 text-xs text-slate-500 relative z-10">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 font-mono">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1.5 text-cyan-400 font-bold">
                <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                AnyDL Studio · v7.2
              </span>
              <span className="text-slate-600">|</span>
              <span>yt-dlp + FFmpeg + Auto-Subs + Themes</span>
            </div>
            <div className="flex items-center gap-4">
              <span className={isWindowsConnected && engineReady ? 'text-emerald-400 font-semibold' : isWindowsConnected ? 'text-amber-400' : 'text-slate-400'}>
                {isWindowsConnected ? engineReady === null ? '○ Checking engine' : engineReady ? '● Desktop Engine Ready' : '○ Engine incomplete — check Engine tab' : '○ Browser Preview (no engine)'}
              </span>
              <span className="text-slate-600">•</span>
              <span>
                Queue: {tasks.length} | Theme: {activeTheme} | Speed: {speedProfile.name}
                {embedSubtitles ? ' | Subs: ON' : ' | Subs: OFF'}
              </span>
            </div>
          </div>
        </footer>
        <QuickActionFab
          onPasteDownload={async (url) => {
            const res = await api.analyzeUrl(url);
            if (res.ok) {
              setCurrentVideo(res.data);
              setActiveTab('analyzer');
              addToast('Link analyzed — pick a quality below and hit Start Download.', 'success');
            } else {
              addToast(res.error, 'error');
            }
          }}
        />
      </div>
    </div>
    </MotionConfig>
  );
}
