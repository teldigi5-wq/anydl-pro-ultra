import { memo } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowDown, Command, Activity, Layers, CheckCircle, AlertCircle } from 'lucide-react';
import type { DownloadTask } from '../types';
import { summarizeTransfers } from '../lib/transferModel';

interface Props {
  tasks: DownloadTask[];
  connected: boolean;
  onNavigate: (section: string) => void;
  onCommand: () => void;
}

export const HeroBanner = memo(function HeroBanner({ tasks, connected, onNavigate, onCommand }: Props) {
  const summary = summarizeTransfers(tasks);
  const reduced = useReducedMotion();
  return (
    <section className="studio-hero">
      <div className="studio-hero-grid" />
      <div className="studio-hero-copy">
        <div className="studio-state"><span className={connected ? 'studio-dot live' : 'studio-dot'} />{connected ? 'Desktop connected' : 'Browser preview'}</div>
        <motion.h1 initial={reduced ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>Your media.<br /><span>Your workspace.</span></motion.h1>
        <p>Analyze supported links, choose a format and manage transfers in one place.</p>
        <div className="studio-actions">
          <button className="studio-primary" onClick={() => onNavigate('analyze-link')}><ArrowDown size={17} /> New download</button>
          <button className="studio-secondary" onClick={onCommand}><Command size={16} /> Command palette <kbd>Ctrl K</kbd></button>
        </div>
        <small>Only download media you have permission to save.</small>
      </div>
      <div className="studio-transfer-summary">
        <div className="studio-speed-card">
          <div className="studio-speed-label"><Activity size={16} /> Download throughput</div>
          <div className="studio-speed-value"><strong>{summary.speed.toFixed(2)}</strong><span>MiB/s</span></div>
          <p>{summary.active ? `${summary.active} active transfer${summary.active === 1 ? '' : 's'}` : 'No active transfers'}</p>
          <button className="studio-secondary" onClick={() => onNavigate('transfer-queue')}>View transfer queue</button>
        </div>
      </div>
      <div className="studio-metrics">
        {[{ label: 'Active', value: summary.active, Icon: Activity }, { label: 'Waiting', value: summary.waiting, Icon: Layers }, { label: 'Completed', value: summary.completed, Icon: CheckCircle }, { label: 'Needs attention', value: summary.errors, Icon: AlertCircle }].map(({label,value,Icon},i) =>
          <motion.button key={label} onClick={() => onNavigate('transfer-queue')} className="studio-metric" initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduced ? 0 : i*.055 }}><Icon size={17} /><span>{label}</span><strong>{value}</strong></motion.button>
        )}
      </div>
    </section>
  );
});
