import React, { useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowRight, ArrowUp, Check, ExternalLink, Film, Loader2, MessageSquareText, RotateCcw, Square, Wand2 } from 'lucide-react';
import { postNativeAction } from '../../../desktop/shared/nativeBridge';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { formatSeconds, formatUsd, t, type MessageKey } from '../../lib/contentFactory/i18n';
import {
  DURATION_LIMITS, MONTAGE_MOTIONS, MONTAGE_TRANSITIONS, TEXT_POSITIONS, TRIM_LIMITS, VOLUME_LIMITS, VOLUME_TRACKS,
  isStillOnlyMotion, layoutScenes, moveScene, orderedSceneIds, setSceneEdit, type MontageEdits, type MontageSceneView, type SceneEdit, type MontageView, type TextPosition,
} from '../../lib/contentFactory/montage';
import { Badge, BlockerHint, CARD_CLASS, FIELD_CLASS, LABEL_CLASS, Segmented, Switch } from './ui';
import { HyperframesRuntimeCard } from './HyperframesPreview';
import type { MontageController } from './useMontage';

interface MontageStepProps {
  language: FactoryLanguage;
  montage: MontageController;
  onGoPlan: () => void;
  onGoFrames: () => void;
  /** Opens the Ses step (where a track gets its file). */
  onGoAudio?: () => void;
  onGoDone: () => void;
}

const SELECT_CLASS = 'h-8 rounded-lg border border-white/[0.08] bg-black/25 px-2 text-[12px] text-gray-200 outline-none focus:border-violet-400/40';
const BUTTON_LINE = 'flex h-9 items-center gap-1.5 rounded-xl border border-white/10 px-3 text-[12.5px] text-gray-200 hover:bg-white/[0.05] disabled:cursor-not-allowed disabled:text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50';
const BUTTON_LIME = 'flex h-9 items-center gap-1.5 rounded-xl bg-lime-300 px-3.5 text-[12.5px] font-bold text-gray-900 hover:bg-lime-200 disabled:cursor-not-allowed disabled:border disabled:border-white/[0.05] disabled:bg-gray-800/80 disabled:text-gray-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime-200/60';
const ICON_BUTTON = 'grid h-7 w-7 place-items-center rounded-md border border-white/[0.08] text-gray-300 hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:text-gray-700';
const STAGE_KEYS = new Set(['starting', 'capture', 'encode', 'done']);
const round1 = (value: number) => Math.round(value * 10) / 10;

/** Fork: step 6 "Montaj" (10 §4.6): the light timeline (order, trims, motion,
 * transitions, texts, levels), the local HyperFrames render, the Studio hand-off
 * for fine retouching and the optional text critic. Everything here is free
 * except a Gemini critique, which asks first with its estimate. */
export function MontageStep({ language, montage, onGoPlan, onGoFrames, onGoAudio, onGoDone }: MontageStepProps) {
  const view = montage.view;
  const edits = montage.edits;
  const [open, setOpen] = useState<string | null>(null);
  const [confirmGemini, setConfirmGemini] = useState(false);

  if (montage.noPlan) return <EmptyState language={language} title="montage.noPlanTitle" body="montage.noPlanBody" action="montage.goPlan" onAction={onGoPlan} />;
  if (!view || !edits) return <MontageLoading language={language} montage={montage} />;

  const sceneIds = view.scenes.map(scene => scene.sceneId);
  // Local edits show at once; the server's answer (clamps, warnings, thumbnails) follows the debounced save.
  const byId = new Map<string, MontageSceneView>(view.scenes.map(scene => [scene.sceneId, scene]));
  const scenes = layoutScenes(orderedSceneIds(edits, sceneIds).map(id => {
    const scene = byId.get(id)!, edit: SceneEdit = edits.scenes[id] ?? {};
    return { ...scene, durationSec: edit.durationSec ?? scene.durationSec, motion: edit.motion ?? scene.motion, transition: edit.transition ?? scene.transition, trimStartSec: edit.trimStartSec ?? scene.trimStartSec, edited: scene.edited || !!edits.scenes[id] };
  }));
  const update = (change: (current: MontageEdits) => MontageEdits) => montage.edit(change);
  const job = view.job;
  const rendering = job?.state === 'running';
  const blockerText = view.finalBlocker ? t(language, `montage.blocker.${view.finalBlocker}` as MessageKey, { count: view.missingMedia.length }) : null;
  const blockerFix = view.finalBlocker === 'missing_media' ? onGoFrames : view.finalBlocker === 'no_plan' ? onGoPlan : null;
  const saveLabel = t(language, montage.saveState === 'saving' ? 'montage.saving' : montage.saveState === 'pending' ? 'montage.pending' : montage.saveState === 'error' ? 'montage.saveError' : 'montage.saved');
  const draftBlocker = rendering ? t(language, 'montage.blocker.rendering') : !view.runtime.ready ? t(language, 'montage.blocker.runtime_missing') : null;

  return <div className="space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 max-w-[560px]">
        <h2 className="text-[17px] font-bold tracking-tight text-white">{t(language, 'montage.title')}</h2>
        <p className="mt-1 text-[12px] leading-relaxed text-gray-400">{t(language, 'montage.lead')}</p>
      </div>
      <div className="flex flex-col items-end gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" className={`flex items-center gap-1 text-[11px] ${montage.saveState === 'error' ? 'text-red-300' : montage.saveState === 'saved' ? 'text-emerald-300' : 'text-gray-500'}`}>
            {montage.saveState === 'saving' ? <Loader2 size={11} className="cf-spin" /> : montage.saveState === 'saved' ? <Check size={11} /> : null}{saveLabel}
          </span>
          <button type="button" className={BUTTON_LINE} disabled={!!draftBlocker} title={draftBlocker ?? t(language, 'montage.draftNote')} onClick={() => void montage.render('draft')}>
            {t(language, 'montage.draftRender')}
          </button>
          <button type="button" className={BUTTON_LIME} disabled={!!view.finalBlocker} title={blockerText ?? undefined} onClick={() => void montage.render('final')}>
            <Film size={14} />{t(language, 'montage.finalRender')}<span className="font-semibold">· {t(language, 'montage.renderFree')}</span>
          </button>
        </div>
        {blockerText && <BlockerHint text={blockerText} onFix={blockerFix} />}
        {!blockerText && draftBlocker && <BlockerHint text={draftBlocker} />}
      </div>
    </header>

    {montage.error && <div role="alert" className="flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-200">
      <AlertTriangle size={14} className="mt-px shrink-0" /><span className="min-w-0 flex-1">{montage.error}</span>
      <button type="button" onClick={montage.dismissError} className="rounded px-1 text-amber-200/80 hover:bg-white/5">✕</button>
    </div>}

    {job && <RenderCard language={language} montage={montage} onGoDone={onGoDone} />}

    {!view.runtime.ready && <section className={`${CARD_CLASS} p-4`}>
      <h3 className="text-[13px] font-semibold text-white">{t(language, 'montage.runtimeTitle')}</h3>
      <p className="mt-1 text-[11.5px] text-gray-400">{t(language, 'montage.runtimeBody')}</p>
      <HyperframesRuntimeCard lang={language} className="mt-3 w-full" onChanged={montage.refresh} />
    </section>}

    <Lanes language={language} view={{ ...view, scenes, durationSec: scenes.reduce((sum, scene) => sum + scene.durationSec, 0) }} selected={open} onSelect={setOpen} />

    <section className={`${CARD_CLASS} p-4`} aria-label={t(language, 'montage.scenes')}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[13.5px] font-semibold text-white">{t(language, 'montage.scenes')}</h3>
        <span className="text-[11px] text-gray-500">{t(language, 'montage.scenesHint')}</span>
      </div>
      <ol className="mt-3 space-y-1.5">
        {scenes.map((scene, index) => <React.Fragment key={scene.sceneId}><SceneRow language={language} scene={scene} index={index} count={scenes.length} open={open === scene.sceneId}
          edits={edits} onToggle={() => setOpen(current => (current === scene.sceneId ? null : scene.sceneId))}
          onMove={delta => update(current => moveScene(current, sceneIds, scene.sceneId, delta))}
          onEdit={patch => update(current => setSceneEdit(current, scene.sceneId, patch))}
          onReset={() => update(current => ({ ...current, scenes: Object.fromEntries(Object.entries(current.scenes).filter(([id]) => id !== scene.sceneId)) }))} /></React.Fragment>)}
      </ol>
    </section>

    <div className="grid gap-4 md:grid-cols-2">
      <section className={`${CARD_CLASS} space-y-3 p-4`}>
        <h3 className="text-[13px] font-semibold text-white">{t(language, 'montage.texts')}</h3>
        <Switch checked={edits.captions} onChange={value => update(current => ({ ...current, captions: value }))} label={t(language, 'montage.captionsOn')} />
        <Switch checked={edits.subtitles} onChange={value => update(current => ({ ...current, subtitles: value }))} label={t(language, 'montage.subtitlesOn')} />
      </section>
      <section className={`${CARD_CLASS} space-y-2.5 p-4`}>
        <h3 className="text-[13px] font-semibold text-white">{t(language, 'montage.volumes')}</h3>
        {VOLUME_TRACKS.map(track => {
          const present = (view.audioTracks[track] ?? 0) > 0;
          return <label key={track} className="block text-[11.5px] text-gray-400">
            <span className="flex justify-between"><span>{t(language, `montage.volume.${track}` as MessageKey)}</span><span className="tabular-nums text-gray-300">{Math.round(edits.volumes[track] * 100)}%</span></span>
            {/* A level without a track is still saved (applied once the track exists), so the slider stays usable and says why it is silent. */}
            <input type="range" min={VOLUME_LIMITS.min} max={VOLUME_LIMITS.max} step={VOLUME_LIMITS.step} value={edits.volumes[track]} aria-describedby={present ? undefined : `cf-vol-${track}`}
              onChange={event => { const value = Number(event.target.value); update(current => ({ ...current, volumes: { ...current.volumes, [track]: value } })); }}
              className="mt-1 w-full accent-violet-400" />
            {!present && (onGoAudio
              ? <button type="button" id={`cf-vol-${track}`} onClick={onGoAudio} className="block text-left text-[10.5px] leading-snug text-violet-300 underline decoration-violet-400/40 underline-offset-2 hover:text-violet-200">{t(language, 'montage.noTrack')}</button>
              : <span id={`cf-vol-${track}`} className="block text-[10.5px] leading-snug text-gray-600">{t(language, 'montage.noTrack')}</span>)}
          </label>;
        })}
        {view.cues.length > 0 && <details className="text-[10.5px] text-gray-500"><summary className="cursor-pointer">{t(language, 'montage.cues')} · {view.cues.length}</summary>
          <ul className="mt-1 space-y-0.5">{view.cues.map((cue, i) => <li key={i} className="tabular-nums">{formatSeconds(language, cue.startSec)} · {t(language, `montage.cue.${cue.kind}` as MessageKey)} · {cue.name}</li>)}</ul>
        </details>}
      </section>
    </div>

    {view.warnings.length > 0 && <details className={`${CARD_CLASS} px-4 py-3 text-[11.5px] text-gray-400`}>
      <summary className="cursor-pointer text-amber-300/90">{t(language, 'montage.warnings', { n: view.warnings.length })}</summary>
      <ul className="mt-2 space-y-1">{view.warnings.map((warning, i) => <li key={i}>{warning.sceneId ? <b className="mr-1 text-gray-300">{warning.sceneId}</b> : null}{warning[language]}</li>)}</ul>
    </details>}

    <div className="grid gap-4 md:grid-cols-2">
      <StudioCard language={language} montage={montage} />
      <CriticCard language={language} montage={montage} confirmGemini={confirmGemini} setConfirmGemini={setConfirmGemini} onSelectScene={setOpen} />
    </div>
  </div>;
}

/** Before the first montage read: a spinner, or the failure with a retry (never an endless load). */
export function MontageLoading({ language, montage }: { language: FactoryLanguage; montage: MontageController }) {
  if (montage.error) return <div role="alert" className="flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-500/[0.08] px-3 py-2.5 text-[11.5px] text-amber-200">
    <AlertTriangle size={14} className="mt-px shrink-0" /><span className="min-w-0 flex-1">{montage.error}</span>
    <button type="button" onClick={() => { montage.dismissError(); montage.refresh(); }} className="shrink-0 rounded-md border border-amber-300/30 px-2 py-0.5 text-[11.5px] hover:bg-amber-500/10">{t(language, 'montage.retry')}</button>
  </div>;
  return <p className="flex items-center gap-2 py-10 text-gray-500"><Loader2 size={14} className="cf-spin" />{t(language, 'montage.loading')}</p>;
}

function EmptyState({ language, title, body, action, onAction }: { language: FactoryLanguage; title: MessageKey; body: MessageKey; action: MessageKey; onAction: () => void }) {
  return <div className="grid min-h-[300px] place-items-center rounded-2xl border border-dashed border-white/[0.09] bg-[#0f141b] p-8 text-center">
    <div className="max-w-[420px]">
      <h2 className="text-[15px] font-bold text-white">{t(language, title)}</h2>
      <p className="mt-1.5 text-[12px] leading-relaxed text-gray-400">{t(language, body)}</p>
      <button type="button" onClick={onAction} className="mt-4 rounded-lg border border-violet-400/25 bg-violet-500/10 px-3 py-1.5 text-[12px] text-violet-200 hover:bg-violet-500/20">{t(language, action)}</button>
    </div>
  </div>;
}
export { EmptyState as MontageEmptyState };

function RenderCard({ language, montage, onGoDone }: { language: FactoryLanguage; montage: MontageController; onGoDone: () => void }) {
  const job = montage.view!.job!;
  const stage = STAGE_KEYS.has(job.progress.stage) ? t(language, `montage.stage.${job.progress.stage}` as MessageKey) : job.progress.stage;
  const kind = `${t(language, job.quality === 'final' ? 'montage.render.final' : 'montage.render.draft')}${job.source === 'studio' ? ` · ${t(language, 'montage.render.studioSource')}` : ''}`;
  return <section className={`${CARD_CLASS} p-4`} aria-live="polite">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-[13px] font-semibold text-white">{t(language, 'montage.render.title')} <Badge tone={job.quality === 'final' ? 'free' : 'still'}>{kind}</Badge></h3>
      {job.state === 'running' && <button type="button" className={BUTTON_LINE} onClick={() => void montage.cancelRender()}><Square size={12} />{t(language, 'montage.render.stop')}</button>}
      {job.state === 'done' && <button type="button" className={BUTTON_LIME} onClick={onGoDone}>{t(language, 'montage.render.goDone')}<ArrowRight size={14} /></button>}
    </div>
    {job.state === 'running' && <>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-800" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress.pct)}>
        <div className="cf-motion-safe h-full rounded-full bg-violet-400 transition-[width] duration-300" style={{ width: `${Math.max(2, job.progress.pct)}%` }} />
      </div>
      <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-gray-400"><Loader2 size={11} className="cf-spin" />{t(language, 'montage.render.stage', { stage, pct: Math.round(job.progress.pct) })}</p>
    </>}
    {job.state === 'done' && <p className="mt-1.5 text-[11.5px] text-emerald-300">{t(language, 'montage.render.done')}</p>}
    {(job.state === 'failed' || job.state === 'cancelled') && job.error && <p className="mt-1.5 text-[11.5px] text-amber-300">{job.state === 'failed' ? `${t(language, 'montage.render.failed')}: ` : ''}{job.error[language]}</p>}
  </section>;
}

/** Proportional lanes (picture, text, subtitles, sfx) like the mockup's timeline; a click opens the scene row. */
function Lanes({ language, view, selected, onSelect }: { language: FactoryLanguage; view: MontageView; selected: string | null; onSelect: (id: string) => void }) {
  const total = Math.max(0.1, view.durationSec);
  const lane = (label: MessageKey, render: (scene: MontageSceneView) => React.ReactNode) => <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2">
    <span className="text-[10.5px] text-gray-500">{t(language, label)}</span>
    <div className="relative flex h-4 gap-[2px]">{view.scenes.map(scene => <button key={scene.sceneId} type="button" onClick={() => onSelect(scene.sceneId)} title={`${scene.sceneId} · ${formatSeconds(language, scene.durationSec)}`}
      style={{ flex: `${scene.durationSec / total} 0 0` }} className={`h-full min-w-[3px] rounded-[3px] ${selected === scene.sceneId ? 'ring-1 ring-lime-300' : ''}`}>{render(scene)}</button>)}</div>
  </div>;
  return <section className={`${CARD_CLASS} space-y-1.5 p-4`} aria-label={t(language, 'montage.lanes')}>
    <div className="flex justify-between text-[11px] text-gray-500"><span className="font-semibold uppercase tracking-[0.06em]">{t(language, 'montage.lanes')}</span><span className="tabular-nums">{formatSeconds(language, view.durationSec)}</span></div>
    {lane('montage.lane.picture', scene => <span className={`block h-full rounded-[3px] ${!scene.hasMedia ? 'bg-[repeating-linear-gradient(45deg,#1f2937_0_4px,#111827_4px_8px)]' : scene.kind === 'video' ? 'bg-cyan-500/40' : 'bg-violet-500/30'}`} />)}
    {lane('montage.lane.captions', scene => <span className={`block h-full rounded-[3px] ${scene.caption ? 'bg-fuchsia-400/40' : 'bg-transparent'}`} />)}
    {lane('montage.lane.subtitles', scene => <span className={`block h-full rounded-[3px] ${scene.subtitle ? 'bg-emerald-300/30' : 'bg-transparent'}`} />)}
    <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2">
      <span className="text-[10.5px] text-gray-500">{t(language, 'montage.lane.sfx')}</span>
      <div className="relative h-4">{view.cues.filter(cue => cue.kind === 'sfx').map((cue, i) => <span key={i} className="absolute top-0 h-full w-[3px] rounded bg-amber-300/80" style={{ left: `${(cue.startSec / total) * 100}%` }} />)}</div>
    </div>
  </section>;
}

interface SceneRowProps {
  language: FactoryLanguage; scene: MontageSceneView; index: number; count: number; open: boolean; edits: MontageEdits;
  onToggle: () => void; onMove: (delta: -1 | 1) => void;
  onEdit: (patch: Parameters<typeof setSceneEdit>[2]) => void; onReset: () => void;
}

function SceneRow({ language, scene, index, count, open, edits, onToggle, onMove, onEdit, onReset }: SceneRowProps) {
  const motions = MONTAGE_MOTIONS.filter(motion => scene.kind === 'still' || !isStillOnlyMotion(motion));
  const durationMax = scene.kind === 'video' && scene.clipSec != null ? round1(scene.clipSec - scene.trimStartSec) : DURATION_LIMITS.max;
  const setDuration = (value: number) => { if (Number.isFinite(value)) onEdit({ durationSec: Math.min(durationMax, Math.max(DURATION_LIMITS.min, round1(value))) }); };
  const textEditor = (key: 'caption' | 'subtitle', on: boolean) => {
    const value = scene[key];
    const edited = edits.scenes[scene.sceneId]?.[key];
    const position: TextPosition = (edited ?? value)?.position ?? (key === 'caption' ? 'top' : 'bottom');
    return <div className="space-y-1.5">
      <div className={LABEL_CLASS}>{t(language, key === 'caption' ? 'montage.caption' : 'montage.subtitle')}</div>
      {on ? <>
        <input className={FIELD_CLASS} value={edited === null ? '' : (edited?.text ?? value?.text ?? '')} placeholder={t(language, 'montage.textPlaceholder')} maxLength={160}
          onChange={event => onEdit({ [key]: { text: event.target.value, position } })} />
        <Segmented size="sm" label={t(language, key === 'caption' ? 'montage.caption' : 'montage.subtitle')} value={position}
          options={TEXT_POSITIONS.map(p => ({ value: p, label: t(language, `montage.position.${p}` as MessageKey) }))}
          onChange={p => onEdit({ [key]: { text: edited === null ? '' : (edited?.text ?? value?.text ?? ''), position: p } })} />
      </> : <p className="text-[11px] text-gray-500">{t(language, 'montage.textOff')}</p>}
    </div>;
  };
  return <li className={`rounded-xl border ${open ? 'border-violet-400/30 bg-violet-500/[0.04]' : 'border-white/[0.06] bg-black/10'}`}>
    <div className="flex flex-wrap items-center gap-2 px-2.5 py-2">
      <div className="flex flex-col gap-0.5">
        <button type="button" className={ICON_BUTTON} disabled={index === 0} aria-label={t(language, 'montage.moveUp', { scene: scene.sceneId })} title={index === 0 ? t(language, 'montage.firstScene') : t(language, 'montage.moveUp', { scene: scene.sceneId })} onClick={() => onMove(-1)}><ArrowUp size={12} /></button>
        <button type="button" className={ICON_BUTTON} disabled={index === count - 1} aria-label={t(language, 'montage.moveDown', { scene: scene.sceneId })} title={index === count - 1 ? t(language, 'montage.lastScene') : t(language, 'montage.moveDown', { scene: scene.sceneId })} onClick={() => onMove(1)}><ArrowDown size={12} /></button>
      </div>
      <button type="button" onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-2.5 text-left" aria-expanded={open}>
        <span className="relative h-12 w-[27px] shrink-0 overflow-hidden rounded-md border border-white/10 bg-[repeating-linear-gradient(45deg,#1f2937_0_4px,#111827_4px_8px)]">
          {scene.thumbUrl && <img src={scene.thumbUrl} alt="" className="h-full w-full object-cover" loading="lazy" />}
        </span>
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold text-gray-100">
            <span className="tabular-nums text-gray-500">{index + 1}.</span>{scene.sceneId}
            <Badge tone={scene.kind === 'video' ? 'video' : 'still'}>{scene.kind === 'video' ? t(language, 'montage.video') : t(language, scene.wantsVideo ? 'montage.clipMissing' : 'montage.still')}</Badge>
            {!scene.hasMedia && <Badge tone="warn">{t(language, 'montage.placeholder')}</Badge>}
            {scene.edited && <Badge tone="info">{t(language, 'montage.edited')}</Badge>}
          </span>
          <span className="block truncate text-[11px] text-gray-500">{formatSeconds(language, scene.startSec)} · {scene.beat}</span>
        </span>
      </button>
      <label className="flex items-center gap-1 text-[11px] text-gray-500">{t(language, 'montage.duration')}
        <input type="number" className={`${SELECT_CLASS} w-[64px] tabular-nums`} min={DURATION_LIMITS.min} max={durationMax} step={DURATION_LIMITS.step} value={scene.durationSec}
          onChange={event => setDuration(Number(event.target.value))} />
      </label>
      <label className="flex items-center gap-1 text-[11px] text-gray-500"><span className="sr-only">{t(language, 'montage.motion')}</span>
        <select className={SELECT_CLASS} value={scene.motion} title={scene.kind === 'video' ? t(language, 'montage.motionClip') : t(language, 'montage.motion')} onChange={event => onEdit({ motion: event.target.value as MontageSceneView['motion'] })}>
          {motions.map(motion => <option key={motion} value={motion}>{t(language, `montage.motion.${motion}` as MessageKey)}</option>)}
        </select>
      </label>
      {index === 0
        ? <span className="text-[10.5px] text-gray-600">{t(language, 'montage.firstTransition')}</span>
        : <label className="flex items-center gap-1 text-[11px] text-gray-500"><span className="sr-only">{t(language, 'montage.transition')}</span>
          <select className={SELECT_CLASS} value={scene.transition} title={t(language, 'montage.transition')} onChange={event => onEdit({ transition: event.target.value as MontageSceneView['transition'] })}>
            {MONTAGE_TRANSITIONS.map(transition => <option key={transition} value={transition}>{t(language, `montage.transition.${transition}` as MessageKey)}</option>)}
          </select>
        </label>}
    </div>
    {open && <div className="grid gap-3 border-t border-white/[0.06] px-3 py-3 md:grid-cols-2">
      {textEditor('caption', edits.captions)}
      {textEditor('subtitle', edits.subtitles)}
      {scene.kind === 'video' && scene.clipSec != null && <label className="block text-[11.5px] text-gray-400">
        <span className={LABEL_CLASS}>{t(language, 'montage.trim')}</span>
        <input type="range" min={TRIM_LIMITS.min} max={Math.max(0, round1(scene.clipSec - DURATION_LIMITS.min))} step={TRIM_LIMITS.step} value={scene.trimStartSec}
          onChange={event => onEdit({ trimStartSec: Number(event.target.value) })} className="w-full accent-cyan-400" />
        <span className="text-[10.5px] text-gray-500">{formatSeconds(language, scene.trimStartSec)} · {t(language, 'montage.trimHint', { clip: scene.clipSec })}</span>
      </label>}
      <div className="flex items-end justify-end md:col-span-2">
        <button type="button" onClick={onReset} disabled={!edits.scenes[scene.sceneId]} title={edits.scenes[scene.sceneId] ? undefined : t(language, 'montage.saved')}
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-gray-400 hover:bg-white/5 disabled:hidden"><RotateCcw size={11} />{t(language, 'montage.resetScene')}</button>
      </div>
    </div>}
  </li>;
}

function StudioCard({ language, montage }: { language: FactoryLanguage; montage: MontageController }) {
  const view = montage.view!;
  const studio = view.studio;
  const rendering = view.job?.state === 'running';
  const studioRenderBlocker = !studio.projectReady ? t(language, 'montage.studio.notComposed') : rendering ? t(language, 'montage.blocker.rendering') : !view.runtime.ready ? t(language, 'montage.blocker.runtime_missing') : null;
  return <section className={`${CARD_CLASS} space-y-2.5 p-4`}>
    <div className="flex items-center justify-between gap-2">
      <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-white"><Wand2 size={14} className="text-violet-300" />{t(language, 'montage.studio.title')}</h3>
      {studio.edited && <Badge tone="info">{t(language, 'montage.studio.edited')}</Badge>}
    </div>
    <p className="text-[11.5px] leading-relaxed text-gray-400">{t(language, 'montage.studio.body')}</p>
    {studio.appInstalled
      ? <button type="button" className={BUTTON_LINE} onClick={() => void montage.studio(false)}><ExternalLink size={13} />{t(language, studio.projectReady ? 'montage.studio.reopen' : 'montage.studio.open')}</button>
      : <>
        <button type="button" className={BUTTON_LINE} disabled aria-describedby="cf-studio-missing"><ExternalLink size={13} />{t(language, 'montage.studio.open')}</button>
        {/* The reason is the fix: the https link opens in the browser (the shell hands https links to macOS). */}
        <a id="cf-studio-missing" href={studio.downloadUrl} target="_blank" rel="noreferrer" className="block text-[11px] text-violet-300 underline decoration-violet-400/40 underline-offset-2 hover:text-violet-200">{t(language, 'montage.studio.missing')}</a>
      </>}
    <p className="text-[10.5px] leading-snug text-gray-500">{t(language, 'montage.studio.readBack')}</p>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={BUTTON_LINE} disabled={!!studioRenderBlocker} onClick={() => void montage.render('final', 'studio')}>{t(language, 'montage.studio.render')}</button>
      {studio.projectReady && studio.appInstalled && <button type="button" className="text-[11px] text-gray-400 underline decoration-white/20 underline-offset-2 hover:text-gray-200"
        onClick={() => { if (window.confirm(t(language, 'montage.studio.resetConfirm'))) void montage.studio(true); }}>{t(language, 'montage.studio.reset')}</button>}
    </div>
    {studioRenderBlocker && <BlockerHint text={studioRenderBlocker} onFix={!studio.projectReady && studio.appInstalled ? () => void montage.studio(false) : null} />}
  </section>;
}

interface CriticCardProps { language: FactoryLanguage; montage: MontageController; confirmGemini: boolean; setConfirmGemini: (value: boolean) => void; onSelectScene: (id: string) => void }

function CriticCard({ language, montage, confirmGemini, setConfirmGemini, onSelectScene }: CriticCardProps) {
  const view = montage.view!;
  const job = view.critiqueJob;
  const running = job?.state === 'running';
  const critique = view.critique;
  const price = formatUsd(language, view.critic.geminiEstimateUsd);
  const geminiBlocker = running ? t(language, 'montage.critic.busy') : !view.critic.gemini ? t(language, 'montage.critic.noGemini') : null;
  const claudeBlocker = running ? t(language, 'montage.critic.busy') : !view.critic.claude ? t(language, 'montage.critic.noClaude') : null;
  return <section className={`${CARD_CLASS} space-y-2.5 p-4`}>
    <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-white"><MessageSquareText size={14} className="text-violet-300" />{t(language, 'montage.critic.title')}</h3>
    <p className="text-[11.5px] leading-relaxed text-gray-400">{t(language, 'montage.critic.body')}</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={BUTTON_LINE} disabled={!!claudeBlocker} title={claudeBlocker ?? undefined} onClick={() => { setConfirmGemini(false); void montage.critique('claude', null); }}>
        {t(language, 'montage.critic.claude')}<Badge tone="free">{t(language, 'montage.critic.free')}</Badge>
      </button>
      <button type="button" className={BUTTON_LINE} disabled={!!geminiBlocker} title={geminiBlocker ?? undefined} onClick={() => setConfirmGemini(true)}>
        {t(language, 'montage.critic.gemini')}<Badge tone="warn">{t(language, 'montage.critic.paid', { price })}</Badge>
      </button>
    </div>
    {claudeBlocker && !running && <BlockerHint text={claudeBlocker} />}
    {geminiBlocker && !running && <BlockerHint text={geminiBlocker} onFix={!view.critic.gemini ? () => postNativeAction('keys') : null} />}
    {confirmGemini && !geminiBlocker && <div role="alertdialog" aria-label={t(language, 'montage.critic.gemini')} className="rounded-xl border border-amber-400/25 bg-amber-500/[0.07] p-3 text-[11.5px] text-amber-100">
      <p>{t(language, 'montage.critic.confirm', { price })}</p>
      <div className="mt-2 flex gap-2">
        <button type="button" className="rounded-lg bg-amber-300 px-3 py-1.5 text-[11.5px] font-bold text-gray-900 hover:bg-amber-200" onClick={() => { setConfirmGemini(false); void montage.critique('gemini', view.critic.geminiEstimateUsd); }}>{t(language, 'montage.critic.confirmRun', { price })}</button>
        <button type="button" className="rounded-lg border border-white/10 px-3 py-1.5 text-[11.5px] text-gray-300 hover:bg-white/5" onClick={() => setConfirmGemini(false)}>{t(language, 'montage.critic.cancel')}</button>
      </div>
    </div>}
    {running && <p className="flex items-center gap-2 text-[11.5px] text-gray-300"><Loader2 size={12} className="cf-spin" />{t(language, 'montage.critic.running')}
      <button type="button" className="rounded px-1.5 text-[11px] text-violet-300 hover:bg-white/5" onClick={() => void montage.cancelCritique()}>{t(language, 'montage.critic.stop')}</button></p>}
    {job && job.state !== 'running' && job.error && <p className="text-[11px] text-amber-300">{job.error[language]}</p>}
    {critique && <div className="space-y-1.5 border-t border-white/[0.06] pt-2.5">
      <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-gray-500">
        <Badge tone={critique.provider === 'claude' ? 'free' : 'warn'}>{critique.provider}</Badge>
        {critique.revision !== view.revision && <Badge tone="soon">{t(language, 'montage.critic.stale')}</Badge>}
        {critique.costUsd != null && critique.costUsd > 0 && <span>{t(language, 'montage.critic.cost', { price: formatUsd(language, critique.costUsd) })}</span>}
      </p>
      <p className="text-[12px] leading-relaxed text-gray-200">{critique.summary}</p>
      {critique.findings.length === 0 ? <p className="text-[11px] text-gray-500">{t(language, 'montage.critic.empty')}</p>
        : <ul className="space-y-1.5">{critique.findings.map((finding, i) => <li key={i} className="rounded-lg border border-white/[0.06] bg-black/15 px-2.5 py-1.5 text-[11.5px]">
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge tone={finding.severity === 'high' ? 'warn' : finding.severity === 'medium' ? 'info' : 'still'}>{t(language, `montage.severity.${finding.severity}` as MessageKey)}</Badge>
            {finding.sceneId && <button type="button" className="rounded px-1 text-[11px] font-semibold text-violet-300 hover:bg-white/5" onClick={() => onSelectScene(finding.sceneId!)}>{finding.sceneId}</button>}
            <span className="text-gray-200">{finding.note}</span>
          </span>
          <span className="mt-0.5 block text-gray-400">→ {finding.suggestion}</span>
        </li>)}</ul>}
    </div>}
  </section>;
}
