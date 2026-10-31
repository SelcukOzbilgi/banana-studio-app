import { useCallback, useEffect, useRef, useState } from 'react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { t } from '../../lib/contentFactory/i18n';
import type { MontageEdits, MontageView, RenderQuality, RenderSource } from '../../lib/contentFactory/montage';
import { requestErrorText } from '../../services/contentFactoryPlanService';
import {
  MontageRequestError, cancelMontageCritique, cancelMontageRender, getMontage, openInStudio, saveMontageEdits, startMontageCritique, startMontageRender,
} from '../../services/contentFactoryMontageService';

const POLL_MS = 1000;
const SAVE_DEBOUNCE_MS = 450;

/** Fork: the montage of one episode (step 6/7). Edits apply locally at once and
 * are saved debounced on top of the last saved revision; renders and the critic
 * are polled while they run. */
export function useMontage(projectId: string | null, language: FactoryLanguage, enabled: boolean) {
  const [view, setView] = useState<MontageView | null>(null);
  const [edits, setEdits] = useState<MontageEdits | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'pending' | 'saving' | 'error'>('saved');
  const [error, setError] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<unknown>(null);
  const [noPlan, setNoPlan] = useState(false);
  const [nonce, setNonce] = useState(0);
  const projectRef = useRef(projectId); projectRef.current = projectId;
  const languageRef = useRef(language); languageRef.current = language;
  const revisionRef = useRef<number | null>(null);
  const pendingRef = useRef<MontageEdits | null>(null);
  const editsRef = useRef<MontageEdits | null>(null);

  /** The save in flight, resolving to the revision it produced (null if it failed). */
  const savingRef = useRef<Promise<number | null> | null>(null);

  useEffect(() => {
    setView(null); setEdits(null); setError(null); setNoPlan(false); revisionRef.current = null; pendingRef.current = null; editsRef.current = null;
    // Closing the panel or switching episodes inside the debounce window still saves the last edit (after any save in flight).
    return () => {
      const pending = pendingRef.current, revision = revisionRef.current, inflight = savingRef.current, lang = languageRef.current;
      if (!projectId || !pending) return;
      void (async () => {
        const base = inflight ? await inflight : revision;
        if (base != null) await saveMontageEdits(projectId, pending, base, lang).catch(() => undefined);
      })();
    };
  }, [projectId]);

  const adopt = useCallback((next: MontageView) => {
    setView(next);
    revisionRef.current = next.revision;
    // Never replace edits the user is still typing (a save is pending).
    if (!pendingRef.current) { editsRef.current = next.edits; setEdits(next.edits); }
  }, []);

  const running = view?.job?.state === 'running' || view?.critiqueJob?.state === 'running';
  useEffect(() => {
    if (!projectId || !enabled) return;
    const abort = new AbortController();
    let timer = 0;
    const load = async () => {
      try {
        const next = await getMontage(projectId, abort.signal);
        if (abort.signal.aborted || projectRef.current !== projectId) return;
        adopt(next); setNoPlan(false);
        if (next.job?.state === 'running' || next.critiqueJob?.state === 'running') timer = window.setTimeout(load, POLL_MS);
      } catch (reason) {
        if (abort.signal.aborted) return;
        if (reason instanceof MontageRequestError && reason.code === 'no_plan') { setNoPlan(true); setView(null); return; }
        setError(requestErrorText(reason, languageRef.current, t(languageRef.current, 'montage.error')));
        timer = window.setTimeout(load, POLL_MS * 4);
      }
    };
    void load();
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [projectId, enabled, running, nonce, adopt]);

  /**
   * Saves the latest local edits on top of the last saved revision. One save at
   * a time: an edit made while a save runs waits for it and goes out with the
   * revision it produced (never a stale one). Resolves false if the save failed.
   */
  const flush = useCallback(async (): Promise<boolean> => {
    while (savingRef.current) await savingRef.current;
    const id = projectRef.current, toSave = pendingRef.current, base = revisionRef.current;
    if (!id || !toSave) return true;
    if (base == null) return false;
    const run = (async (): Promise<number | null> => {
      setSaveState('saving');
      try {
        const next = await saveMontageEdits(id, toSave, base, languageRef.current);
        if (projectRef.current !== id) return next.revision;
        if (pendingRef.current === toSave) pendingRef.current = null;
        // Keep the local edits (a text being typed keeps its trailing space); only the view and revision move on.
        setView(next); revisionRef.current = next.revision;
        setSaveState(pendingRef.current ? 'pending' : 'saved'); setError(null);
        return next.revision;
      } catch (reason) {
        if (projectRef.current !== id) return null;
        if (reason instanceof MontageRequestError && reason.code === 'conflict') { pendingRef.current = null; setNonce(n => n + 1); }
        setSaveState('error');
        setError(requestErrorText(reason, languageRef.current, t(languageRef.current, 'montage.error')));
        return null;
      }
    })();
    savingRef.current = run;
    try { return (await run) != null; } finally { if (savingRef.current === run) savingRef.current = null; }
  }, []);

  // Debounced save of the latest local edits.
  useEffect(() => {
    if (saveState !== 'pending' || !projectId) return;
    const timer = window.setTimeout(() => { void flush(); }, SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [saveState, edits, projectId, flush]);

  const edit = useCallback((change: (current: MontageEdits) => MontageEdits) => {
    const current = editsRef.current;
    if (!current) return;
    const next = change(current);
    if (next === current) return;
    editsRef.current = next; pendingRef.current = next;
    setEdits(next); setSaveState('pending');
  }, []);

  const act = useCallback(async (run: (id: string) => Promise<MontageView>) => {
    const id = projectRef.current;
    if (!id) return false;
    try { const next = await run(id); if (projectRef.current === id) adopt(next); setError(null); setErrorDetail(null); return true; }
    catch (reason) {
      setError(requestErrorText(reason, languageRef.current, t(languageRef.current, 'montage.error')));
      setErrorDetail(reason instanceof MontageRequestError ? { code: reason.code, detail: reason.detail } : null);
      return false;
    }
  }, [adopt]);

  // A render reads the stored montage: pending edits are saved first, so the MP4 matches the screen.
  const render = useCallback(async (quality: RenderQuality, source: RenderSource = 'timeline') => {
    if (!await flush()) return false;
    return act(id => startMontageRender(id, quality, source, languageRef.current));
  }, [act, flush]);
  const cancelRender = useCallback(() => act(id => cancelMontageRender(id, languageRef.current)), [act]);
  const studio = useCallback(async (reset = false) => (await flush()) && act(id => openInStudio(id, reset, languageRef.current)), [act, flush]);
  const critique = useCallback((provider: 'claude' | 'gemini', confirmUsd: number | null) => act(id => startMontageCritique(id, provider, confirmUsd, languageRef.current)), [act]);
  const cancelCritique = useCallback(() => act(id => cancelMontageCritique(id, languageRef.current)), [act]);
  const refresh = useCallback(() => setNonce(n => n + 1), []);
  const dismissError = useCallback(() => { setError(null); setErrorDetail(null); }, []);

  // An unsaved episode has no montage yet: it shows the "plan first" state, never an endless load.
  return { view, edits, edit, saveState, error, errorDetail, dismissError, noPlan: noPlan || !projectId, refresh, flush, adopt, render, cancelRender, studio, critique, cancelCritique };
}
export type MontageController = ReturnType<typeof useMontage>;
