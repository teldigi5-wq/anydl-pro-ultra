import type { DownloadTask, DownloadStatus } from '../types/index.ts';

export const occupiesSlot = (status: DownloadStatus) =>
  status === 'downloading' || status === 'merging' || status === 'post-processing' || status === 'analyzing';

const priority = { urgent: 0, high: 1, normal: 2, low: 3 } as const;
const finite = (value: number) => Number.isFinite(value) ? Math.max(0, value) : 0;

export function selectQueuedTasks<T extends Pick<DownloadTask, 'id' | 'status' | 'priority'>>(tasks: readonly T[], limit: number, reserved: ReadonlySet<string>): T[] {
  const slots = Math.max(0, Math.floor(finite(limit)) - tasks.filter(t => occupiesSlot(t.status) || (t.status === 'queued' && reserved.has(t.id))).length);
  return tasks.filter(t => t.status === 'queued' && !reserved.has(t.id))
    .sort((a, b) => priority[a.priority] - priority[b.priority]).slice(0, slots);
}

export function summarizeTransfers(tasks: readonly Pick<DownloadTask, 'status' | 'downloadSpeedMbps' | 'progressPercent'>[]) {
  const active = tasks.filter(t => occupiesSlot(t.status));
  return {
    active: active.length,
    waiting: tasks.filter(t => t.status === 'queued').length,
    completed: tasks.filter(t => t.status === 'completed').length,
    errors: tasks.filter(t => t.status === 'error').length,
    paused: tasks.filter(t => t.status === 'paused').length,
    speed: active.filter(t => t.status === 'downloading').reduce((sum, t) => sum + finite(t.downloadSpeedMbps), 0),
    progress: active.length ? active.reduce((sum, t) => sum + Math.min(100, finite(t.progressPercent)), 0) / active.length : 0
  };
}
