import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { Pause, Play } from 'lucide-react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { sceneIndexAt, type PreviewScene } from '../../lib/contentFactory/preview';
import { formatSeconds, t } from '../../lib/contentFactory/i18n';
import { Badge } from './ui';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** One clock for the preview and the scene strip, kept outside React state so
 * only those two components re-render while it plays (not the whole form).
 * Plays on its own unless the user prefers reduced motion; loops over the episode. */
export interface PreviewClock {
  readonly time: number;
  readonly playing: boolean;
  setPlaying(playing: boolean): void;
  seek(seconds: number): void;
  subscribe(listener: () => void): () => void;
}

function createClock(durationSec: number): PreviewClock & { setDuration(seconds: number): void; dispose(): void } {
  let time = 0, playing = !reducedMotion(), duration = durationSec, frame = 0, last: number | null = null;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach(listener => listener());
  const tick = (now: number) => {
    const previous = last ?? now; last = now;
    if (duration > 0) time = (time + (now - previous) / 1000) % duration;
    emit(); frame = requestAnimationFrame(tick);
  };
  const start = () => { if (!frame && playing && duration > 0) { last = null; frame = requestAnimationFrame(tick); } };
  const stop = () => { if (frame) cancelAnimationFrame(frame); frame = 0; last = null; };
  const clock = {
    get time() { return time; },
    get playing() { return playing; },
    setPlaying(next: boolean) { playing = next; if (next) start(); else stop(); emit(); },
    seek(seconds: number) { time = Math.max(0, Math.min(duration, seconds)); emit(); },
    subscribe(listener: () => void) { listeners.add(listener); start(); return () => { listeners.delete(listener); if (!listeners.size) stop(); }; },
    setDuration(seconds: number) { duration = seconds; time = seconds > 0 ? Math.min(time, seconds) % seconds : 0; emit(); },
    dispose() { stop(); listeners.clear(); },
  };
  return clock;
}

export function usePreviewClock(durationSec: number): PreviewClock {
  const ref = useRef<ReturnType<typeof createClock> | null>(null);
  ref.current ??= createClock(durationSec);
  useEffect(() => { ref.current?.setDuration(durationSec); }, [durationSec]);
  useEffect(() => () => ref.current?.dispose(), []);
  return ref.current;
}

/** Re-renders the caller on every clock change; returns [time, playing]. */
function useClock(clock: PreviewClock): [number, boolean] {
  const time = useSyncExternalStore(clock.subscribe, () => clock.time);
  const playing = useSyncExternalStore(clock.subscribe, () => clock.playing);
  return [time, playing];
}

interface PreviewProps { language: FactoryLanguage; scenes: readonly PreviewScene[]; durationSec: number; clock: PreviewClock; cover?: string }

/** Fork: the persistent 9:16 preview. Until a plan exists it plays the format's
 * beats as striped placeholder cards with their on-screen text; later slices
 * swap in frames, clips and the HyperFrames player in the same place. */
export function PersistentPreview({ language, scenes, durationSec, clock, cover }: PreviewProps) {
  const [time, playing] = useClock(clock);
  const index = sceneIndexAt(scenes, time);
  const scene = scenes[index];
  const progress = durationSec > 0 ? time / durationSec : 0;
  const length = scene ? scene.end - scene.start : 2.5;
  return <figure className="flex flex-col items-center gap-2" aria-label={t(language, 'preview.title')}>
    <div className="cf-stage-box relative aspect-[9/16] overflow-hidden rounded-xl border border-white/10 bg-black shadow-[0_18px_50px_rgba(0,0,0,0.45)]">
      {scene && <div key={scene.index} className="absolute inset-0">
        <div className={`absolute -inset-[6%] cf-placeholder ${scene.video ? '' : 'cf-kenburns'}`} style={{ '--cf-scene-duration': `${length}s` } as React.CSSProperties} />
        {cover && <div className="absolute inset-0 opacity-[0.18] mix-blend-screen" style={{ background: cover }} />}
        {scene.video && <div className="cf-flash pointer-events-none absolute inset-0 bg-white" />}
        {scene.overlay && <div className="absolute inset-x-3 top-[20%] text-center text-[clamp(13px,7cqw,26px)] font-black uppercase leading-tight tracking-tight text-white [text-shadow:0_0_2px_#000,0_2px_0_#000,0_0_10px_rgba(0,0,0,.8)]">{scene.overlay}</div>}
        <div className="absolute inset-x-0 bottom-[30%] px-3 text-center text-[12px] text-gray-400">{scene.label ? scene.label[language] : t(language, 'preview.placeholder')}</div>
      </div>}
      <div className="absolute left-2 top-2 flex items-center gap-1">
        <span className="rounded-md bg-black/55 px-1.5 py-0.5 text-[11px] text-white">{t(language, 'preview.scene', { n: String((scene?.index ?? 0) + 1).padStart(2, '0') })}</span>
        {scene && <Badge tone={scene.video ? 'video' : 'still'}>{t(language, scene.video ? 'preview.video' : 'preview.still')}</Badge>}
      </div>
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2.5 pb-2.5 pt-8 text-[11.5px] text-white">
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => clock.setPlaying(!playing)} aria-label={t(language, playing ? 'preview.pause' : 'preview.play')}
            className="flex items-center gap-1.5 rounded px-1.5 py-1 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60">
            {playing ? <Pause size={14} /> : <Play size={14} />}<span className="tabular-nums">{formatSeconds(language, Math.floor(time * 10) / 10)}</span>
          </button>
          <span className="tabular-nums text-gray-300">{formatSeconds(language, durationSec)}</span>
        </div>
        <div className="mt-1 h-[3px] overflow-hidden rounded bg-white/25"><div className="h-full w-full origin-left bg-white" style={{ transform: `scaleX(${progress})` }} /></div>
      </div>
    </div>
    <figcaption className="max-w-[320px] text-center text-[11px] leading-snug text-gray-500">{t(language, 'preview.placeholder')}</figcaption>
  </figure>;
}

interface StripProps { language: FactoryLanguage; scenes: readonly PreviewScene[]; durationSec: number; clock: PreviewClock }

/** Fork: scene strip under the panel; widths follow scene lengths, the playing scene is outlined lime. */
export function SceneStrip({ language, scenes, durationSec, clock }: StripProps) {
  const [time] = useClock(clock);
  const active = sceneIndexAt(scenes, time);
  return <div role="group" aria-label={t(language, 'preview.strip')} className="flex h-full min-w-0 items-stretch gap-1">
    {scenes.map(scene => <button key={scene.index} type="button" onClick={() => clock.seek(scene.start)}
      title={`${t(language, 'preview.scene', { n: scene.index + 1 })} · ${formatSeconds(language, scene.end - scene.start)}${scene.label ? ` · ${scene.label[language]}` : ''}`}
      style={{ flexGrow: Math.max(0.1, (scene.end - scene.start) / Math.max(durationSec, 1)), flexBasis: 0 }}
      className={`cf-placeholder cf-motion-safe relative min-w-[18px] rounded-[5px] transition-[outline-color] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60 ${scene.video ? 'shadow-[inset_0_0_0_1px_#67e8f9]' : ''} ${scene.index === active ? 'outline outline-2 outline-offset-1 outline-lime-300' : 'outline-none'}`}>
      <span className="absolute bottom-1 left-1.5 text-[11px] font-semibold tabular-nums text-gray-500">{String(scene.index + 1).padStart(2, '0')}</span>
    </button>)}
  </div>;
}
