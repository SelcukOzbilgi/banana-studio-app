import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Clapperboard, Loader2 } from 'lucide-react';
import './factory.css';
import { loadFactorySettings, openContentFactory, refreshFactoryProjects, setFactoryPlanning, useFactoryUi } from '../../services/contentFactoryService';
import { getFactoryPlanRun } from '../../services/contentFactoryPlanService';
import { LAUNCHER_DONE_MS, launcherView } from '../../lib/contentFactory/steps';
import { t } from '../../lib/contentFactory/i18n';

const LAUNCHER_POLL_MS = 3000;

/** Fork: the one Content Factory entry point in the WorkspaceBar (local workspace only).
 * Idle shows the number of saved drafts; a plan run started in the panel stays
 * visible here after the panel closes (purple "writing", then ready/failed, 10 §2.1).
 * Paid jobs show too: running, stopped at the budget cap (needs an approval),
 * failed, and a finished episode; while jobs run the launcher polls the list. */
export function ContentFactoryLauncher() {
  const ui = useFactoryUi();
  useEffect(() => { void loadFactorySettings(); void refreshFactoryProjects(); }, []);
  const planningId = ui.planning?.status === 'running' ? ui.planning.projectId : null;
  // With the panel closed nobody else polls the run, so the launcher does.
  useEffect(() => {
    if (!planningId || ui.open) return;
    const abort = new AbortController();
    let timer = 0;
    const tick = async () => {
      try {
        const run = await getFactoryPlanRun(planningId, abort.signal);
        if (abort.signal.aborted) return;
        if (run?.status === 'running') { timer = window.setTimeout(tick, LAUNCHER_POLL_MS); return; }
        setFactoryPlanning(run ? { projectId: planningId, status: run.status === 'done' ? 'done' : run.status === 'cancelled' ? 'cancelled' : 'failed' } : null);
        if (run?.status === 'done') void refreshFactoryProjects();
      } catch { if (!abort.signal.aborted) timer = window.setTimeout(tick, LAUNCHER_POLL_MS * 2); }
    };
    timer = window.setTimeout(tick, LAUNCHER_POLL_MS);
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [planningId, ui.open]);
  const language = ui.language;
  const planning = ui.open ? null : ui.planning?.status === 'cancelled' ? null : ui.planning?.status ?? null;
  const [now, setNow] = useState(() => Date.now());
  const view = launcherView(ui.projects, planning === 'running', now);
  // "Bölüm bitti" fades back to the idle draft count after a few seconds.
  const doneAt = view.tone === 'done' ? view.latest?.updatedAt ?? null : null;
  useEffect(() => {
    if (doneAt == null) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, doneAt + LAUNCHER_DONE_MS - Date.now()) + 50);
    return () => window.clearTimeout(timer);
  }, [doneAt]);
  useEffect(() => { setNow(Date.now()); }, [ui.projects]);
  // Paid jobs keep moving with the panel closed: refresh the list while any run.
  // Paused or lock-blocked jobs only move after the user acts in the panel, so only running ones are polled.
  const jobsActive = !ui.open && view.tone === 'running';
  useEffect(() => {
    if (!jobsActive) return;
    const timer = window.setInterval(() => { void refreshFactoryProjects(); }, LAUNCHER_POLL_MS * 2);
    return () => window.clearInterval(timer);
  }, [jobsActive]);
  const jobTone = ui.open ? null : view.tone;
  // A click on a job state opens that job's episode, on the step where it waits for the user.
  const tone = planning === 'running' || jobTone === 'running' ? 'border-violet-400/40 bg-violet-500/[0.12] text-violet-200 hover:bg-violet-500/[0.18]'
    : planning === 'failed' || jobTone === 'waiting' || jobTone === 'error' ? 'border-amber-300/40 bg-amber-400/[0.08] text-amber-200 hover:bg-amber-400/[0.14]'
    : ui.open ? 'border-lime-300/50 bg-lime-400/[0.16] text-lime-200' : 'border-lime-300/[0.28] bg-lime-400/[0.07] text-lime-300 hover:bg-lime-400/[0.13]';
  const status = planning === 'running' ? t(language, 'launcher.planning') : planning === 'done' ? t(language, 'launcher.planDone') : planning === 'failed' ? t(language, 'launcher.planFailed')
    : jobTone === 'waiting' ? t(language, 'launcher.waiting', { count: view.count })
    : jobTone === 'error' ? t(language, 'launcher.error', { count: view.count })
    : jobTone === 'running' ? t(language, 'launcher.running', { count: view.count })
    : jobTone === 'done' ? t(language, 'launcher.done') : null;
  const spinning = planning === 'running' || jobTone === 'running';
  const warn = planning === 'failed' || jobTone === 'waiting' || jobTone === 'error';
  const ok = planning === 'done' || jobTone === 'done';
  return <button type="button" data-cf-launcher="" aria-pressed={ui.open} aria-label={status ? `${t(language, 'launcher.open')} · ${status}` : t(language, 'launcher.open')}
    title={view.latest ? `${view.latest.title} · ${view.latest.topicPreview}` : t(language, 'launcher.open')}
    onClick={() => openContentFactory(view.target?.id ?? null, view.targetStep)}
    className={`cf-launcher flex items-center gap-2 rounded-lg border px-3 py-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime-300/50 ${tone}`}>
    {spinning ? <Loader2 size={14} className="cf-spin" aria-hidden="true" /> : <Clapperboard size={14} aria-hidden="true" />}
    <span>{t(language, 'launcher.label')}</span>
    {status
      ? <span role="status" className="flex items-center gap-1 text-[10.5px]">· {ok && <Check size={11} aria-hidden="true" />}{warn && <AlertTriangle size={11} aria-hidden="true" />}{status}</span>
      : view.draftCount > 0 && <span className="text-[10.5px] text-gray-400">· {t(language, 'launcher.drafts', { count: view.draftCount })}</span>}
  </button>;
}
