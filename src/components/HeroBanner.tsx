import { memo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowDown, Command, Activity, Layers, CheckCircle, AlertCircle, Monitor } from 'lucide-react';
import type { DownloadTask } from '../types';
import { summarizeTransfers } from '../lib/transferModel';
import { TransferScene } from './TransferScene';
import { getTheme, type ThemeId } from '../themes/themeSystem';

interface Props {
  tasks: DownloadTask[];
  connected: boolean;
  theme: ThemeId;
  hardwareDisabled: boolean;
  onNavigate: (section: string) => void;
  onCommand: () => void;
}

export const HeroBanner = memo(function HeroBanner({ tasks, connected, theme, hardwareDisabled, onNavigate, onCommand }: Props) {
  const summary = summarizeTransfers(tasks);
  const reduced = useReducedMotion();
  const [graphics, setGraphics] = useState(() => { try { return localStorage.getItem('anydl.graphics') !== 'off'; } catch { return true; } });
  const accent = getTheme(theme).vars['--accent'];
  const toggle = () => {
    setGraphics(prev => { try { localStorage.setItem('anydl.graphics', prev ? 'off' : 'on'); } catch { /* optional preference */ } return !prev; });
  };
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
      <div className="studio-orbit">
        <div className="studio-orbit-fallback" />
        <TransferScene activity={summary.active} progress={summary.progress} enabled={graphics && !hardwareDisabled && !reduced} accent={accent} />
        <div className="studio-orbit-readout"><Activity size={14} /><strong>{summary.speed.toFixed(2)}</strong><span>MiB/s · transfers</span></div>
        <button className="studio-graphics" onClick={toggle} disabled={hardwareDisabled || !!reduced} aria-pressed={graphics && !hardwareDisabled && !reduced} title="Toggle local 3D graphics"><Monitor size={13} />{graphics && !hardwareDisabled && !reduced ? '3D on' : '3D off'}</button>
      </div>
      <div className="studio-metrics">
        {[{ label: 'Active', value: summary.active, Icon: Activity }, { label: 'Waiting', value: summary.waiting, Icon: Layers }, { label: 'Completed', value: summary.completed, Icon: CheckCircle }, { label: 'Needs attention', value: summary.errors, Icon: AlertCircle }].map(({label,value,Icon},i) =>
          <motion.button key={label} onClick={() => onNavigate('transfer-queue')} className="studio-metric" initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduced ? 0 : i*.055 }}><Icon size={17} /><span>{label}</span><strong>{value}</strong></motion.button>
        )}
      </div>
    </section>
  );
});
