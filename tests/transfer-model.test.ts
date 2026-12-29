import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectQueuedTasks, summarizeTransfers, occupiesSlot } from '../src/lib/transferModel.ts';
import type { DownloadStatus, DownloadTask } from '../src/types/index.ts';

const queued = (id: string, priority: DownloadTask['priority'] = 'normal', status: DownloadStatus = 'queued') => ({ id, priority, status });
test('batch of jobs cannot exceed available concurrency', () => {
  const jobs = [queued('a'), queued('b'), queued('c'), queued('d')];
  assert.deepEqual(selectQueuedTasks(jobs, 2, new Set()).map(t => t.id), ['a','b']);
  assert.deepEqual(selectQueuedTasks(jobs, 2, new Set(['a','b'])), []);
});
test('merging and post-processing retain slots until finished', () => {
  assert.equal(occupiesSlot('merging'), true);
  assert.equal(occupiesSlot('post-processing'), true);
  assert.equal(occupiesSlot('paused'), false);
  const jobs = [queued('a','normal','merging'), queued('b','normal','post-processing'), queued('c')];
  assert.equal(selectQueuedTasks(jobs, 2, new Set()).length, 0);
  assert.equal(selectQueuedTasks(jobs, 3, new Set())[0].id, 'c');
});
test('priority then insertion order; completed or reserved entries never restart', () => {
  const jobs = [queued('low','low'), queued('urgent1','urgent'), queued('urgent2','urgent'), queued('done','urgent','completed'), queued('normal')];
  assert.deepEqual(selectQueuedTasks(jobs, 3, new Set(['urgent1'])).map(t => t.id), ['urgent2','normal']);
});
test('telemetry never counts stale completed speeds or invalid progress', () => {
  const summary = summarizeTransfers([
    { status:'downloading', downloadSpeedMbps: 7.5, progressPercent: 120 },
    { status:'merging', downloadSpeedMbps: 9, progressPercent: 80 },
    { status:'completed', downloadSpeedMbps: 100, progressPercent: 100 },
    { status:'queued', downloadSpeedMbps: 0, progressPercent: 0 },
    { status:'error', downloadSpeedMbps: NaN, progressPercent: NaN }
  ]);
  assert.deepEqual(summary, { active:2, waiting:1, completed:1, errors:1, paused:0, speed:7.5, progress:90 });
});
test('empty state and invalid slot limits are safe', () => {
  assert.equal(summarizeTransfers([]).speed, 0);
  assert.deepEqual(selectQueuedTasks([queued('a')], NaN, new Set()), []);
});
