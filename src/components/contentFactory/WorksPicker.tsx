import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import type { ProjectSummary } from '../../lib/contentFactory/project';
import { formatSavedAt, t } from '../../lib/contentFactory/i18n';

interface WorksPickerProps {
  language: FactoryLanguage;
  projects: ProjectSummary[] | null;
  currentId: string | null;
  currentSeriesId: string | null;
  onOpen: (id: string) => void;
  onNew: (seriesId: string | null) => void;
  onDelete: (id: string) => Promise<boolean>;
}

/** Fork: "Çalışmalar ▾" — saved drafts grouped by series, a new episode, delete with an inline confirm. */
export function WorksPicker({ language, projects, currentId, currentSeriesId, onOpen, onNew, onDelete }: WorksPickerProps) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) { setConfirming(null); return; }
    const outside = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', outside);
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const groups = new Map<string, ProjectSummary[]>();
  for (const project of projects ?? []) groups.set(project.seriesId, [...(groups.get(project.seriesId) ?? []), project]);

  return <div ref={root} className="relative" onKeyDown={open ? onKeyDown : undefined}>
    <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(value => !value)}
      className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] text-gray-300 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50">
      {t(language, 'panel.works')}{projects?.length ? <span className="tabular-nums text-gray-500">{projects.length}</span> : null}<ChevronDown size={12} />
    </button>
    {open && <div id={menuId} role="menu" aria-label={t(language, 'panel.works')} className="cf-drop absolute left-0 top-full z-10 mt-1.5 w-[320px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-white/10 bg-[#1c2128] shadow-[0_18px_50px_rgba(0,0,0,0.5)]">
      <div className="border-b border-white/[0.07] p-1">
        <button type="button" role="menuitem" onClick={() => { onNew(null); close(); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] text-lime-300 hover:bg-white/[0.05] focus:bg-white/[0.05] focus:outline-none"><Plus size={13} />{t(language, 'panel.newEpisode')}</button>
        {currentSeriesId && <button type="button" role="menuitem" onClick={() => { onNew(currentSeriesId); close(); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] text-violet-300 hover:bg-white/[0.05] focus:bg-white/[0.05] focus:outline-none">
          <Plus size={13} />{t(language, 'panel.newEpisode')} · {(projects ?? []).find(project => project.seriesId === currentSeriesId)?.seriesTitle}</button>}
      </div>
      <div className="cf-scroll max-h-[50vh] overflow-y-auto p-1">
        {!projects?.length && <p className="px-2.5 py-3 text-[11.5px] text-gray-500">{t(language, 'panel.worksEmpty')}</p>}
        {[...groups.values()].map(episodes => <div key={episodes[0].seriesId} className="py-1">
          <div className="px-2.5 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-gray-600">{episodes[0].seriesTitle}</div>
          {episodes.map(project => <div key={project.id} className={`group flex items-center gap-1 rounded-lg ${project.id === currentId ? 'bg-violet-500/10' : ''}`}>
            <button type="button" role="menuitem" onClick={() => { onOpen(project.id); close(); }} className="min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/[0.05] focus:bg-white/[0.05] focus:outline-none">
              <span className="flex items-center justify-between gap-2"><span className="truncate text-[12px] text-gray-100">{project.title}</span><span className="shrink-0 text-[10px] tabular-nums text-gray-600">{formatSavedAt(language, project.updatedAt)}</span></span>
              <span className="block truncate text-[10.5px] text-gray-500">{project.topicPreview}</span>
            </button>
            {confirming === project.id
              ? <button type="button" role="menuitem" onClick={async () => { if (await onDelete(project.id)) setConfirming(null); }} className="mr-1 shrink-0 rounded-md bg-red-500/15 px-2 py-1 text-[10.5px] font-semibold text-red-300 hover:bg-red-500/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400/50">{t(language, 'panel.delete')}?</button>
              : <button type="button" role="menuitem" aria-label={`${t(language, 'panel.delete')}: ${project.title}`} title={t(language, 'panel.deleteConfirm', { title: project.title })} onClick={() => setConfirming(project.id)}
                className="mr-1 shrink-0 rounded-md p-1.5 text-gray-600 opacity-0 hover:bg-white/[0.06] hover:text-red-300 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 group-hover:opacity-100"><Trash2 size={12} /></button>}
          </div>)}
        </div>)}
      </div>
    </div>}
  </div>;
}
