import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, ChevronDown, ChevronUp, Loader2, Save, X } from 'lucide-react';
import './factory.css';
import {
  closeContentFactory, getFactoryUiState, loadFactorySettings, refreshFactoryProjects, setFactoryLanguage, useFactoryUi, type FactoryErrorCode,
} from '../../services/contentFactoryService';
import { draftFormatCard } from '../../lib/contentFactory/styles';
import { STYLE_DRAFT_MODES, effectiveOutputLang, episodeLabel, type FactoryStepId } from '../../lib/contentFactory/project';
import { previewScenes } from '../../lib/contentFactory/preview';
import { readStripCollapsed, writeStripCollapsed } from '../../lib/contentFactory/sceneStrip';
import { FACTORY_LANGUAGES, formatUsd, t, type MessageKey } from '../../lib/contentFactory/i18n';
import { budgetOverage, getBudgetCapUsd } from '../../lib/contentFactory/budget';
import { FOREIGN_TARGET_SELECTOR, TEXT_TARGET_SELECTOR, factoryKeyAction, type KeyZone } from '../../lib/contentFactory/shortcutScope';
import { useFactoryDraft } from './useFactoryDraft';
import { StepRail } from './StepRail';
import { SetupStep } from './SetupStep';
import { EpisodeInspector } from './EpisodeInspector';
import { PersistentPreview, SceneStrip, usePreviewClock } from './PersistentPreview';
import { PlanPreview } from './PlanPreview';
import { WorksPicker } from './WorksPicker';
import { BlockerHint, Segmented } from './ui';
import { PlanStep } from './PlanStep';
import { useFactoryProvider, usePlanEditor, usePlanRun, useTopicEnhance, useUnitPrices } from './usePlanFlow';
import { estimatePlanCost, planPreviewScenes } from '../../lib/contentFactory/planReview';
import { nextStep, reachedStep } from '../../lib/contentFactory/steps';
import { audioKey, clipsKey, isBusy, itemById, paidClipUsd, phaseProgress, railNumbers, stillsKey } from '../../lib/contentFactory/production';
import { mixKey, soundProgress } from '../../lib/contentFactory/mix';
import { FramesStep } from './FramesStep';
import { VideoStep } from './VideoStep';
import { AudioStep } from './AudioStep';
import { useMix } from './useMix';
import { CartDialog } from './CartDialog';
import { useCart, useProduction } from './useProduction';
import { MontageStep } from './MontageStep';
import { DoneStep } from './DoneStep';
import { MontagePreview } from './MontagePreview';
import { useMontage } from './useMontage';

const BAR_FALLBACK_PX = 53;
/** Bottom edge of the WorkspaceBar, so the overlay covers the gallery but not the bar (the launcher stays visible). */
function useBarBottom(): number {
  const [top, setTop] = useState(BAR_FALLBACK_PX);
  useLayoutEffect(() => {
    const bar = document.querySelector('[data-cf-launcher]')?.closest('header');
    if (!bar) return;
    const measure = () => setTop(Math.max(0, Math.round(bar.getBoundingClientRect().bottom - (bar.offsetParent?.getBoundingClientRect().top ?? 0))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  return top;
}

const zoneOf = (target: EventTarget | null, panel: HTMLElement | null): KeyZone => {
  const element = target instanceof Element ? target : null;
  if (!element || element === document.body || element === document.documentElement) return 'background';
  if (panel?.contains(element)) return element.closest(TEXT_TARGET_SELECTOR) ? 'panel-text' : 'panel';
  if (element.closest(FOREIGN_TARGET_SELECTOR)) return 'foreign';
  // Anything else (the WorkspaceBar, the gallery/composer under the overlay) is contained.
  return 'background';
};

/** Fork: the full-area Content Factory overlay (10-ui-tasarim-v2): steps on the
 * left, the step's screen in the middle, the persistent preview and the
 * inspector on the right, the scene strip at the bottom. */
export default function ContentFactoryPanel() {
  const ui = useFactoryUi();
  const language = ui.language;
  const draft = useFactoryDraft();
  const [viewing, setViewing] = useState<FactoryStepId>('setup');
  const panelRef = useRef<HTMLDivElement>(null);
  const topicRef = useRef<HTMLTextAreaElement>(null);
  const top = useBarBottom();

  // A customised, suggested or extracted style replaces the preset card in the preview and inspector.
  const format = draftFormatCard(draft.fields, language);
  const projectId = draft.project?.id ?? null;
  const planState = draft.project?.planState ?? null;
  const planRun = usePlanRun(projectId, language, run => { if (run.status === 'done') void draft.refreshProject(); });
  const editor = usePlanEditor(projectId, planState, draft.setPlanState, planRun.run?.status === 'running');
  const outputLang = effectiveOutputLang(draft.fields, language);
  const enhance = useTopicEnhance({ language, outputLang, topic: draft.fields.topic, formatId: draft.fields.formatId, projectId, onChange: draft.edit });
  const prices = useUnitPrices();
  const provider = useFactoryProvider();
  const planCost = editor.plan ? estimatePlanCost(editor.plan, prices, draft.fields.budgetCapUsd) : null;
  const capUsd = getBudgetCapUsd(draft.fields);
  const overByUsd = planCost ? budgetOverage(planCost.totalUsd, capUsd) : null;
  // Production (step 3 on): real spent/approved numbers from the generation core; the cart and its approval dialog.
  const production = useProduction(projectId, language, planState?.plan ? planState.planRevision : null);
  const cart = useCart(projectId, language, view => { production.setView(view); void draft.refreshProject(); });
  const railCost = { estimate: planCost, planPaid: provider === 'gemini', capUsd, overByUsd, production: railNumbers(production.view) };
  const stillProgress = phaseProgress(production.view, 'stills');
  // Sound and clip trims (free): reloaded with the plan; any change recomposes the animatic.
  const mix = useMix(projectId, language, planState?.plan ? planState.planRevision : null, audioKey(production.view));
  const clipProgress = phaseProgress(production.view, 'video');
  const sound = soundProgress(mix.view);
  // Montaj/Bitti (steps 6–7): the montage is read while one of them is open.
  const montageOpen = viewing === 'montage' || viewing === 'done';
  const montage = useMontage(projectId, language, montageOpen);
  const renderCount = montage.view?.renders.length ?? 0;
  // The rail follows the work itself (every still → Video, every clip or no clip → Ses), not only the saved step.
  const planScenes = editor.plan?.scenes ?? [];
  const progressStep = draft.project ? reachedStep({
    step: draft.project.step, hasPlan: planScenes.length > 0,
    stills: { done: stillProgress.done, total: planScenes.length },
    clips: { done: clipProgress.done, total: planScenes.filter(scene => scene.kind === 'video').length },
  }) : null;
  const railSubtitle = stillProgress.total || renderCount ? {
    ...(stillProgress.total ? { frames: t(language, 'frames.railSub', { done: stillProgress.done, scenes: stillProgress.total }) } : {}),
    ...(clipProgress.total ? { video: t(language, 'video.railSub', { done: clipProgress.done, total: clipProgress.total }) }
      : editor.plan && !editor.plan.scenes.some(scene => scene.kind === 'video') ? { video: t(language, 'video.skipped') } : {}),
    ...(sound.total ? { audio: t(language, 'audio.railSub', { ready: sound.ready, total: sound.total }) } : {}),
    ...(renderCount ? { montage: t(language, 'montage.railSub', { n: renderCount }) } : {}),
  } : undefined;
  const previewMediaKey = `${stillsKey(production.view)}#${clipsKey(production.view)}#${mixKey(mix.view)}#${audioKey(production.view)}`;
  const running = planRun.run?.status === 'running';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  // A format card fixes the length; free mode previews the chosen one.
  const previewDuration = editor.plan ? editor.plan.durationSec : format ? format.totalSeconds : draft.fields.durationSec;
  const scenes = editor.plan ? planPreviewScenes(editor.plan) : previewScenes(format, previewDuration);
  // The scene strip can fold to a thin bar; the choice is remembered across sessions.
  const [stripCollapsed, setStripCollapsed] = useState(readStripCollapsed);
  const toggleStrip = useCallback(() => setStripCollapsed(current => { writeStripCollapsed(!current); return !current; }), []);
  const clock = usePreviewClock(previewDuration);

  // "Planı oluştur": needs a topic (and, outside free mode, a format); an unsaved draft is saved first.
  // Every disabled state has a visible reason; a reason with a fix links to it.
  const freeMode = draft.fields.styleMode === 'free';
  const blockerKey: MessageKey | null = draft.loading ? 'plan.blocked.loading'
    : running ? 'plan.blocked.running'
    : !draft.fields.topic.trim() ? 'plan.needsTopic'
    : !format && !freeMode ? 'plan.needsFormat'
    // Konudan öner / Reel'den çıkar with nothing picked would silently plan with the preset card.
    : STYLE_DRAFT_MODES.includes(draft.fields.styleMode) && !draft.fields.style ? 'plan.needsStyle' : null;
  const createBlocker = blockerKey ? t(language, blockerKey) : null;
  // The plan step's blocker hint is a link back to setup; a missing topic also focuses the topic field.
  const [focusTopic, setFocusTopic] = useState(0);
  const fixTopic = useCallback(() => { setViewing('setup'); setFocusTopic(n => n + 1); }, []);
  const fixBlocker = blockerKey === 'plan.needsTopic' ? fixTopic
    : blockerKey === 'plan.needsFormat' || blockerKey === 'plan.needsStyle' ? () => setViewing('setup')
    : blockerKey === 'plan.blocked.running' ? () => setViewing('plan') : null;
  useEffect(() => {
    if (focusTopic && viewing === 'setup') topicRef.current?.focus();
  }, [focusTopic, viewing]);
  const canCreate = !createBlocker;
  const [planEditError, setPlanEditError] = useState<string | null>(null);
  const createPlan = useCallback(async () => {
    if (createBlocker) return;
    // Rewriting the plan replaces it and its edits, and cancels approved jobs not sent yet: always ask first, from any step.
    if (planState) {
      const approvedJobs = (production.view?.items ?? []).filter(isBusy).length;
      if (!window.confirm(approvedJobs ? `${t(language, 'plan.regenerateBusy', { count: approvedJobs })}\n\n${t(language, 'plan.regenerateConfirm')}` : t(language, 'plan.regenerateConfirm'))) return;
    }
    if ((!draft.project || draft.dirty) && !await draft.save()) return;
    const project = draft.getProject();
    if (!project) return;
    // A plan edit still waiting for its autosave is saved first, so the run starts from (and saves over) the current revision.
    setPlanEditError(null);
    if (!await editor.flush()) { setViewing('plan'); setPlanEditError(t(language, 'plan.saveFirst')); return; }
    setViewing('plan');
    await planRun.start(project.id, 'plan');
  }, [createBlocker, draft, planRun, planState, production.view, language, editor]);
  /** "Ne değişsin?": the saved plan is revised by the note and stored as a new plan (later steps see it changed, as after a rewrite). */
  const revisePlan = useCallback(async (instruction: string): Promise<boolean> => {
    if (!projectId || running || !planState || !instruction.trim()) return false;
    const approvedJobs = (production.view?.items ?? []).filter(isBusy).length;
    if (!window.confirm(approvedJobs ? `${t(language, 'plan.regenerateBusy', { count: approvedJobs })}\n\n${t(language, 'plan.revise.confirm')}` : t(language, 'plan.revise.confirm'))) return false;
    setPlanEditError(null);
    if (!await editor.flush()) { setPlanEditError(t(language, 'plan.saveFirst')); return false; }
    // A just-changed output language must be stored before the run reads it.
    if (draft.dirty && !await draft.save()) return false;
    return planRun.start(projectId, 'revise', instruction.trim());
  }, [projectId, running, planState, production.view, language, editor, planRun, draft]);
  const runCritic = useCallback(() => {
    if (!projectId || running) return;
    void (async () => {
      setPlanEditError(null);
      if (!await editor.flush()) { setPlanEditError(t(language, 'plan.saveFirst')); return; }
      if (draft.dirty && !await draft.save()) return;
      await planRun.start(projectId, 'critique');
    })();
  }, [projectId, running, planRun, editor, language, draft]);
  // Kareler and Video edit the plan too (looks, prompts, still/clip): they show whether that edit is saved.
  const planEditNote = editor.locked ? t(language, 'plan.editState.locked')
    : editor.saveState === 'saving' ? t(language, 'plan.editState.saving')
    : editor.saveState === 'error' ? t(language, 'plan.editState.error')
    : editor.saveState === 'conflict' ? t(language, 'plan.editState.conflict') : null;
  const enhanceRef = useRef(enhance.run); enhanceRef.current = enhance.run;

  const close = useCallback(() => {
    if (draft.project && draft.dirty) void draft.save();
    closeContentFactory();
  }, [draft]);
  const closeRef = useRef(close); closeRef.current = close;
  const saveRef = useRef(draft.save); saveRef.current = draft.save;

  // Open the focused project (resume), read settings and the works list once.
  useEffect(() => {
    void loadFactorySettings();
    void refreshFactoryProjects();
    // Reopening lands on the episode's real step (or the launcher's job step), not always on Kurulum.
    const focusId = ui.focusProjectId, focusStep = ui.focusStep;
    if (focusId) void draft.open(focusId).then(ok => {
      if (!ok) return;
      const summary = getFactoryUiState().projects?.find(project => project.id === focusId);
      setViewing(focusStep ?? summary?.step ?? draft.getProject()?.step ?? 'setup');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Focus moves into the panel and comes back to the launcher on close.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    (ui.focusProjectId ? panelRef.current : topicRef.current ?? panelRef.current)?.focus({ preventScroll: true });
    return () => {
      const launcher = document.querySelector<HTMLElement>('[data-cf-launcher]');
      (launcher ?? before)?.focus?.({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keys that start on the page background never reach the gallery/composer
  // listeners (⌘Z there would undo an unseen gallery deletion). Keys inside
  // the panel are contained by the root onKeyDown below.
  useEffect(() => {
    const capture = (event: KeyboardEvent) => {
      if (zoneOf(event.target, panelRef.current) !== 'background') return;
      const action = factoryKeyAction(event, 'background');
      if (action === 'pass') return;
      event.stopPropagation();
      if (action === 'close') { event.preventDefault(); closeRef.current(); }
      if (action === 'save') { event.preventDefault(); void saveRef.current(); }
    };
    // Tab into the covered gallery is pulled back into the panel.
    const focusin = (event: FocusEvent) => {
      const panel = panelRef.current, target = event.target;
      if (!panel || !(target instanceof HTMLElement) || panel.contains(target)) return;
      if (target.closest(FOREIGN_TARGET_SELECTOR) || target.closest('header') || target.closest('[class*="z-[200]"]')) return;
      const box = target.getBoundingClientRect(), cover = panel.getBoundingClientRect();
      if (box.bottom > cover.top) panel.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', capture, true);
    document.addEventListener('focusin', focusin);
    return () => { window.removeEventListener('keydown', capture, true); document.removeEventListener('focusin', focusin); };
  }, []);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const zone = zoneOf(event.target, panelRef.current);
    const action = factoryKeyAction(event, zone);
    // Menus rendered by panel children (e.g. the model badge portal) already
    // handled their keys in React; the native event still must not reach the
    // gallery/composer listeners on document and window.
    if (action === 'pass') { event.stopPropagation(); return; }
    // React's root listener sits below document/window: stopping here keeps the
    // composer's ⌘⇧E/⌘Z and the gallery's ⌘K and arrows from firing underneath.
    event.stopPropagation();
    if (action === 'close') { event.preventDefault(); close(); }
    if (action === 'save') { event.preventDefault(); void draft.save(); }
    if (action === 'enhance') { event.preventDefault(); setViewing('setup'); void enhanceRef.current(); }
  };

  const title = draft.project ? episodeLabel(draft.project) : t(language, 'panel.newEpisode');
  const headerAction: 'plan' | 'next' | null = !planState || viewing === 'setup' || viewing === 'plan' ? 'plan' : viewing === 'done' ? null : 'next';
  const latest = !draft.project && !draft.fields.topic && ui.projects?.length ? ui.projects[0] : null;
  const saveLabel = draft.saveState === 'saving' ? t(language, 'save.saving')
    : draft.saveState === 'error' ? t(language, 'save.error')
    : draft.project && !draft.dirty ? t(language, 'save.saved') : t(language, 'save.unsaved');

  return <div ref={panelRef} tabIndex={-1} role="region" aria-label="Content Factory" onKeyDown={onKeyDown}
    style={{ top, '--cf-top': `${top}px` } as React.CSSProperties} className="cf-overlay cf-scale-root absolute inset-x-0 bottom-0 z-[130] overflow-hidden bg-[#0d1117] text-gray-200 outline-none">
    <div className="cf-scale flex flex-col text-[12px]">

    <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-white/[0.07] px-4 py-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <button type="button" onClick={close} className="flex h-9 items-center gap-1.5 rounded-lg px-2 text-[12.5px] text-gray-400 hover:bg-white/5 hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50">
          <ArrowLeft size={16} />{t(language, 'panel.back')}
        </button>
        <span className="h-4 w-px bg-white/10" aria-hidden="true" />
        <h2 className="truncate text-[16px] font-bold tracking-tight text-white">{title}</h2>
        <WorksPicker language={language} projects={ui.projects} currentId={draft.project?.id ?? null} currentSeriesId={draft.project?.seriesId ?? null}
          onOpen={id => { void draft.open(id); setViewing(ui.projects?.find(project => project.id === id)?.step ?? 'setup'); }} onNew={seriesId => { void draft.startNew(seriesId); setViewing('setup'); }} onDelete={draft.remove} />
      </div>
      <div className="flex items-center gap-2">
        <span role="status" aria-live="polite" key={saveLabel} className={`cf-saved flex items-center gap-1 text-[11.5px] ${draft.saveState === 'error' ? 'text-red-300' : draft.project && !draft.dirty ? 'text-emerald-300' : 'text-gray-500'}`}>
          {draft.saveState === 'saving' ? <Loader2 size={12} className="cf-spin" /> : draft.project && !draft.dirty && draft.saveState !== 'error' ? <Check size={12} /> : null}{saveLabel}
        </span>
        {!draft.project && <button type="button" onClick={() => void draft.save()} title={t(language, 'save.hint')}
          className="flex h-9 items-center gap-1.5 rounded-xl border border-violet-400/25 bg-violet-500/10 px-3 text-[12.5px] text-violet-200 hover:bg-violet-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50">
          <Save size={15} />{t(language, 'save.action')}<kbd className="font-mono text-[10.5px] text-violet-300/70">{t(language, 'save.hint')}</kbd>
        </button>}
        {createBlocker && !running && <BlockerHint text={createBlocker} onFix={fixBlocker} className="max-w-[220px] truncate" />}
        {/* The primary action is the next sensible one (10 §2.5): write the plan, rewrite it on Kurulum/Plan, otherwise go to the next step. */}
        {headerAction === 'plan' ? <button type="button" onClick={() => void createPlan()} disabled={!canCreate} title={createBlocker ?? (overByUsd ? t(language, 'budget.overBy', { amount: formatUsd(language, overByUsd) }) : undefined)}
          className={`flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[12.5px] font-bold text-gray-900 ${overByUsd ? 'bg-amber-300 hover:bg-amber-200' : 'bg-lime-300 hover:bg-lime-200'} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime-200/60 disabled:cursor-not-allowed disabled:border disabled:border-white/[0.05] disabled:bg-gray-800/80 disabled:text-gray-500`}>
          {running ? <><Loader2 size={15} className="cf-spin" />{t(language, 'plan.running')}</> : <>{t(language, planState ? 'plan.regenerate' : 'setup.createPlan')}{overByUsd ? <span className="font-semibold">· {t(language, 'budget.overBy', { amount: formatUsd(language, overByUsd) })}</span> : null}<ArrowRight size={15} /></>}
        </button>
          : headerAction === 'next' ? <button type="button" onClick={() => setViewing(nextStep(viewing, 1))}
            className="flex h-9 items-center gap-1.5 rounded-xl bg-lime-300 px-3.5 text-[12.5px] font-bold text-gray-900 hover:bg-lime-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime-200/60">
            {t(language, 'step.next', { step: t(language, `step.${nextStep(viewing, 1)}` as const) })}<ArrowRight size={15} />
          </button> : null}
        <Segmented label={t(language, 'panel.language')} value={language} onChange={value => void setFactoryLanguage(value)}
          options={FACTORY_LANGUAGES.map(value => ({ value, label: value.toUpperCase() }))} />
        <button type="button" onClick={close} aria-label={t(language, 'panel.close')} className="grid h-9 w-9 place-items-center rounded-lg text-gray-400 hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"><X size={18} /></button>
      </div>
    </header>

    {draft.error && <div role="alert" className="flex items-center gap-2 border-b border-amber-400/20 bg-amber-500/[0.08] px-4 py-2 text-[11.5px] text-amber-200">
      <AlertTriangle size={14} className="shrink-0" />{t(language, `error.${draft.error as FactoryErrorCode}` as const)}
      {draft.error === 'CF_CONFLICT' && <button type="button" onClick={() => void draft.reload()} className="ml-auto rounded-md border border-amber-300/30 px-2 py-0.5 text-[11.5px] hover:bg-amber-500/10">{t(language, 'error.reload')}</button>}
    </div>}
    {latest && <div className="flex items-center gap-3 border-b border-white/[0.07] bg-gradient-to-r from-violet-500/[0.08] to-transparent px-4 py-2 text-[11.5px]">
      <span className="font-semibold text-violet-200">{t(language, 'panel.resume')}</span>
      <span className="truncate text-gray-400">{t(language, 'panel.resumeBody', { title: latest.title, step: t(language, `step.${latest.step}` as const) })}</span>
      <button type="button" onClick={() => { void draft.open(latest.id); setViewing(latest.step); }} className="ml-auto shrink-0 rounded-lg border border-violet-400/25 bg-violet-500/10 px-2.5 py-1 text-[11px] text-violet-200 hover:bg-violet-500/20">{t(language, 'panel.resumeAction')}</button>
    </div>}

    <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)]">
      <div className="cf-scroll hidden min-h-0 overflow-y-auto border-r border-white/[0.07] p-3 md:block">
        <StepRail language={language} projectStep={progressStep} viewing={viewing} onSelect={setViewing} cost={railCost} subtitle={railSubtitle} />
      </div>
      <div className="cf-scroll min-h-0 overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1fr)_var(--cf-aside)] lg:overflow-hidden">
        <main className="cf-scroll min-w-0 p-4 lg:overflow-y-auto lg:p-5" aria-busy={draft.loading || undefined}>
          <div className="mb-3 md:hidden"><StepRail language={language} projectStep={progressStep} viewing={viewing} onSelect={setViewing} cost={railCost} subtitle={railSubtitle} /></div>
          <div key={viewing} className="cf-step-in mx-auto max-w-[1040px]">
            {!draft.loading && (viewing === 'frames' || viewing === 'video') && planEditNote && <p role="status" className={`mb-3 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${editor.saveState === 'saving' ? 'border-white/10 text-gray-400' : 'border-amber-400/25 bg-amber-500/[0.06] text-amber-200'}`}>
              {editor.saveState === 'saving' ? <Loader2 size={12} className="cf-spin" /> : <AlertTriangle size={12} />}{planEditNote}
              {editor.saveState === 'conflict' && <button type="button" onClick={() => setViewing('plan')} className="ml-auto underline">{t(language, 'step.plan')}</button>}</p>}
            {!draft.loading && viewing === 'plan' && planEditError && <p role="alert" className="mb-3 text-[11px] text-amber-300">{planEditError}</p>}
            {draft.loading ? <p className="flex items-center gap-2 py-10 text-gray-500"><Loader2 size={14} className="cf-spin" />{t(language, 'panel.loading')}</p>
              : viewing === 'setup'
                ? <>
                  <SetupStep language={language} fields={draft.fields} onChange={draft.edit} showIssues={draft.showIssues} topicRef={topicRef} enhance={enhance} onFixTopic={fixTopic} projectId={projectId} planLang={planState?.plan ? (planState.plan.language === 'en' ? 'en' : 'tr') : null} />
                  <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
                    <span className={`text-[11px] ${provider === 'gemini' ? 'text-amber-300/80' : 'text-gray-500'}`}>{t(language, provider === 'gemini' ? 'setup.footerPaid' : 'setup.footer')}</span>
                    <div className="flex items-center gap-2">
                      {!draft.project && <button type="button" onClick={() => void draft.save()} className="flex h-10 items-center gap-1.5 rounded-xl border border-violet-400/25 bg-violet-500/10 px-3.5 text-[12.5px] text-violet-200 hover:bg-violet-500/20"><Save size={15} />{t(language, 'save.action')}</button>}
                      {planState && <button type="button" onClick={() => setViewing('plan')} className="flex h-10 items-center gap-1.5 rounded-xl border border-white/10 px-3.5 text-[12.5px] text-gray-300 hover:bg-white/[0.05]">{t(language, 'step.plan')}<ArrowRight size={14} /></button>}
                      {!planState && <button type="button" onClick={() => void createPlan()} disabled={!canCreate} title={createBlocker ?? undefined}
                        className="flex h-10 items-center gap-1.5 rounded-xl bg-lime-300 px-4 text-[12.5px] font-bold text-gray-900 hover:bg-lime-200 disabled:cursor-not-allowed disabled:bg-gray-800/80 disabled:text-gray-500">{running ? t(language, 'plan.running') : t(language, 'setup.createPlan')}<ArrowRight size={14} /></button>}
                    </div>
                  </div>
                  {!planState && createBlocker && <p className="mt-2 text-right"><BlockerHint text={createBlocker} onFix={fixBlocker} /></p>}
                </>
                : viewing === 'plan'
                  ? <PlanStep language={language} state={planState} plan={editor.plan} onEdit={editor.edit} saveState={editor.saveState}
                    onReloadPlan={() => void draft.refreshProject().then(latest => { if (latest?.planState) editor.adopt(latest.planState); })}
                    run={planRun.run} now={now} cancelling={planRun.cancelling} startError={planRun.startError} onCancel={() => void planRun.cancel()} onDismissRun={planRun.dismiss}
                    onCreatePlan={() => void createPlan()} onRunCritic={runCritic} onRevisePlan={revisePlan} canCreate={canCreate} createBlocker={createBlocker} onFixBlocker={fixBlocker ?? undefined}
                    critic={draft.fields.planner.critic} onCritic={critic => draft.edit({ planner: { ...draft.fields.planner, critic } })}
                    budgetCapUsd={draft.fields.budgetCapUsd} prices={prices} provider={provider} outputLang={outputLang} onOutputLang={value => draft.edit({ outputLang: value })}
                    clipPaidUsd={sceneId => paidClipUsd(itemById(production.view, `video:${sceneId}`))} />
                  : viewing === 'frames'
                    ? <FramesStep language={language} projectId={projectId} plan={editor.plan} production={production} cart={cart} onEditPlan={editor.edit} onGoPlan={() => setViewing('plan')} />
                    : viewing === 'video'
                      ? <VideoStep language={language} projectId={projectId} plan={editor.plan} motions={planState?.format?.motionIfStill ?? []} production={production} cart={cart} mix={mix}
                        onEditPlan={editor.edit} onGoPlan={() => setViewing('plan')} onGoFrames={() => setViewing('frames')} />
                      : viewing === 'audio'
                        ? <AudioStep language={language} projectId={projectId} plan={editor.plan} mix={mix} production={production} cart={cart} onGoPlan={() => setViewing('plan')} />
                    : viewing === 'montage'
                      ? <MontageStep language={language} montage={montage} onGoPlan={() => setViewing('plan')} onGoFrames={() => setViewing('frames')} onGoAudio={() => setViewing('audio')} onGoDone={() => setViewing('done')} />
                      : viewing === 'done'
                        ? <DoneStep language={language} projectId={projectId} montage={montage} suggestions={editor.plan?.nextEpisodeSuggestions ?? []}
                          onGoMontage={() => setViewing('montage')} onGoPlan={() => setViewing('plan')}
                          onOpenProject={project => { void draft.open(project.id); void refreshFactoryProjects(); setViewing(project.step === 'montage' ? 'montage' : project.planState ? 'plan' : 'setup'); }} />
                        : null}
            {/* Plan → Kareler → Video → Ses → Montaj: one way forward under each production step (the rail stays free to jump). */}
            {!draft.loading && editor.plan && (['plan', 'frames', 'video', 'audio'] as FactoryStepId[]).includes(viewing) && <div className="mt-6 flex justify-end border-t border-white/[0.07] pt-4">
              <button type="button" onClick={() => setViewing(nextStep(viewing, 1))}
                className="flex h-9 items-center gap-1.5 rounded-xl border border-white/10 px-3.5 text-[12.5px] text-gray-200 hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50">
                {t(language, 'step.next', { step: t(language, `step.${nextStep(viewing, 1)}` as const) })}<ArrowRight size={14} />
              </button>
            </div>}
          </div>
        </main>
        <aside className="cf-scroll flex min-w-0 flex-col gap-4 border-t border-white/[0.07] p-4 lg:overflow-y-auto lg:border-l lg:border-t-0">
          {montageOpen && montage.view
            ? <MontagePreview language={language} projectId={projectId} revision={montage.view.revision} mediaKey={previewMediaKey} clock={clock}
              fallback={<PersistentPreview language={language} scenes={scenes} durationSec={previewDuration} clock={clock} cover={format?.cover} />} />
            : <PlanPreview language={language} projectId={projectId} planRevision={planState?.plan ? planState.planRevision : null} mediaKey={previewMediaKey} clock={clock}
              fallback={<PersistentPreview language={language} scenes={scenes} durationSec={previewDuration} clock={clock} cover={format?.cover} />} />}
          <EpisodeInspector language={language} fields={draft.fields} project={draft.project} cost={railCost} />
        </aside>
      </div>
    </div>

    <footer className={`flex shrink-0 items-center gap-3 border-t border-white/[0.07] bg-[#0b0f15] px-4 ${stripCollapsed ? 'h-8' : 'h-[76px] py-2'}`}>
      <div className={`flex shrink-0 items-center gap-1 ${stripCollapsed ? 'min-w-0 flex-1' : 'md:w-[172px]'}`}>
        <button type="button" onClick={toggleStrip} aria-expanded={!stripCollapsed} aria-controls="cf-scene-strip" title={t(language, stripCollapsed ? 'preview.stripExpand' : 'preview.stripCollapse')}
          aria-label={t(language, stripCollapsed ? 'preview.stripExpand' : 'preview.stripCollapse')}
          className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-gray-500 hover:bg-white/[0.05] hover:text-gray-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50">
          {stripCollapsed ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
        </button>
        {stripCollapsed
          ? <span className="truncate text-[10.5px] font-semibold uppercase tracking-[0.06em] text-gray-600">{t(language, 'preview.stripCollapsed', { count: scenes.length })}</span>
          : <span className="hidden text-[10.5px] font-semibold uppercase tracking-[0.06em] text-gray-600 md:block">{t(language, 'preview.strip')}</span>}
      </div>
      <div id="cf-scene-strip" hidden={stripCollapsed} className="h-full min-w-0 flex-1"><SceneStrip language={language} scenes={scenes} durationSec={previewDuration} clock={clock} /></div>
    </footer>
    <CartDialog language={language} cart={cart} />
    </div>
  </div>;
}
