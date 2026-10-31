import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { t } from '../../lib/contentFactory/i18n';
import { composeFactoryPreview, requestErrorText, type DraftPreview, FactoryRequestError } from '../../services/contentFactoryPlanService';
import { HyperframesPreview, HyperframesRuntimeCard } from './HyperframesPreview';
import type { PreviewClock } from './PersistentPreview';

/** Wait after the last plan save before recomposing, so a burst of edits composes once. */
const COMPOSE_DEBOUNCE_MS = 600;

type DraftStatus = 'idle' | 'composing' | 'ready' | 'runtime_missing' | 'error';

/** Fork: keeps a draft animatic of the saved plan composed on the server (placeholder frames, no image calls). */
export function useDraftPreview(projectId: string | null, planRevision: number | null, language: FactoryLanguage, mediaKey = '') {
  const [status, setStatus] = useState<DraftStatus>('idle');
  const [preview, setPreview] = useState<DraftPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const languageRef = useRef(language); languageRef.current = language;

  useEffect(() => { setPreview(null); setStatus('idle'); setError(null); }, [projectId]);

  useEffect(() => {
    if (!projectId || planRevision == null) { setStatus('idle'); return; }
    const abort = new AbortController();
    const timer = window.setTimeout(async () => {
      setStatus('composing');
      try {
        const next = await composeFactoryPreview(projectId, languageRef.current, abort.signal);
        if (abort.signal.aborted) return;
        setPreview(next); setStatus('ready'); setError(null);
      } catch (reason) {
        if (abort.signal.aborted) return;
        if (reason instanceof FactoryRequestError && reason.code === 'runtime_missing') { setStatus('runtime_missing'); setError(null); return; }
        setStatus('error'); setError(requestErrorText(reason, languageRef.current, t(languageRef.current, 'preview.failed')));
      }
    }, COMPOSE_DEBOUNCE_MS);
    return () => { abort.abort(); window.clearTimeout(timer); };
    // mediaKey changes when a generated still replaces a placeholder (production core).
  }, [projectId, planRevision, attempt, mediaKey]);

  const retry = useCallback(() => setAttempt(n => n + 1), []);
  return { status, preview, error, retry };
}

type SeekablePlayer = HTMLElement & { seek?: (seconds: number) => void };
/** Seconds the player and the panel clock may drift before a strip click seeks the player. */
const SEEK_TOLERANCE_SEC = 0.25;

interface PlanPreviewProps {
  language: FactoryLanguage;
  projectId: string | null;
  /** Saved plan revision; null while there is no plan (the striped preview plays). */
  planRevision: number | null;
  /** Changes when a scene's generated still changes; the animatic recomposes with it. */
  mediaKey?: string;
  clock: PreviewClock;
  /** The striped placeholder preview, shown until the animatic is ready. */
  fallback: React.ReactNode;
}

/** Fork: the persistent preview slot (10-ui-tasarim-v2 §2.5). With a saved plan
 * it plays the HyperFrames animatic (placeholder frames, beat labels, real
 * on-screen text and timings) and drives the scene strip; without a plan or
 * without the runtime it keeps the striped placeholder. The runtime card sits
 * underneath once a plan exists, so the CLI can be installed from here. */
export function PlanPreview({ language, projectId, planRevision, mediaKey = '', clock, fallback }: PlanPreviewProps) {
  const draft = useDraftPreview(projectId, planRevision, language, mediaKey);
  const player = useRef<SeekablePlayer | null>(null);
  const reported = useRef(0);
  const showPlayer = !!draft.preview && planRevision != null;

  // The player owns time while it is shown: the panel clock only mirrors it (strip highlight),
  // and a strip click (clock.seek) is forwarded to the player.
  useEffect(() => {
    if (!showPlayer) return;
    const wasPlaying = clock.playing;
    clock.setPlaying(false);
    const unsubscribe = clock.subscribe(() => {
      if (Math.abs(clock.time - reported.current) > SEEK_TOLERANCE_SEC) { reported.current = clock.time; player.current?.seek?.(clock.time); }
    });
    // Back to the striped preview: its own clock plays again (it was paused only for the player).
    return () => { unsubscribe(); if (wasPlaying) clock.setPlaying(true); };
  }, [showPlayer, clock]);

  if (planRevision == null) return <>{fallback}</>;
  const notes = draft.preview?.warnings ?? [];
  return <div className="flex flex-col items-center gap-2">
    {showPlayer
      ? <figure className="flex w-full flex-col items-center gap-2" aria-label={t(language, 'preview.title')}>
        <HyperframesPreview src={draft.preview!.url} lang={language} aspect="9:16" showRuntime={false} muted autoplay
          className="cf-stage-box"
          onPlayer={element => { player.current = element as SeekablePlayer | null; }}
          onTimeUpdate={time => { reported.current = time; clock.seek(time); }} />
        <figcaption className="flex max-w-[320px] items-center gap-1.5 text-center text-[11px] leading-snug text-gray-500">
          {draft.status === 'composing' && <Loader2 size={10} className="cf-spin shrink-0" />}
          {t(language, draft.status === 'composing' ? 'preview.composing' : 'preview.draft')}
        </figcaption>
      </figure>
      : fallback}
    {!showPlayer && draft.status === 'composing' && <p className="flex items-center gap-1.5 text-[10.5px] text-gray-400"><Loader2 size={11} className="cf-spin" />{t(language, 'preview.composing')}</p>}
    {draft.status === 'runtime_missing' && <p className="max-w-[240px] text-center text-[10.5px] leading-snug text-amber-300/90">{t(language, 'preview.needsRuntime')}</p>}
    {draft.status === 'error' && <p className="flex max-w-[240px] items-start gap-1.5 text-[10.5px] leading-snug text-amber-300/90">
      <AlertTriangle size={11} className="mt-px shrink-0" /><span>{draft.error ?? t(language, 'preview.failed')}</span>
      <button type="button" onClick={draft.retry} className="ml-1 flex shrink-0 items-center gap-1 rounded px-1 text-violet-300 hover:bg-white/5"><RefreshCw size={10} />{t(language, 'preview.retry')}</button>
    </p>}
    {showPlayer && notes.length > 0 && <details className="w-full max-w-[240px] text-[10.5px] text-gray-400">
      <summary className="cursor-pointer select-none text-gray-500">{t(language, 'preview.notes', { n: notes.length })}</summary>
      <ul className="mt-1 space-y-0.5">{notes.map((note, i) => <li key={i}>{note.sceneId ? `${note.sceneId} · ` : ''}{note[language]}</li>)}</ul>
    </details>}
    <HyperframesRuntimeCard lang={language} className="w-full" onChanged={draft.retry} />
  </div>;
}
