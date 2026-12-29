import { MediaThumbnail } from './MediaThumbnail';
import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { DownloadTask } from '../types';
import { occupiesSlot } from '../lib/transferModel';
import { formatDuration } from '../utils/qualityEngine';
import {
  Play, Pause, CheckCircle2, Terminal, FolderOpen, Copy, Trash2,
  Zap, Award, ArrowUp, ArrowDown, Gauge, Clock, HardDrive, RefreshCcw
} from 'lucide-react';
import confetti from 'canvas-confetti';

// Ticks on its own 1s interval so it never triggers a re-render of the
// parent task list — real elapsed time, isolated cost.
const ElapsedTimer: React.FC<{ startedAt: Date }> = ({ startedAt }) => {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick(n => n + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  return <span className="text-slate-400 font-mono" title="Elapsed time">⏱ {formatDuration(seconds)}</span>;
};

// Tiny real-data sparkline of the last ~24 speed samples for this task.
const SpeedSparkline: React.FC<{ data: number[] }> = ({ data }) => {
  const max = Math.max(0.1, ...data);
  const w = 48, h = 14;
  const points = data.map((v, i) => {
    const x = (i / Math.max(1, data.length - 1)) * w;
    const y = h - (v / max) * h;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0" aria-hidden="true">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity={0.85} />
    </svg>
  );
};

interface DownloadQueueProps {
  tasks: DownloadTask[];
  onRemoveTask: (id: string) => void;
  onTogglePause: (id: string) => void;
  onPriorityChange: (id: string, priority: DownloadTask['priority']) => void;
  onOpenFolder?: (task: DownloadTask) => void;
  onRetryWithUpdate?: (task: DownloadTask) => void;
}

export const DownloadQueue: React.FC<DownloadQueueProps> = ({
  tasks,
  onRemoveTask,
  onTogglePause,
  onPriorityChange,
  onOpenFolder,
  onRetryWithUpdate
}) => {
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const terminalRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('arrival');
  const selectedTask = tasks.find(t => t.id === selectedTaskId) || tasks[0];
  useEffect(() => {
    if (terminalRef.current) terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
  }, [selectedTask?.logs.length, selectedTaskId]);

  const filteredTasks = tasks.filter(t => (filterStatus === 'all' || (filterStatus === 'active' ? occupiesSlot(t.status) : t.status === filterStatus)) &&
    (t.title + ' ' + t.platform + ' ' + t.resolution).toLowerCase().includes(search.trim().toLowerCase()));
  if (sort === 'progress') filteredTasks.sort((a,b) => b.progressPercent - a.progressPercent);
  if (sort === 'title') filteredTasks.sort((a,b) => a.title.localeCompare(b.title));
  const downloadingCount = tasks.filter(t => occupiesSlot(t.status)).length;
  const completedCount = tasks.filter(t => t.status === 'completed').length;
  const totalSize = tasks.filter(t => t.status === 'queued').reduce((sum, t) => sum + t.totalSizeMB, 0);

  if (tasks.length === 0) {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="rounded-3xl border border-slate-800/80 bg-slate-900/50 p-12 text-center backdrop-blur-md"
      >
        <div className="w-20 h-20 rounded-3xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center mx-auto mb-5 shadow-lg shadow-cyan-500/10">
          <Zap className="w-10 h-10 text-cyan-400 animate-pulse" />
        </div>
        <h3 className="text-xl font-black text-slate-200">No transfers yet</h3>
        <p className="text-sm text-slate-400 mt-2 max-w-md mx-auto leading-relaxed">
          Analyze a supported media link or add a batch to start a transfer.
        </p>
      </motion.div>
    );
  }

  const handleCelebrate = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    confetti({ particleCount: 120, spread: 80, origin: { y: 0.6 }, colors: ['#06b6d4', '#10b981', '#8b5cf6'] });
  };

  const getPriorityColor = (p: DownloadTask['priority']) => {
    switch (p) {
      case 'urgent': return 'text-red-400 bg-red-950 border-red-500/40';
      case 'high': return 'text-orange-400 bg-orange-950 border-orange-500/40';
      case 'normal': return 'text-cyan-400 bg-cyan-950 border-cyan-500/40';
      case 'low': return 'text-slate-400 bg-slate-800 border-slate-600';
    }
  };

  return (
    <div className="space-y-6">
      {/* Queue Stats Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-xl font-black flex items-center gap-2.5 text-slate-100">
            <span className="w-3 h-3 rounded-full bg-cyan-400 animate-ping shadow-lg shadow-cyan-400/50" />
            Transfer queue
          </h3>
          <p className="text-xs text-slate-400 font-mono mt-1">
            {downloadingCount} active • {completedCount} completed • {tasks.length} total • ~{totalSize.toFixed(0)} MB queued
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-900/80 border border-slate-800">
          {['all', 'active', 'queued', 'completed', 'paused', 'error'].map(status => (
            <button
              key={status}
              onClick={() => setFilterStatus(status)}
              aria-pressed={filterStatus === status}
              className={`px-3.5 py-1.5 rounded-xl text-[11px] font-bold uppercase transition-all cursor-pointer ${
                filterStatus === status
                  ? 'bg-cyan-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-3 items-center">
        <input aria-label="Search transfers" placeholder="Search title, platform or resolution" value={search} onChange={e => setSearch(e.target.value)} className="min-w-56 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm" />
        <select aria-label="Sort transfers" value={sort} onChange={e => setSort(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm">
          <option value="arrival">Arrival order</option><option value="progress">Highest progress</option><option value="title">Title A–Z</option>
        </select>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Queue List */}
        <div className="lg:col-span-7 space-y-3">
          {filteredTasks.length === 0 && <p className="p-6 text-sm text-slate-400">No transfers match these filters.</p>}
          <AnimatePresence>
            {filteredTasks.map(task => {
              const isCompleted = task.status === 'completed';
              const isDownloading = task.status === 'downloading' || task.status === 'merging';
              const isPaused = task.status === 'paused';
              const isSelected = selectedTask?.id === task.id;

              return (
                <motion.div
                  key={task.id}
                  layout
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -50 }}
                  onClick={() => setSelectedTaskId(task.id)}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer ${
                    isSelected
                      ? 'border-cyan-500/70 bg-slate-900/95 shadow-xl shadow-cyan-500/10 scale-[1.01]'
                      : 'border-slate-800 bg-slate-900/60 hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex items-start gap-4">
                    {/* Thumbnail */}
                    <div className="relative w-28 h-[4.5rem] rounded-xl overflow-hidden bg-slate-800 shrink-0 border border-slate-700/60 group">
                      <MediaThumbnail src={task.thumbnailUrl} alternatives={task.thumbnailUrls} alt={task.title} className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500" />
                      <div className="absolute top-1 left-1 px-1.5 py-0.5 rounded text-[9px] font-bold bg-black/80 text-cyan-300 border border-cyan-500/30 font-mono">
                        {task.resolution}
                      </div>
                      {isCompleted && (
                        <div className="absolute inset-0 bg-emerald-500/20 flex items-center justify-center">
                          <CheckCircle2 className="w-6 h-6 text-emerald-400" />
                        </div>
                      )}
                    </div>

                    {/* Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-bold text-slate-100 truncate">{task.title}</h4>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className={`text-[9px] uppercase font-bold px-2 py-0.5 rounded-full border ${getPriorityColor(task.priority)}`}>
                            {task.priority}
                          </span>
                          <span className={`text-[9px] uppercase font-bold px-2 py-0.5 rounded-full ${
                            isCompleted ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/40' :
                            isPaused ? 'bg-yellow-950 text-yellow-300 border border-yellow-500/40' :
                            task.status === 'error' ? 'bg-red-950 text-red-300 border border-red-500/40' :
                            task.status === 'queued' ? 'bg-slate-800 text-slate-300 border border-slate-600/60' :
                            'bg-cyan-950 text-cyan-300 border border-cyan-500/40 animate-pulse'
                          }`}>
                            {task.status}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] font-mono text-slate-400">
                        <span className="text-cyan-400 font-semibold">{task.videoCodec.toUpperCase()}</span>
                        <span className="text-slate-600">|</span>
                        <span className="text-purple-400 font-semibold">CRF {task.crf}</span>
                        <span className="text-slate-600">|</span>
                        <span>{task.outputFormat.toUpperCase()}</span>
                        <span className="text-slate-600">|</span>
                        <span className="text-orange-300">{task.options.concurrentFragments}x fragments</span>
                        <span className="text-slate-600">|</span>
                        <span>{task.sizeKind === "unknown" ? "Size unknown" : (task.sizeKind === "estimated" ? "~" : "") + task.totalSizeMB.toFixed(2) + " MiB"}</span>
                      </div>

                      {/* Progress */}
                      <div className="mt-3">
                        <div className="flex items-center justify-between text-xs mb-1 font-mono">
                          <span className="text-slate-300">
                            {task.downloadedMB.toFixed(2)} MiB / {task.sizeKind === "unknown" ? "unknown" : (task.sizeKind === "estimated" ? "~" : "") + task.totalSizeMB.toFixed(2) + " MiB"}
                          </span>
                          {isDownloading && (
                            <span className="text-emerald-400 font-bold flex items-center gap-2">
                              <Gauge className="w-3 h-3" />
                              <span>{task.downloadSpeedMbps.toFixed(2)} MiB/s</span>
                              {task.speedHistory && task.speedHistory.length > 1 && (
                                <SpeedSparkline data={task.speedHistory} />
                              )}
                              <span className="text-slate-600">|</span>
                              <Clock className="w-3 h-3" />
                              <span>ETA {task.etaSeconds > 0 ? formatDuration(task.etaSeconds) : "—"}</span>
                              <span className="text-slate-600">|</span>
                              {task.startedAt && <ElapsedTimer startedAt={task.startedAt} />}
                            </span>
                          )}
                          {isCompleted && (
                            <span className="text-emerald-400 font-bold flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Ready in PC
                            </span>
                          )}
                          {task.status === "post-processing" && <span className="text-purple-300">AI processing {task.processingProgress != null ? task.processingProgress + "%" : "…"}</span>}
                          {isPaused && (
                            <span className="text-yellow-400 font-bold">Paused</span>
                          )}
                        </div>
                        <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden relative">
                          <motion.div
                            className={`h-full rounded-full ${
                              isCompleted
                                ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                                : isPaused
                                ? 'bg-gradient-to-r from-yellow-500 to-orange-400'
                                : 'bg-gradient-to-r from-cyan-500 via-blue-500 to-indigo-500'
                            }`}
                            initial={{ width: 0 }}
                            animate={{ width: task.status === "post-processing" ? `${task.processingProgress ?? 0}%` : task.progressUnknown ? "0%" : `${task.progressPercent}%` }}
                            transition={{ duration: 0.5 }}
                          />
                          {isDownloading && (
                            <div className={task.progressUnknown ? "absolute inset-0 bg-cyan-500/30 animate-pulse rounded-full" : "absolute inset-0 bg-white/10 animate-pulse rounded-full"} />
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-col gap-1 shrink-0">
                      {!isCompleted && task.status !== "post-processing" && (
                        <button
                          onClick={(e) => { e.stopPropagation(); onTogglePause(task.id); }}
                          className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-all"
                          title={isDownloading ? 'Pause' : task.status === 'error' ? 'Retry' : 'Resume'}
                        >
                          {isDownloading ? <Pause className="w-4 h-4" /> : <Play className={`w-4 h-4 ${task.status === 'error' ? 'text-amber-400' : 'text-emerald-400'}`} />}
                        </button>
                      )}
                      <div className="flex flex-col gap-0.5">
                        <button
                          onClick={(e) => { e.stopPropagation(); onPriorityChange(task.id, 'urgent'); }}
                          className="p-1 rounded-lg hover:bg-red-950 text-slate-500 hover:text-red-400 transition-all"
                          title="Urgent Priority"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          onClick={(e) => { e.stopPropagation(); onPriorityChange(task.id, 'low'); }}
                          className="p-1 rounded-lg hover:bg-slate-700 text-slate-500 hover:text-slate-300 transition-all"
                          title="Low Priority"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                      {isCompleted && (
                        <button
                          onClick={(e) => { e.stopPropagation(); handleCelebrate(); }}
                          className="p-2 rounded-xl bg-emerald-950 border border-emerald-500/50 text-emerald-400 hover:bg-emerald-900 transition-all"
                        >
                          <Award className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        onClick={(e) => { e.stopPropagation(); onRemoveTask(task.id); }}
                        disabled={task.status === "post-processing"}
                        className="p-2 rounded-xl bg-slate-800/80 hover:bg-red-950 hover:text-red-400 text-slate-500 transition-all"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>

        {/* Terminal Output */}
        <div className="lg:col-span-5">
          <div className="rounded-2xl border border-slate-800 bg-[#05070a] p-5 font-mono shadow-2xl h-full flex flex-col sticky top-24">
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-800/80">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-cyan-400" />
                <span className="text-xs font-bold text-slate-200">
                  Live Engine Terminal
                </span>
                <span className="text-[10px] text-cyan-500 font-mono bg-cyan-950/60 px-2 py-0.5 rounded border border-cyan-500/30">
                  {selectedTask?.videoId?.slice(0, 12) || 'Idle'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-yellow-500/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-green-500/80" />
              </div>
            </div>

            <div ref={terminalRef} className="flex-1 min-h-[240px] max-h-[400px] overflow-y-auto space-y-1.5 text-xs text-slate-300 pr-2">
              {selectedTask ? (
                selectedTask.logs.map((log, idx) => (
                  <div key={idx} className="flex items-start gap-2 leading-relaxed">
                    <span className="text-slate-600 select-none shrink-0">&gt;</span>
                    <span className={
                      /^ERROR:|^\[error\]/i.test(log)
                        ? 'text-red-400 font-bold'
                        : log.includes('[download]')
                        ? 'text-cyan-300 font-semibold'
                        : log.includes('MERGE') || log.includes('Finished')
                        ? 'text-emerald-400 font-bold'
                        : log.includes('CRF') || log.includes('AV1')
                        ? 'text-purple-300'
                        : log.includes('fragments')
                        ? 'text-orange-300'
                        : 'text-slate-400'
                    }>
                      {log}
                    </span>
                  </div>
                ))
              ) : (
                <div className="text-slate-600 text-center py-16 text-sm">No active job selected</div>
              )}
            </div>
            {selectedTask?.status === 'error' && (
              <button
                onClick={() => onRetryWithUpdate?.(selectedTask)}
                className="mt-3 w-full py-2.5 rounded-xl bg-amber-950/60 border border-amber-500/40 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-amber-900/60 transition-all"
              >
                <RefreshCcw className="w-3.5 h-3.5" /> Update yt-dlp & Retry
              </button>
            )}

            {selectedTask && (
              <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2">
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(`yt-dlp -f "${selectedTask.selectedFormatId}" --concurrent-fragments ${selectedTask.options.concurrentFragments} "${selectedTask.url}"`);
                    setCopiedCmd(true);
                    setTimeout(() => setCopiedCmd(false), 2000);
                  }}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-xs text-slate-300 font-mono transition-all"
                >
                  <Copy className="w-3.5 h-3.5 text-cyan-400" />
                  {copiedCmd ? 'Copied!' : 'Copy CLI'}
                </button>
                <button
                  onClick={() => { onOpenFolder?.(selectedTask); if (selectedTask.status === 'completed') handleCelebrate(); }}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-950/80 border border-emerald-500/40 text-emerald-300 text-xs font-semibold hover:bg-emerald-900 transition-all"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> Open PC Folder
                </button>
                <button
                  onClick={handleCelebrate}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-300 text-xs font-semibold hover:bg-slate-700 transition-all"
                >
                  <HardDrive className="w-3.5 h-3.5" /> {selectedTask.totalSizeMB} MB
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
