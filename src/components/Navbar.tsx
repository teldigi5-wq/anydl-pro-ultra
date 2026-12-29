import { motion } from 'framer-motion';
import { Download, Globe, Bot, Terminal, Settings, Search, Activity } from 'lucide-react';

export type AppTab = 'analyzer' | 'browser' | 'agents' | 'bridge' | 'settings';

interface NavbarProps {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  isWindowsConnected: boolean;
  activeDownloads: number;
  onCommand: () => void;
}

const tabs = [
  { id: 'analyzer', label: 'Workspace', icon: Download },
  { id: 'browser', label: 'Browser', icon: Globe },
  { id: 'agents', label: 'AI agents', icon: Bot },
  { id: 'bridge', label: 'Engine', icon: Terminal },
  { id: 'settings', label: 'Settings', icon: Settings },
] as const;

export function Navbar({ activeTab, setActiveTab, isWindowsConnected, activeDownloads, onCommand }: NavbarProps) {
  return <header className="studio-navbar">
    <div className="studio-navbar-inner">
      <button className="studio-brand" onClick={() => setActiveTab('analyzer')} aria-label="AnyDL workspace">
        <span className="studio-brand-mark"><Download size={20} strokeWidth={2.5} /></span>
        <span><strong>AnyDL<span> Pro</span></strong><small>ULTRA / STUDIO</small></span>
      </button>
      <nav className="studio-navlinks" aria-label="Main navigation">
        {tabs.map(({id,label,icon:Icon}) => <button key={id} onClick={() => setActiveTab(id)} aria-current={activeTab === id ? 'page' : undefined}>
          {activeTab === id && <motion.span className="studio-nav-active" layoutId="studio-nav-active" transition={{type:'spring',stiffness:380,damping:30}} />}
          <span><Icon size={16}/>{label}</span>
        </button>)}
      </nav>
      <div className="studio-nav-tools">
        {activeDownloads > 0 && <span className="studio-nav-count" title="Active downloads"><Activity size={14}/>{activeDownloads}</span>}
        <span className="studio-nav-status"><span className={isWindowsConnected ? 'studio-dot live' : 'studio-dot'}/>{isWindowsConnected ? 'Desktop' : 'Preview'}</span>
        <button className="studio-search-button" onClick={onCommand} aria-label="Open command palette" title="Ctrl+K"><Search size={18}/><kbd>Ctrl K</kbd></button>
      </div>
    </div>
  </header>;
}
