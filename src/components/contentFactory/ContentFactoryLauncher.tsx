import React, { useEffect } from 'react';
import { Clapperboard } from 'lucide-react';
import './factory.css';
import { loadFactorySettings, openContentFactory, refreshFactoryProjects, useFactoryUi } from '../../services/contentFactoryService';
import { launcherView } from '../../lib/contentFactory/steps';
import { t } from '../../lib/contentFactory/i18n';

/** Fork: the one Content Factory entry point in the WorkspaceBar (local workspace only).
 * Slice 1 shows the idle state and the number of saved drafts; the other five
 * live states (planning, running, waiting, error, done) arrive with the jobs. */
export function ContentFactoryLauncher() {
  const ui = useFactoryUi();
  useEffect(() => { void loadFactorySettings(); void refreshFactoryProjects(); }, []);
  const view = launcherView(ui.projects);
  const language = ui.language;
  return <button type="button" data-cf-launcher="" aria-pressed={ui.open} aria-label={t(language, 'launcher.open')}
    title={view.latest ? `${view.latest.title} · ${view.latest.topicPreview}` : t(language, 'launcher.open')}
    onClick={() => openContentFactory()}
    className={`cf-launcher flex items-center gap-2 rounded-lg border px-3 py-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime-300/50 ${ui.open ? 'border-lime-300/50 bg-lime-400/[0.16] text-lime-200' : 'border-lime-300/[0.28] bg-lime-400/[0.07] text-lime-300 hover:bg-lime-400/[0.13]'}`}>
    <Clapperboard size={14} aria-hidden="true" />
    <span>{t(language, 'launcher.label')}</span>
    {view.draftCount > 0 && <span className="text-[10.5px] text-gray-400">· {t(language, 'launcher.drafts', { count: view.draftCount })}</span>}
  </button>;
}
