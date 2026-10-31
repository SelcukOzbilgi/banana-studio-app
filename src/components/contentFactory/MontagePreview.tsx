import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { t } from '../../lib/contentFactory/i18n';
import { requestErrorText } from '../../services/contentFactoryPlanService';
import { MontageRequestError, composeMontagePreview } from '../../services/contentFactoryMontageService';
import { HyperframesPreview, HyperframesRuntimeCard } from './HyperframesPreview';
import type { PreviewClock } from './PersistentPreview';

const COMPOSE_DEBOUNCE_MS = 500;
type SeekablePlayer = HTMLElement & { seek?: (seconds: number) => void };

interface MontagePreviewProps {
  language: FactoryLanguage;
  projectId: string | null;
  /** Saved montage revision; every saved edit recomposes the preview. */
  revision: number | null;
  /** Changes when a scene's still or clip changes. */
  mediaKey: string;
  clock: PreviewClock;
  fallback: React.ReactNode;
}

/** Fork: the persistent preview while Montaj/Bitti are open: the montage
 * timeline (order, trims, motion, transitions, texts) composed by the server
 * with HyperFrames, placeholders where a frame is still missing. */
export function MontagePreview({ language, projectId, revision, mediaKey, clock, fallback }: MontagePreviewProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'composing' | 'ready' | 'runtime_missing' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const player = useRef<SeekablePlayer | null>(null);
  const languageRef = useRef(language); languageRef.current = language;

  useEffect(() => {
    if (!projectId || revision == null) return;
    const abort = new AbortController();
    const timer = window.setTimeout(async () => {
      setStatus('composing');
      try {
        const preview = await composeMontagePreview(projectId, languageRef.current, abort.signal);
        if (abort.signal.aborted) return;
        setUrl(preview.url); setStatus('ready'); setError(null);
      } catch (reason) {
        if (abort.signal.aborted) return;
        if (reason instanceof MontageRequestError && reason.code === 'runtime_missing') { setStatus('runtime_missing'); return; }
        setStatus('error'); setError(requestErrorText(reason, languageRef.current, t(languageRef.current, 'preview.failed')));
      }
    }, COMPOSE_DEBOUNCE_MS);
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [projectId, revision, mediaKey, attempt]);

  // As in PlanPreview: the player owns time; a strip click seeks it.
  useEffect(() => {
    if (!url) return;
    const wasPlaying = clock.playing;
    clock.setPlaying(false);
    let reported = 0;
    const unsubscribe = clock.subscribe(() => { if (Math.abs(clock.time - reported) > 0.25) { reported = clock.time; player.current?.seek?.(clock.time); } });
    return () => { unsubscribe(); if (wasPlaying) clock.setPlaying(true); };
  }, [url, clock]);

  return <div className="flex flex-col items-center gap-2">
    {url
      ? <figure className="flex w-full flex-col items-center gap-2" aria-label={t(language, 'preview.title')}>
        <HyperframesPreview src={url} lang={language} aspect="9:16" showRuntime={false} muted autoplay className="cf-stage-box"
          onPlayer={element => { player.current = element as SeekablePlayer | null; }} onTimeUpdate={time => clock.seek(time)} />
        <figcaption className="flex max-w-[320px] items-center gap-1.5 text-center text-[11px] leading-snug text-gray-500">
          {status === 'composing' && <Loader2 size={10} className="cf-spin shrink-0" />}{t(language, status === 'composing' ? 'preview.composing' : 'montage.previewDraft')}
        </figcaption>
      </figure>
      : fallback}
    {status === 'runtime_missing' && <p className="max-w-[240px] text-center text-[10.5px] leading-snug text-amber-300/90">{t(language, 'preview.needsRuntime')}</p>}
    {status === 'error' && <p className="flex max-w-[240px] items-start gap-1.5 text-[10.5px] leading-snug text-amber-300/90">
      <AlertTriangle size={11} className="mt-px shrink-0" /><span>{error}</span>
      <button type="button" onClick={() => setAttempt(n => n + 1)} className="ml-1 flex shrink-0 items-center gap-1 rounded px-1 text-violet-300 hover:bg-white/5"><RefreshCw size={10} />{t(language, 'preview.retry')}</button>
    </p>}
    <HyperframesRuntimeCard lang={language} className="w-full" onChanged={() => setAttempt(n => n + 1)} />
  </div>;
}
