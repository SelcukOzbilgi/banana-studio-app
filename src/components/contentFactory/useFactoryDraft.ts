import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyDraftPatch, defaultDraftFields, diffDraft, draftIssues, pickDraftFields, rebaseDraft,
  type DraftFields, type DraftPatch, type FactoryProject,
} from '../../lib/contentFactory/project';
import type { PlanState } from '../../lib/contentFactory/planReview';
import {
  createFactoryProject, deleteFactoryProject, factoryErrorCode, getFactoryProject, refreshFactoryProjects,
  setFocusProject, updateFactoryProject, type FactoryErrorCode,
} from '../../services/contentFactoryService';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';
const AUTOSAVE_MS = 800;
/** A new draft that was never saved survives closing the panel (this session only). */
let unsavedNew: { fields: DraftFields; seriesId: string | null } | null = null;

/** Fork: one Content Factory draft being edited. A new draft is created by an
 * explicit save; after that every change is saved on its own (debounced),
 * sending only the changed fields with the revision it was based on. */
export function useFactoryDraft() {
  const [project, setProject] = useState<FactoryProject | null>(null);
  const [fields, setFields] = useState<DraftFields>(() => unsavedNew?.fields ?? defaultDraftFields());
  const [seriesForNew, setSeriesForNew] = useState<string | null>(() => unsavedNew?.seriesId ?? null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [error, setError] = useState<FactoryErrorCode | null>(null);
  const [loading, setLoading] = useState(false);
  const [showIssues, setShowIssues] = useState(false);

  // Refs mirror the latest values for the async save loop.
  const projectRef = useRef(project); projectRef.current = project;
  const fieldsRef = useRef(fields); fieldsRef.current = fields;
  const seriesRef = useRef(seriesForNew); seriesRef.current = seriesForNew;
  const running = useRef<Promise<boolean> | null>(null);
  const again = useRef(false);

  // Keep (or clear) the unsaved new draft for the next time the panel opens.
  useEffect(() => { unsavedNew = project ? null : { fields, seriesId: seriesForNew }; }, [project, fields, seriesForNew]);

  const dirty = project ? Object.keys(diffDraft(pickDraftFields(project), fields)).length > 0 : false;
  const issues = draftIssues(fields);

  /** The fields of the last update that failed or was refused; autosave does not resend the same fields. */
  const failedDraft = useRef<DraftFields | null>(null);

  const saveOnce = useCallback(async (): Promise<boolean> => {
    const current = projectRef.current, draft = fieldsRef.current;
    if (!current) {
      if (draftIssues(draft).length) { setShowIssues(true); return false; }
      setSaveState('saving'); setError(null);
      try {
        const created = await createFactoryProject(draft, seriesRef.current);
        setFields(current => rebaseDraft(draft, pickDraftFields(created), current));
        projectRef.current = created;
        setProject(created); setSeriesForNew(null); setFocusProject(created.id);
        setSaveState('saved'); void refreshFactoryProjects();
        return true;
      } catch (reason) { setSaveState('error'); setError(factoryErrorCode(reason)); return false; }
    }
    const patch: DraftPatch = diffDraft(pickDraftFields(current), draft);
    if (!Object.keys(patch).length) return true;
    // Same checks the server applies (empty or too-long topic, long series title): show them, send nothing.
    if (draftIssues(draft).length) { setShowIssues(true); failedDraft.current = draft; return false; }
    setSaveState('saving'); setError(null);
    try {
      const updated = await updateFactoryProject(current.id, patch, current.revision);
      setFields(now => rebaseDraft(draft, pickDraftFields(updated), now));
      // The save loop may run again before React re-renders: it must diff against (and send the revision of) this record.
      projectRef.current = updated;
      setProject(updated); setSaveState('saved'); void refreshFactoryProjects();
      return true;
    } catch (reason) {
      const code = factoryErrorCode(reason);
      setSaveState('error'); setError(code); failedDraft.current = draft;
      // Deleted elsewhere: keep the text so it can be saved again as a new draft.
      if (code === 'CF_NOT_FOUND') { setProject(null); setFocusProject(null); }
      return false;
    }
  }, []);

  /** Saves now; concurrent calls share one run and a change made meanwhile is saved right after. */
  const save = useCallback(async (): Promise<boolean> => {
    if (running.current) { again.current = true; return running.current; }
    const run = (async () => {
      let result = await saveOnce();
      while (again.current && result) { again.current = false; result = await saveOnce(); }
      again.current = false;
      return result;
    })();
    running.current = run;
    try { return await run; } finally { running.current = null; }
  }, [saveOnce]);

  // Autosave an existing draft. A conflict waits for the user; any other failure waits for the next edit (no retry loop).
  useEffect(() => {
    if (!project || !dirty || error === 'CF_CONFLICT' || failedDraft.current === fields) return;
    setSaveState(state => state === 'saving' ? state : 'idle');
    const timer = window.setTimeout(() => { void save(); }, AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [project, fields, dirty, error, save]);

  const edit = useCallback((patch: DraftPatch) => {
    setFields(current => applyDraftPatch(current, patch));
    if (patch.topic !== undefined && patch.topic.trim()) setShowIssues(false);
  }, []);

  const open = useCallback(async (id: string): Promise<boolean> => {
    if (projectRef.current?.id === id) return true;
    await save();
    setLoading(true);
    try {
      const loaded = await getFactoryProject(id);
      if (!loaded) { setError('CF_NOT_FOUND'); void refreshFactoryProjects(); return false; }
      projectRef.current = loaded; setProject(loaded); setFields(pickDraftFields(loaded)); setSeriesForNew(null);
      setSaveState('idle'); setError(null); setShowIssues(false); setFocusProject(loaded.id);
      return true;
    } catch (reason) { setError(factoryErrorCode(reason)); return false; }
    finally { setLoading(false); }
  }, [save]);

  /** Starts an unsaved draft; with a series it becomes that series' next episode. */
  const startNew = useCallback(async (seriesId: string | null = null) => {
    await save();
    const base = defaultDraftFields();
    const previous = projectRef.current;
    setProject(null); setSeriesForNew(seriesId); setSaveState('idle'); setError(null); setShowIssues(false); setFocusProject(null);
    setFields(seriesId && previous ? { ...base, seriesTitle: previous.seriesTitle, formatId: previous.formatId, styleMode: previous.styleMode, durationSec: previous.durationSec, budgetCapUsd: previous.budgetCapUsd, planner: { ...previous.planner }, paymentMode: previous.paymentMode, outputLang: previous.outputLang ?? null } : base);
  }, [save]);

  /** Drops local edits and reads the stored version (after a conflict). */
  const reload = useCallback(async () => {
    const current = projectRef.current;
    if (!current) return;
    try {
      const latest = await getFactoryProject(current.id);
      if (!latest) { setProject(null); setError('CF_NOT_FOUND'); return; }
      setProject(latest); setFields(pickDraftFields(latest)); setError(null); setSaveState('idle');
    } catch (reason) { setError(factoryErrorCode(reason)); }
  }, []);

  /** Re-reads the stored project after a plan run without touching unsaved field edits. */
  const refreshProject = useCallback(async (): Promise<FactoryProject | null> => {
    const current = projectRef.current;
    if (!current) return null;
    try {
      const latest = await getFactoryProject(current.id);
      if (!latest) return null;
      // Only adopt it if the user is still on the same project.
      if (projectRef.current?.id === latest.id) { setProject(latest); void refreshFactoryProjects(); }
      return latest;
    } catch (reason) { setError(factoryErrorCode(reason)); return null; }
  }, []);

  /** A saved plan edit: keep the local project copy in step with the store. */
  const setPlanState = useCallback((planState: PlanState) => {
    setProject(current => current ? { ...current, planState } : current);
  }, []);

  const remove = useCallback(async (id: string): Promise<boolean> => {
    try {
      await deleteFactoryProject(id);
      if (projectRef.current?.id === id) { setProject(null); setFields(defaultDraftFields()); setSaveState('idle'); setError(null); setFocusProject(null); }
      void refreshFactoryProjects();
      return true;
    } catch (reason) { setError(factoryErrorCode(reason)); void refreshFactoryProjects(); return false; }
  }, []);

  /** The project as of the last finished save (state may not have re-rendered yet). */
  const getProject = useCallback(() => projectRef.current, []);

  return { project, fields, edit, save, open, startNew, reload, refreshProject, setPlanState, getProject, remove, saveState, error, loading, dirty, issues, showIssues, seriesForNew };
}
export type FactoryDraft = ReturnType<typeof useFactoryDraft>;
