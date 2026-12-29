import { useEffect, useRef, useState } from 'react';
import { Search, ArrowRight } from 'lucide-react';

export type StudioCommand = { label: string; description: string; run: () => void };

export function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: StudioCommand[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const list = commands.filter(command => (command.label + ' ' + command.description).toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) { setQuery(''); setIndex(0); node.showModal(); input.current?.focus(); }
    if (!open && node.open) node.close();
  }, [open]);
  const select = (command: StudioCommand) => { onClose(); command.run(); };
  return <dialog ref={dialog} className="studio-command" onCancel={onClose} onClick={e => { if (e.target === dialog.current) onClose(); }} aria-label="Command palette">
    <div className="studio-command-body">
      <div className="studio-command-search"><Search size={20} /><input ref={input} aria-label="Search commands" placeholder="Search workspaces and tools…" value={query} onChange={e => { setQuery(e.target.value); setIndex(0); }} onKeyDown={e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setIndex(i => Math.min(Math.max(0,list.length-1), i+1)); }
        if (e.key === 'ArrowUp') { e.preventDefault(); setIndex(i => Math.max(0,i-1)); }
        if (e.key === 'Enter' && list[index]) { e.preventDefault(); select(list[index]); }
      }} /><button onClick={onClose} className="studio-secondary">Esc</button></div>
      <div className="studio-command-list">{list.length ? list.map((command,i) => <button key={command.label} className={i === index ? 'selected' : ''} onMouseEnter={() => setIndex(i)} onClick={() => select(command)}><span><strong>{command.label}</strong><small>{command.description}</small></span><ArrowRight size={16}/></button>) : <p>No matching commands.</p>}</div>
      <div className="studio-command-footer">↑ ↓ Navigate <span>Enter Select</span></div>
    </div>
  </dialog>;
}
