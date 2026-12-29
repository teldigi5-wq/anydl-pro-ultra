import type { DownloadTask } from '../types/index.ts';
import type { DownloadStartTask } from './api.ts';

export const RECOVERY_KEY = 'anydl.transfer-recovery.v1';
const MAX_RECORDS = 500;
const MAX_LENGTH = 4_000_000;
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
const webUrl = (url: unknown): url is string => {
  if (typeof url !== 'string' || url.length > 16384) return false;
  try { const u = new URL(url); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password; }
  catch { return false; }
};
type Saved = { task: Pick<DownloadTask,'id'|'videoId'|'title'|'url'|'platform'|'thumbnailUrl'|'thumbnailUrls'|'selectedFormatId'|'resolution'|'videoCodec'|'audioCodec'|'crf'|'outputFormat'|'priority'|'options'>; params: DownloadStartTask };
export type Recovered = { task: DownloadTask; params: DownloadStartTask };

export function encodeRecovery(tasks: readonly DownloadTask[], params: ReadonlyMap<string, DownloadStartTask>): string {
  const rows: Saved[] = [];
  for (const t of tasks) {
    const p = params.get(t.id);
    if (!p || t.status === 'completed') continue;
    const {id, videoId, title, url, platform, thumbnailUrl, thumbnailUrls, selectedFormatId, resolution, videoCodec, audioCodec, crf, outputFormat, priority, options} = t;
    rows.push({ task: {id, videoId, title, url, platform, thumbnailUrl, thumbnailUrls, selectedFormatId, resolution, videoCodec, audioCodec, crf, outputFormat, priority, options}, params:p });
  }
  const snapshot = JSON.stringify({version:1, rows});
  if (rows.length > MAX_RECORDS || snapshot.length > MAX_LENGTH) throw new Error('Recovery storage limit exceeded.');
  return snapshot;
}

export function decodeRecovery(raw: string | null): Recovered[] {
  if (!raw || raw.length > MAX_LENGTH) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!parsed || typeof parsed !== 'object' || !('version' in parsed) || parsed.version !== 1 || !('rows' in parsed) || !Array.isArray(parsed.rows) || parsed.rows.length > MAX_RECORDS) return [];
  const seen = new Set<string>();
  const rows: Recovered[] = [];
  for (const row of parsed.rows) {
    const t = row?.task, p = row?.params;
    if (!t || !p || !validId(t.id) || t.id !== p.id || seen.has(t.id) || !webUrl(t.url) || p.url !== t.url ||
        typeof p.formatSelector !== 'string' || !p.formatSelector || p.formatSelector.length > 1024 || p.formatSelector !== t.selectedFormatId ||
        typeof p.container !== 'string' || !/^[a-z0-9]{1,12}$/i.test(p.container) ||
        !['low','normal','high','urgent'].includes(t.priority) || !t.options || typeof t.options !== 'object' ||
        ![t.title,t.platform,t.resolution,t.videoCodec,t.audioCodec,t.outputFormat,t.videoId,t.thumbnailUrl].every(v => typeof v === 'string') ||
        !Array.isArray(p.subtitleLangs) || !p.subtitleLangs.every((v: unknown) => typeof v === 'string') ||
        ![p.concurrentFragments,p.retries,p.crf].every(Number.isFinite)) continue;
    seen.add(t.id);
    rows.push({ task: {...t, status:'paused', progressPercent:0, progressUnknown:true, totalSizeMB:0, sizeKind:'unknown',
      downloadedMB:0, downloadSpeedMbps:0, etaSeconds:0, logs:['[recovery] Restored unfinished transfer. Resume to let the engine discover existing partial data.'],
      filePath:undefined, startedAt:undefined, completedAt:undefined, errorMessage:undefined, speedHistory:[] }, params:p });
  }
  return rows;
}
