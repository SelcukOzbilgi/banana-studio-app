import { useCallback, useEffect, useRef, useState } from 'react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { t } from '../../lib/contentFactory/i18n';
import type { MixChange, MixView } from '../../lib/contentFactory/mix';
import { requestErrorText } from '../../services/contentFactoryPlanService';
import { changeMix, getMix, uploadToLibrary } from '../../services/contentFactoryMixService';

/** Fork: one episode's sound mix and clip trims (free, no provider calls). Reloads when the plan changes,
 * and quietly (keeping the shown view) when `soundKey` changes: a generated sound arrived or was chosen. */
export function useMix(projectId: string | null, language: FactoryLanguage, planRevision: number | null, soundKey = '') {
  const [view, setView] = useState<MixView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);
  const projectRef = useRef(projectId); projectRef.current = projectId;
  const languageRef = useRef(language); languageRef.current = language;

  useEffect(() => {
    setView(null); setError(null);
    if (!projectId || planRevision == null) return;
    const abort = new AbortController();
    getMix(projectId, abort.signal)
      .then(next => { if (!abort.signal.aborted && projectRef.current === projectId) setView(next); })
      .catch(reason => { if (!abort.signal.aborted) setError(requestErrorText(reason, languageRef.current, t(languageRef.current, 'audio.error'))); });
    return () => abort.abort();
  }, [projectId, planRevision, nonce]);

  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return; }
    if (!projectId || planRevision == null) return;
    const abort = new AbortController();
    getMix(projectId, abort.signal).then(next => { if (!abort.signal.aborted && projectRef.current === projectId) setView(next); }).catch(() => { /* the next change or refresh shows any error */ });
    return () => abort.abort();
    // Only the sound key triggers this quiet reload; project and plan changes go through the effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soundKey]);

  const refresh = useCallback(() => setNonce(n => n + 1), []);
  const change = useCallback(async (next: MixChange): Promise<boolean> => {
    const id = projectRef.current;
    if (!id) return false;
    try {
      const updated = await changeMix(id, next, languageRef.current);
      if (projectRef.current === id) setView(updated);
      setError(null);
      return true;
    } catch (reason) {
      setError(requestErrorText(reason, languageRef.current, t(languageRef.current, 'audio.error')));
      return false;
    }
  }, []);

  /** Copies files into the library; with `trackId` the first one becomes that track's file. */
  const upload = useCallback(async (files: readonly File[], trackId: string | null = null) => {
    const id = projectRef.current, prefix = view?.library.prefix;
    if (!id || !prefix || !files.length) return;
    setBusy(true);
    try {
      const paths: string[] = [];
      for (const file of files) paths.push(await uploadToLibrary(prefix, file));
      if (trackId) await changeMix(id, { op: 'source', trackId, storagePath: paths[0], name: files[0].name }, languageRef.current);
      const updated = await getMix(id);
      if (projectRef.current === id) setView(updated);
      setError(null);
    } catch (reason) {
      setError(requestErrorText(reason, languageRef.current, t(languageRef.current, 'audio.uploadFailed')));
    } finally { setBusy(false); }
  }, [view?.library.prefix]);

  return { view, error, busy, refresh, change, upload, dismissError: () => setError(null) };
}
export type MixController = ReturnType<typeof useMix>;
