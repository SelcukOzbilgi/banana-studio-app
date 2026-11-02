import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Clapperboard, Film, Image as ImageIcon, Pause, Play, RefreshCw, Scissors, ShoppingCart, X } from 'lucide-react';
import { postNativeAction } from '../../../desktop/shared/nativeBridge';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { formatSeconds, formatUsd, t, type MessageKey } from '../../lib/contentFactory/i18n';
import { parkedVideoScenes, setSceneKind, setScenePrompt, type EpisodePlan, type PlanScene } from '../../lib/contentFactory/planReview';
import {
  firstFrameState, isBusy, itemById, itemState, itemsOfKind, latestAttempt, paidClipUsd, phaseProgress, shownAttempt, videoBlocker,
  type ClipRequest, type ProductionItem,
} from '../../lib/contentFactory/production';
import { clipTiming, trimProblem, type ClipTrim } from '../../lib/contentFactory/mix';
import { Badge, BlockerHint, CARD_CLASS, FIELD_CLASS, LABEL_CLASS } from './ui';
import { ItemStatus, Thumb, VersionStrip } from './FramesStep';
import { retryItem, type CartController, type ProductionController } from './useProduction';
import type { MixController } from './useMix';

/** A scene whose clip holds money (finished, running or approved) asks before it becomes a still; the clip is kept, not deleted. */
export function confirmToStill(language: FactoryLanguage, usd: number | null): boolean {
  if (usd == null) return true;
  return window.confirm(t(language, 'video.toStillConfirm', { usd: formatUsd(language, usd) }));
}

interface VideoStepProps {
  language: FactoryLanguage;
  projectId: string | null;
  plan: EpisodePlan | null;
  /** The format's still motions (switching a scene back to still picks one). */
  motions: readonly string[];
  production: ProductionController;
  cart: CartController;
  mix: MixController;
  onEditPlan: (change: (plan: EpisodePlan) => EpisodePlan) => void;
  onGoPlan: () => void;
  onGoFrames: () => void;
}

/** Fork: step 4 "Video" (10 §2.4, §3): one clip per video scene through the app's
 * Wiro Seedance route, from the approved still. Clips are paid: they go through
 * the cart and its approval dialog like the stills. Trim, play and "back to
 * still" are free. */
export function VideoStep({ language, projectId, plan, motions, production, cart, mix, onEditPlan, onGoPlan, onGoFrames }: VideoStepProps) {
  const view = production.view;
  const mode = view?.paymentMode ?? 'cart';
  const scenes = plan?.scenes.filter(scene => scene.kind === 'video') ?? [];
  // Scenes switched to still keep their motion prompt (and any clip): listed below for "back to video", which costs nothing.
  const parked = parkedVideoScenes(plan);
  const progress = phaseProgress(view, 'video');
  const videoExtras = [...cart.extras.keys()].filter(id => id.startsWith('video:'));
  const blocker = videoBlocker(view, !!plan, scenes.length, mode === 'cart' ? videoExtras.length : 0);
  const blockerFix = blocker === 'no_plan' || blocker === 'no_video_scenes' ? onGoPlan : blocker === 'no_wiro' ? () => postNativeAction('keys') : null;
  const paused = itemsOfKind(view, 'video').filter(item => latestAttempt(item)?.status === 'paused_budget');
  const pausedTotal = paused.reduce((sum, item) => sum + (latestAttempt(item)?.estimateUsd ?? 0), 0);

  if (!plan) return <Empty language={language} title="video.noPlanTitle" body="video.noPlanBody" action="frames.goPlan" onAction={onGoPlan} />;

  const openCart = () => void cart.open({ phases: ['video'], items: mode === 'cart' ? videoExtras : [] });
  const request = (item: ProductionItem | undefined, prompt: string | null) => {
    if (!item) return;
    // Sepet: no prompt snapshot; the approval reads the plan's prompt as it is then (a later edit is never dropped).
    if (mode === 'cart') { if (cart.extras.has(item.id)) cart.removeExtra(item.id); else cart.addExtra(item.id, null); return; }
    if (prompt) cart.addExtra(item.id, prompt);
    void cart.open({ items: [item.id], phases: [] });
  };

  return <div className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-[17px] font-bold tracking-tight text-white">{t(language, 'video.title')}</h2>
        <p className="mt-1 max-w-[640px] text-[12px] leading-relaxed text-gray-400">{t(language, 'video.lead')}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px] text-gray-500">
          <span className="tabular-nums">{t(language, 'video.progress', { done: progress.done, total: scenes.length })}</span>
          <Badge tone="info">{t(language, mode === 'cart' ? 'frames.mode.cart' : 'frames.mode.stepwise')}</Badge>
          {scenes.length === 0 && <Badge tone="still">{t(language, 'video.slideshow')}</Badge>}
        </p>
      </div>
      <div className="flex flex-col items-end gap-1.5">
        <button type="button" onClick={openCart} disabled={!!blocker} title={blocker ? t(language, `video.blocker.${blocker}` as MessageKey) : undefined}
          className="flex h-10 items-center gap-1.5 rounded-xl bg-lime-300 px-4 text-[12.5px] font-bold text-gray-900 hover:bg-lime-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime-200/60 disabled:cursor-not-allowed disabled:bg-gray-800/80 disabled:text-gray-500">
          <ShoppingCart size={15} />{t(language, 'video.approve')}
        </button>
        {blocker && <BlockerHint text={t(language, `video.blocker.${blocker}` as MessageKey)} onFix={blockerFix} />}
      </div>
    </header>

    {(production.error || mix.error) && <p role="alert" className="flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-200"><AlertTriangle size={13} />{production.error ?? mix.error}
      <button type="button" onClick={() => { production.refresh(); mix.refresh(); }} className="ml-auto flex items-center gap-1 text-violet-300 hover:text-violet-200"><RefreshCw size={11} />{t(language, 'preview.retry')}</button></p>}
    {production.notice && <p role="status" className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[11.5px] text-gray-300">{production.notice}
      <button type="button" onClick={production.dismissNotice} aria-label={t(language, 'frames.close')} className="ml-auto text-gray-500 hover:text-gray-200"><X size={12} /></button></p>}
    {paused.length > 0 && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-200">
      <AlertTriangle size={13} />{t(language, 'cart.resumeBody', { count: paused.length })}
      <button type="button" onClick={() => cart.openResume(paused.map(item => item.id), Math.round(pausedTotal * 10000) / 10000)} className="ml-auto rounded-md border border-amber-300/30 px-2 py-0.5 hover:bg-amber-500/10">{t(language, 'cart.resume', { total: formatUsd(language, pausedTotal) })}</button>
    </div>}

    {scenes.length === 0
      ? <Empty language={language} title="video.noScenesTitle" body="video.noScenesBody" action="video.goPlan" onAction={onGoPlan} />
      : <ul className="space-y-3">{scenes.map(scene => <li key={scene.id}>
        <ClipCard language={language} scene={scene} item={itemById(view, `video:${scene.id}`)} request={view?.clips?.[scene.id] ?? null}
          frame={firstFrameState(view, scene.id)} mode={mode} inCart={cart.extras.has(`video:${scene.id}`)} unitUsd={view?.unitPrices.video ?? null}
          production={production} trim={mix.view?.clips[scene.id] ?? null} mixReady={!!mix.view}
          onTrim={value => void mix.change(value ? { op: 'clip', sceneId: scene.id, inSec: value.inSec, outSec: value.outSec } : { op: 'clearClip', sceneId: scene.id })}
          onPrompt={value => onEditPlan(p => setScenePrompt(p, scene.id, 'videoPrompt', value))}
          onToStill={() => { if (confirmToStill(language, paidClipUsd(itemById(view, `video:${scene.id}`)))) onEditPlan(p => setSceneKind(p, scene.id, 'still', { motions })); }}
          onRequest={prompt => request(itemById(view, `video:${scene.id}`), prompt)}
          onRetry={() => { if (projectId) void retryItem(projectId, `video:${scene.id}`, language, cart, production); }}
          onResume={() => { const item = itemById(view, `video:${scene.id}`); if (item) cart.openResume([item.id], latestAttempt(item)?.estimateUsd ?? 0); }}
          onGoFrames={onGoFrames} />
      </li>)}</ul>}

    {parked.length > 0 && <details className="rounded-xl border border-white/[0.07] bg-black/15 px-3 py-2">
      <summary className="cursor-pointer text-[12px] text-gray-300 hover:text-white">{t(language, 'video.parked.title', { count: parked.length })}</summary>
      <p className="mt-1 text-[11px] text-gray-500">{t(language, 'video.parked.lead')}</p>
      <ul className="mt-2 space-y-1.5">{parked.map(scene => <li key={scene.id} className="flex flex-wrap items-center gap-2 text-[11.5px] text-gray-300">
        <span className="font-mono text-gray-400">{scene.id}</span><span className="min-w-0 flex-1 truncate">{scene.beat}</span>
        <button type="button" onClick={() => onEditPlan(p => setSceneKind(p, scene.id, 'video', { motions }))}
          className="flex h-7 items-center gap-1 rounded-lg border border-cyan-400/30 px-2 text-[11px] text-cyan-200 hover:bg-cyan-500/10"><Film size={11} />{t(language, 'video.parked.back')}</button>
      </li>)}</ul>
    </details>}

    <footer className="space-y-1 border-t border-white/[0.07] pt-3 text-[11px] text-gray-500">
      <p>{t(language, 'video.footerPrice')}</p>
      <p>{t(language, 'video.footerCancel')}</p>
    </footer>
  </div>;
}

function Empty({ language, title, body, action, onAction }: { language: FactoryLanguage; title: MessageKey; body: MessageKey; action: MessageKey; onAction: () => void }) {
  return <div className="grid min-h-[240px] place-items-center rounded-2xl border border-dashed border-white/[0.09] bg-[#0f141b] p-8 text-center">
    <div className="max-w-[440px]">
      <Clapperboard size={20} className="mx-auto mb-2 text-cyan-300/70" />
      <h2 className="text-[15px] font-bold text-white">{t(language, title)}</h2>
      <p className="mt-1.5 text-[12px] leading-relaxed text-gray-400">{t(language, body)}</p>
      <button type="button" onClick={onAction} className="mt-4 rounded-lg border border-violet-400/25 bg-violet-500/10 px-3 py-1.5 text-[12px] text-violet-200 hover:bg-violet-500/20">{t(language, action)}</button>
    </div>
  </div>;
}

interface ClipCardProps {
  language: FactoryLanguage;
  scene: PlanScene;
  item: ProductionItem | undefined;
  request: ClipRequest | null;
  frame: ReturnType<typeof firstFrameState>;
  mode: 'cart' | 'stepwise';
  inCart: boolean;
  unitUsd: { usd: number; verified: boolean } | null;
  production: ProductionController;
  trim: ClipTrim | null;
  mixReady: boolean;
  onTrim: (value: ClipTrim | null) => void;
  onPrompt: (value: string) => void;
  onToStill: () => void;
  onRequest: (prompt: string | null) => void;
  onRetry: () => void;
  onResume: () => void;
  onGoFrames: () => void;
}

/** The clip inspector of one video scene (mockup screen 4): player, request, versions, trim, actions. */
function ClipCard({ language, scene, item, request, frame, mode, inCart, unitUsd, production, trim, mixReady, onTrim, onPrompt, onToStill, onRequest, onRetry, onResume, onGoFrames }: ClipCardProps) {
  const state = itemState(item);
  const shown = shownAttempt(item);
  const latest = latestAttempt(item);
  const busy = isBusy(item);
  const clipUrl = shown?.asset?.mediaType === 'video' ? shown.asset.url : null;
  const seconds = request?.durationSec ?? 5;
  const price = unitUsd ? `${unitUsd.verified ? '' : '≈ '}${formatUsd(language, Math.round(unitUsd.usd * (seconds / 5) * 10000) / 10000)}` : '';
  const button = 'flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] disabled:cursor-not-allowed disabled:opacity-50';
  // Paid actions start from the approved still; without it the reason links to Kareler.
  const frameReason = frame.ready ? null : t(language, frame.reason === 'no_still' ? 'video.frame.no_still' : 'video.frame.not_approved');
  const generateLabel = mode === 'cart' && inCart ? t(language, 'frames.inCart') : mode === 'cart' ? t(language, 'frames.addToCart', { price }) : t(language, shown ? 'video.regenerate' : 'video.generate', { price });

  return <article className={`${CARD_CLASS} grid gap-3 p-3 sm:grid-cols-[170px_minmax(0,1fr)]`} aria-label={scene.id}>
    <div className="space-y-1.5">
      {clipUrl ? <ClipPlayer url={clipUrl} poster={frame.url} trim={trim} sceneSec={scene.durationSec} clipSec={seconds} language={language} />
        : <Thumb url={frame.url} state={state} ratio="9 / 16" language={language} />}
      <p className="text-[10.5px] text-gray-500">{frame.n != null ? t(language, 'video.frame.label', { scene: scene.id, n: frame.n }) : t(language, 'video.frame.none')}
        {frame.ready ? <span className="text-emerald-300"> ✓</span> : <BlockerHint text={frameReason} onFix={onGoFrames} className="ml-1" />}</p>
    </div>
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-white"><Badge tone="video">{t(language, 'frames.video')}</Badge><span className="font-mono text-gray-400">{scene.id}</span> · <span className="truncate">{scene.beat}</span></h4>
          <p className="mt-0.5 text-[10.5px] text-gray-500">{t(language, 'video.model', { seconds: formatSeconds(language, seconds), scene: formatSeconds(language, scene.durationSec), aspect: request?.aspectRatio ?? '9:16', quality: request?.quality ?? '720p' })}</p>
        </div>
        <span className={`text-[10.5px] ${state === 'done' ? 'text-emerald-300' : state === 'failed' ? 'text-red-300' : 'text-gray-400'}`}>{t(language, `frames.state.${state}` as MessageKey)}</span>
      </div>
      <ItemStatus language={language} item={item} />
      <VersionStrip language={language} item={item} production={production} />
      <label className="block"><span className="mb-1 block text-[10.5px] text-gray-500">{t(language, 'video.promptLabel')}</span>
        <textarea value={scene.videoPrompt ?? ''} onChange={event => onPrompt(event.target.value)} rows={3} className={`${FIELD_CLASS} text-[11.5px]`} /></label>
      <details className="text-[10.5px] text-gray-500">
        <summary className="cursor-pointer hover:text-gray-300">{t(language, 'video.fullPrompt')}</summary>
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-white/[0.06] bg-black/30 p-2 font-mono text-[10.5px] text-gray-400">{latest?.fullPrompt ?? request?.prompt ?? ''}</pre>
        {request && <pre className="mt-1 overflow-auto rounded-lg border border-white/[0.06] bg-black/30 p-2 font-mono text-[10px] text-gray-500">{JSON.stringify({ model: request.slug, inputImage: frame.n != null ? `${scene.id} v${frame.n}` : null, duration: request.durationSec, ratio: request.aspectRatio, resolution: request.quality, generateAudio: request.generateAudio }, null, 1)}</pre>}
      </details>
      {clipUrl && <TrimControls language={language} trim={trim} sceneSec={scene.durationSec} clipSec={seconds} disabled={!mixReady} onSave={onTrim} />}
      <div className="flex flex-wrap items-center gap-1.5">
        {latest?.status === 'paused_budget' && <button type="button" onClick={onResume} className={`${button} border-amber-300/30 text-amber-200 hover:bg-amber-500/10`}>{t(language, 'cart.resume', { total: formatUsd(language, latest.estimateUsd) })}</button>}
        {busy && <button type="button" onClick={() => item && void production.cancel(item.id)} className={`${button} border-white/10 text-gray-300 hover:bg-white/[0.05]`}><X size={11} />{t(language, 'frames.cancel')}</button>}
        {state === 'failed' && <button type="button" onClick={onRetry} className={`${button} border-violet-400/30 text-violet-200 hover:bg-violet-500/10`}><RefreshCw size={11} />{t(language, 'frames.retry')}</button>}
        {!busy && state !== 'failed' && (frame.ready || inCart
          ? <button type="button" onClick={() => onRequest(scene.videoPrompt)} className={`${button} ${inCart ? 'border-lime-300/40 bg-lime-300/10 text-lime-200' : 'border-violet-400/30 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20'}`}>
            {inCart ? <ShoppingCart size={11} /> : <RefreshCw size={11} />}{generateLabel}
          </button>
          // Sepet: an unapproved still may still be added (the clip waits for the still); Adım adım needs it now.
          : mode === 'cart' && frame.reason === 'not_approved'
            ? <button type="button" onClick={() => onRequest(scene.videoPrompt)} className={`${button} border-violet-400/30 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20`}><ShoppingCart size={11} />{generateLabel}</button>
            : <BlockerHint text={frameReason} onFix={onGoFrames} />)}
        <button type="button" onClick={onToStill} disabled={busy} title={busy ? t(language, 'video.toStillBusy') : undefined}
          className={`${button} border-white/10 text-gray-300 hover:bg-white/[0.05]`}><ImageIcon size={11} />{t(language, 'video.toStill')}</button>
        {busy && <span className="text-[10.5px] text-gray-500">{t(language, 'video.toStillBusy')}</span>}
      </div>
    </div>
  </article>;
}

/** Plays the clip; with a trim it loops the trimmed part at the speed the montage uses. */
function ClipPlayer({ url, poster, trim, sceneSec, clipSec, language }: { url: string; poster: string | null; trim: ClipTrim | null; sceneSec: number; clipSec: number; language: FactoryLanguage }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const timing = clipTiming(trim, sceneSec, clipSec);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.playbackRate = timing.playbackRate;
    const loop = () => { if (trim && video.currentTime >= timing.outSec) video.currentTime = timing.mediaStartSec; };
    video.addEventListener('timeupdate', loop);
    return () => video.removeEventListener('timeupdate', loop);
  }, [trim, timing.mediaStartSec, timing.outSec, timing.playbackRate]);
  const toggle = () => {
    const video = ref.current;
    if (!video) return;
    if (video.paused) { if (trim && (video.currentTime < timing.mediaStartSec || video.currentTime >= timing.outSec)) video.currentTime = timing.mediaStartSec; void video.play(); }
    else video.pause();
  };
  return <span className="relative block w-full overflow-hidden rounded-lg bg-black" style={{ aspectRatio: '9 / 16' }}>
    <video ref={ref} src={url} poster={poster ?? undefined} playsInline muted loop={!trim} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      className="absolute inset-0 h-full w-full object-cover" />
    <button type="button" onClick={toggle} aria-label={t(language, playing ? 'video.pause' : 'video.play')}
      className="absolute bottom-1.5 left-1.5 grid h-7 w-7 place-items-center rounded-full bg-black/70 text-white hover:bg-black/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime-200/60">
      {playing ? <Pause size={13} /> : <Play size={13} />}
    </button>
  </span>;
}

/** In/out points of the clip that fill the scene (free; saved in the mix, used by the animatic and the montage). */
function TrimControls({ language, trim, sceneSec, clipSec, disabled, onSave }: { language: FactoryLanguage; trim: ClipTrim | null; sceneSec: number; clipSec: number; disabled: boolean; onSave: (value: ClipTrim | null) => void }) {
  const [inSec, setIn] = useState(trim?.inSec ?? 0);
  const [outSec, setOut] = useState<number>(trim?.outSec ?? Math.min(clipSec, (trim?.inSec ?? 0) + sceneSec));
  useEffect(() => { setIn(trim?.inSec ?? 0); setOut(trim?.outSec ?? Math.min(clipSec, (trim?.inSec ?? 0) + sceneSec)); }, [trim, clipSec, sceneSec]);
  const problem = trimProblem(inSec, outSec, clipSec);
  const rate = problem ? null : clipTiming({ inSec, outSec }, sceneSec, clipSec).playbackRate;
  const changed = inSec !== (trim?.inSec ?? 0) || outSec !== (trim?.outSec ?? Math.min(clipSec, (trim?.inSec ?? 0) + sceneSec));
  const reason = disabled ? t(language, 'video.trim.loading') : problem ? t(language, `video.trim.${problem}` as MessageKey) : !changed ? t(language, 'video.trim.unchanged') : null;
  const field = 'h-7 w-[72px] rounded-md border border-white/10 bg-black/30 px-1.5 text-right font-mono text-[11px] tabular-nums text-gray-100 outline-none focus:border-violet-400/40';
  return <fieldset className="rounded-lg border border-white/[0.07] bg-black/15 p-2">
    <legend className={`${LABEL_CLASS} flex items-center gap-1 px-1`}><Scissors size={11} />{t(language, 'video.trim.title')}</legend>
    <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-400">
      <label className="flex items-center gap-1">{t(language, 'video.trim.in')}<input type="number" min={0} max={clipSec} step={0.1} value={inSec} onChange={event => setIn(Number(event.target.value))} className={field} /></label>
      <label className="flex items-center gap-1">{t(language, 'video.trim.out')}<input type="number" min={0} max={clipSec} step={0.1} value={outSec} onChange={event => setOut(Number(event.target.value))} className={field} /></label>
      <input type="range" aria-label={t(language, 'video.trim.in')} min={0} max={clipSec} step={0.1} value={inSec} onChange={event => { const next = Number(event.target.value); setIn(next); setOut(Math.min(clipSec, next + sceneSec)); }} className="w-32 accent-lime-300" />
      <span className="tabular-nums">{rate != null ? t(language, 'video.trim.speed', { rate: rate.toFixed(2).replace('.', language === 'tr' ? ',' : '.') }) : ''}</span>
      <button type="button" onClick={() => onSave({ inSec, outSec })} disabled={!!reason} title={reason ?? undefined}
        className="ml-auto h-7 rounded-lg border border-violet-400/30 bg-violet-500/10 px-2 text-violet-200 hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-50">{t(language, 'video.trim.save')}</button>
      {trim && <button type="button" onClick={() => onSave(null)} className="h-7 rounded-lg border border-white/10 px-2 text-gray-300 hover:bg-white/[0.05]">{t(language, 'video.trim.reset')}</button>}
    </div>
    {reason && <p className="mt-1 text-[10.5px] text-gray-500">{reason}</p>}
  </fieldset>;
}
