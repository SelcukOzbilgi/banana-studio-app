import { useCallback, useEffect, useRef, useState } from 'react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import type { DraftPatch } from '../../lib/contentFactory/project';
import { topicWithHook, type EpisodePlan, type PlanRunView, type PlanState, type TopicEnhanceResult, type UnitPrices } from '../../lib/contentFactory/planReview';
import { t } from '../../lib/contentFactory/i18n';
import { factoryErrorCode, getFactoryUiState, setFactoryPlanning, type FactoryErrorCode } from '../../services/contentFactoryService';
import { formatUsd } from '../../lib/contentFactory/i18n';
import { useEnhanceModelState } from '../../services/enhanceModelService';
import {
  FactoryRequestError, cancelFactoryPlan, enhanceFactoryTopic, getFactoryPlanRun, loadFactoryUnitPrices, requestErrorText, saveFactoryPlan, startFactoryPlan,
} from '../../services/contentFactoryPlanService';

const POLL_MS = 1200;

/** Fork: the latest plan run of one project, polled while it runs. A run
 * started before the panel was closed is picked up again when it reopens. */
export function usePlanRun(projectId: string | null, language: FactoryLanguage, onFinished: (run: PlanRunView) => void) {
  const [run, setRun] = useState<PlanRunView | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const finished = useRef(onFinished); finished.current = onFinished;
  const projectRef = useRef(projectId); projectRef.current = projectId;
  const runRef = useRef(run); runRef.current = run;

  useEffect(() => { setRun(null); setStartError(null); setCancelling(false); }, [projectId]);
  // The launcher keeps following a running plan after the panel closes.
  useEffect(() => {
    if (!projectId || !run) return;
    if (run.status === 'running') setFactoryPlanning({ projectId, status: 'running' });
    // Seen in the panel: nothing left for the launcher to report.
    else if (getFactoryUiState().planning?.projectId === projectId) setFactoryPlanning(null);
  }, [projectId, run]);

  // Poll: once on open (resume), then every POLL_MS while running.
  const running = run?.status === 'running';
  const runId = run?.runId ?? null;
  useEffect(() => {
    if (!projectId) return;
    if (run && !running) return;
    const abort = new AbortController();
    let timer = 0;
    const tick = async () => {
      try {
        const latest = await getFactoryPlanRun(projectId, abort.signal);
        if (abort.signal.aborted || projectRef.current !== projectId) return;
        const previous = runRef.current;
        runRef.current = latest;
        setRun(latest);
        if (latest && previous?.status === 'running' && latest.runId === previous.runId && latest.status !== 'running') finished.current(latest);
        if (latest?.status === 'running') timer = window.setTimeout(tick, POLL_MS);
        else setCancelling(false);
      } catch {
        if (!abort.signal.aborted) timer = window.setTimeout(tick, POLL_MS * 3);
      }
    };
    timer = window.setTimeout(tick, run ? POLL_MS : 0);
    return () => { abort.abort(); window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, running, runId]);

  const start = useCallback(async (id: string, mode: 'plan' | 'critique' | 'revise' = 'plan', instruction?: string): Promise<boolean> => {
    setStartError(null);
    try { setRun(await startFactoryPlan(id, language, mode, undefined, instruction)); return true; }
    catch (error) {
      // A paid (Gemini) run: the server quoted it; it starts only after the user approves that amount.
      const estimate = error instanceof FactoryRequestError && error.code === 'paid_confirm' ? Number(error.data?.estimateUsd) : NaN;
      if (Number.isFinite(estimate)) {
        if (!window.confirm(t(language, 'plan.paidConfirm', { cost: formatUsd(language, estimate) }))) return false;
        try { setRun(await startFactoryPlan(id, language, mode, estimate, instruction)); return true; }
        catch (again) { setStartError(requestErrorText(again, language, t(language, 'plan.startError'))); return false; }
      }
      setStartError(requestErrorText(error, language, t(language, 'plan.startError'))); return false;
    }
  }, [language]);

  const cancel = useCallback(async () => {
    if (!projectRef.current) return;
    setCancelling(true);
    try { await cancelFactoryPlan(projectRef.current); } catch { setCancelling(false); }
  }, []);

  const dismiss = useCallback(() => { setRun(current => current && current.status !== 'running' ? null : current); setStartError(null); }, []);

  return { run, start, cancel, dismiss, cancelling, startError };
}

export type PlanSaveState = 'idle' | 'saving' | 'saved' | 'error' | 'conflict';
const PLAN_AUTOSAVE_MS = 700;

/** Fork: local copy of the stored plan; every edit is saved after a short pause with the plan revision it was based on. */
export function usePlanEditor(projectId: string | null, stored: PlanState | null | undefined, onSaved: (state: PlanState) => void, locked = false) {
  // While a regeneration or critique runs the plan is read-only: the run's result would replace it.
  const lockedRef = useRef(locked); lockedRef.current = locked;
  const [plan, setPlan] = useState<EpisodePlan | null>(stored?.plan ?? null);
  const [saveState, setSaveState] = useState<PlanSaveState>('idle');
  const [error, setError] = useState<FactoryErrorCode | null>(null);
  const base = useRef<{ projectId: string | null; revision: number; plan: EpisodePlan } | null>(stored ? { projectId, revision: stored.planRevision, plan: stored.plan } : null);
  const saved = useRef(onSaved); saved.current = onSaved;
  const latest = useRef(plan); latest.current = plan;
  const idRef = useRef(projectId); idRef.current = projectId;
  const timer = useRef(0);
  const inflight = useRef<Promise<boolean> | null>(null);

  /** Sends the local edit of `id` now (after any save already running). Resolves false when it could not be saved. */
  const saveNow = useCallback(async (id: string | null): Promise<boolean> => {
    while (inflight.current) await inflight.current;
    const sending = latest.current, from = base.current;
    if (!id || !sending || !from || from.projectId !== id || sending === from.plan) return true;
    const job = (async () => {
      setSaveState('saving');
      try {
        const next = await saveFactoryPlan(id, sending, from.revision);
        // Keep later local edits; the stored copy only becomes the new base.
        if (base.current?.projectId !== id) return true;
        base.current = { projectId: id, revision: next.planRevision, plan: latest.current === sending ? next.plan : sending };
        if (latest.current === sending) setPlan(next.plan);
        setSaveState('saved'); setError(null);
        saved.current(next);
        return true;
      } catch (reason) {
        const code = factoryErrorCode(reason);
        setError(code); setSaveState(code === 'CF_CONFLICT' ? 'conflict' : 'error');
        return false;
      }
    })();
    inflight.current = job;
    try { return await job; } finally { if (inflight.current === job) inflight.current = null; }
  }, []);

  // A new stored plan (generation, critique, reload) replaces the local copy unless it is our own save.
  useEffect(() => {
    if (!stored) { base.current = null; setPlan(null); return; }
    if (base.current && base.current.projectId === projectId && base.current.revision === stored.planRevision) return;
    base.current = { projectId, revision: stored.planRevision, plan: stored.plan };
    setPlan(stored.plan); setSaveState('idle'); setError(null);
  }, [stored, projectId]);

  const dirty = !!plan && !!base.current && plan !== base.current.plan;
  // A failed save waits for the next edit (edit() resets the state) instead of retrying in a loop.
  useEffect(() => {
    if (!dirty || !projectId || saveState === 'conflict' || saveState === 'error' || saveState === 'saving') return;
    timer.current = window.setTimeout(() => { timer.current = 0; void saveNow(projectId); }, PLAN_AUTOSAVE_MS);
    return () => { window.clearTimeout(timer.current); timer.current = 0; };
  }, [plan, dirty, projectId, saveState, saveNow]);
  // Closing the panel or switching episodes inside the pause still saves the edit (it was made on this episode).
  useEffect(() => {
    const id = projectId;
    return () => { if (latest.current && base.current?.projectId === id && latest.current !== base.current.plan) void saveNow(id); };
  }, [projectId, saveNow]);

  /**
   * Saves a pending edit right away. A plan run or critique must start from the
   * saved plan, or the delayed save would change the revision under it.
   * Resolves false when the edit could not be saved (error or conflict).
   */
  const flush = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current); timer.current = 0;
    return saveNow(idRef.current);
  }, [saveNow]);

  const edit = useCallback((change: (plan: EpisodePlan) => EpisodePlan) => {
    if (lockedRef.current) return;
    setPlan(current => current ? change(current) : current);
    setSaveState(state => state === 'conflict' ? state : 'idle');
  }, []);
  /** After a conflict: drop the local edit and take the stored plan. */
  const adopt = useCallback((state: PlanState) => {
    base.current = { projectId, revision: state.planRevision, plan: state.plan };
    setPlan(state.plan); setSaveState('idle'); setError(null);
  }, [projectId]);

  return { plan, edit, saveState, error, adopt, dirty, flush, locked };
}

type EnhanceStatus = 'idle' | 'running' | 'done' | 'error';
/** Fork: topic Enhance for the setup step: the suggestion waits for Accept/Reject; Undo restores the previous topic. */
/** Same cap as the server (ENHANCE_INSTRUCTION_MAX_CHARS). */
export const ENHANCE_NOTE_MAX = 500;

export function useTopicEnhance(input: { language: FactoryLanguage; outputLang: FactoryLanguage; topic: string; formatId: string | null; projectId: string | null; onChange: (patch: DraftPatch) => void }) {
  const [status, setStatus] = useState<EnhanceStatus>('idle');
  const [result, setResult] = useState<TopicEnhanceResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undoTopic, setUndoTopic] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const abort = useRef<AbortController | null>(null);
  const latest = useRef(input); latest.current = input;

  useEffect(() => () => abort.current?.abort(), []);
  // Another episode: drop a running request, its suggestion and the undo offer (they belong to the old topic).
  // A new draft getting its first id (null → id) is the same episode, so that keeps them.
  const episode = useRef({ id: input.projectId, generation: 0 });
  useEffect(() => {
    const previous = episode.current.id;
    episode.current.id = input.projectId;
    if (previous === input.projectId || (previous === null && input.projectId !== null)) return;
    episode.current.generation += 1;
    abort.current?.abort(); abort.current = null;
    setStatus('idle'); setResult(null); setError(null); setUndoTopic(null); setNote('');
  }, [input.projectId]);
  // The undo offer fades after 10 s (10 §5).
  useEffect(() => {
    if (undoTopic === null) return;
    const timer = window.setTimeout(() => setUndoTopic(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [undoTopic]);

  // Enhance-again rounds refine the shown suggestion; the chain keeps the topic the user had before the first round (undo target).
  const shown = useRef<TopicEnhanceResult | null>(null); shown.current = result;
  const send = useCallback(async (topic: string, refine: { previousSuggestion: string; instruction: string } | null) => {
    const { language, outputLang, formatId, projectId } = latest.current;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const generation = episode.current.generation;
    // An enhance-again round keeps the current suggestion on screen until the new one arrives (or it fails or is stopped).
    setStatus('running'); setError(null); if (!refine) setResult(null);
    try {
      const value = await enhanceFactoryTopic({ topic, formatId, projectId, lang: language, outputLang, ...refine }, controller.signal);
      if (controller.signal.aborted || episode.current.generation !== generation) return;
      setResult({ ...value, originalTopic: topic }); setStatus('done');
      if (refine) setNote('');
    } catch (reason) {
      if (controller.signal.aborted || episode.current.generation !== generation) { if (episode.current.generation === generation) setStatus('idle'); return; }
      setError(requestErrorText(reason, language, t(language, 'enhance.error'))); setStatus('error');
    }
  }, []);
  const run = useCallback(async () => {
    const { topic } = latest.current;
    if (!topic.trim()) return;
    setNote('');
    await send(topic, null);
  }, [send]);
  const runAgain = useCallback(async () => {
    const current = shown.current;
    if (!current) return;
    await send(current.originalTopic, { previousSuggestion: current.improvedTopic, instruction: note.trim().slice(0, ENHANCE_NOTE_MAX) });
  }, [send, note]);
  const stop = useCallback(() => { abort.current?.abort(); setStatus('idle'); }, []);
  const accept = useCallback(() => {
    if (!result) return;
    abort.current?.abort(); abort.current = null;
    setUndoTopic(result.originalTopic);
    latest.current.onChange({ topic: result.improvedTopic });
    setResult(null); setStatus('idle'); setNote('');
  }, [result]);
  const reject = useCallback(() => { abort.current?.abort(); abort.current = null; setResult(null); setStatus('idle'); setError(null); setNote(''); }, []);
  const undo = useCallback(() => {
    if (undoTopic === null) return;
    latest.current.onChange({ topic: undoTopic });
    setUndoTopic(null);
  }, [undoTopic]);
  const pickHook = useCallback((hook: string) => {
    const { language, topic, onChange } = latest.current;
    onChange({ topic: topicWithHook(topic, hook, t(language, 'enhance.hookLabel')) });
  }, []);

  return { status, result, error, undoTopic, note, setNote, run, runAgain, stop, accept, reject, undo, pickHook };
}
export type TopicEnhanceController = ReturnType<typeof useTopicEnhance>;

/** Which provider writes plans and runs topic Enhance: the Content Factory badge slot (Gemini is billed per token). */
export function useFactoryProvider(): 'claude' | 'gemini' {
  return useEnhanceModelState().models.contentFactory.startsWith('gemini') ? 'gemini' : 'claude';
}

/** Unit prices for the cost meter (read once per session). */
export function useUnitPrices(): UnitPrices {
  const [prices, setPrices] = useState<UnitPrices>({ imageUsd: null, videoClipUsd: null });
  useEffect(() => { let live = true; void loadFactoryUnitPrices().then(value => { if (live) setPrices(value); }); return () => { live = false; }; }, []);
  return prices;
}
