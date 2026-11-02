import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Copy, FolderOpen, Info, Music, Mic, RefreshCw, ShoppingCart, Sparkles, Upload, Volume2, Waves, X } from 'lucide-react';
import { postNativeAction } from '../../../desktop/shared/nativeBridge';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { formatSeconds, formatUsd, t, type MessageKey } from '../../lib/contentFactory/i18n';
import type { EpisodePlan } from '../../lib/contentFactory/planReview';
import { AUDIO_ACCEPT, gainDb, soundProgress, tracksOfRole, type LibraryFile, type MixTrack, type SettingsPatch, type TrackRole } from '../../lib/contentFactory/mix';
import { audioBlocker, audioToGenerate, isBusy, itemById, itemState, itemsOfKind, latestAttempt, shownAttempt, type ProductionItem } from '../../lib/contentFactory/production';
import { Badge, BlockerHint, CARD_CLASS, LABEL_CLASS } from './ui';
import { ItemStatus } from './FramesStep';
import { retryItem, type CartController, type ProductionController } from './useProduction';
import type { MixController } from './useMix';

interface AudioStepProps {
  language: FactoryLanguage;
  projectId: string | null;
  plan: EpisodePlan | null;
  mix: MixController;
  production: ProductionController;
  cart: CartController;
  onGoPlan: () => void;
}

const ROLE_ICON: Record<TrackRole, React.ReactNode> = { narration: <Mic size={13} />, sfx: <Waves size={13} />, music: <Music size={13} /> };
const priceText = (language: FactoryLanguage, quote: { usd: number | null; verified: boolean } | undefined) =>
  quote?.usd == null ? '' : `${quote.verified ? '' : '≈ '}${formatUsd(language, quote.usd)}`;

/** Fork: step 5 "Ses" (10 §3). Each track is generated on Wiro (Eleven v4
 * narration, Lyria 3 music, Sound Effects v3 cues: paid, through the cart like
 * stills and clips) or is the user's own file, uploaded into the library or
 * picked from it (free). A picked file wins over the generated sound. Volume,
 * ducking and timing per track map onto the HyperFrames timeline audio[]
 * fields; the animatic plays them. */
export function AudioStep({ language, projectId, plan, mix, production, cart, onGoPlan }: AudioStepProps) {
  const view = mix.view;
  const pview = production.view;
  const mode = pview?.paymentMode ?? 'cart';
  const audioExtras = [...cart.extras.keys()].filter(id => id.startsWith('audio:'));
  const toGenerate = audioToGenerate(pview);
  const blocker = audioBlocker(pview, !!plan, mode === 'cart' ? audioExtras.length : 0);
  const blockerFix = blocker === 'no_plan' ? onGoPlan : blocker === 'no_wiro' ? () => postNativeAction('keys') : null;
  const extrasUsd = audioExtras.filter(id => !toGenerate.items.some(item => item.id === id)).reduce((sum, id) => sum + (itemById(pview, id)?.quote?.usd ?? 0), 0);
  const cartTotal = Math.round((toGenerate.totalUsd + extrasUsd) * 10000) / 10000;
  const cartApprox = toGenerate.approximate || audioExtras.some(id => !itemById(pview, id)?.quote?.verified);
  const paused = itemsOfKind(pview, 'audio').filter(item => latestAttempt(item)?.status === 'paused_budget');
  const pausedTotal = paused.reduce((sum, item) => sum + (latestAttempt(item)?.estimateUsd ?? 0), 0);
  const canGenerate = !!pview?.wiroConfigured && !!pview.available.audio;
  const openCart = () => void cart.open({ phases: ['audio'], items: mode === 'cart' ? audioExtras : [] });
  /** Sepet: toggles the track in the cart; Adım adım: opens the dialog for this one track. */
  const request = (item: ProductionItem | undefined) => {
    if (!item) return;
    if (mode === 'cart') { if (cart.extras.has(item.id)) cart.removeExtra(item.id); else cart.addExtra(item.id, null); return; }
    void cart.open({ items: [item.id], phases: [] });
  };
  const uploadRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  if (!plan) return <div className="grid min-h-[240px] place-items-center rounded-2xl border border-dashed border-white/[0.09] bg-[#0f141b] p-8 text-center">
    <div className="max-w-[420px]">
      <h2 className="text-[15px] font-bold text-white">{t(language, 'audio.noPlanTitle')}</h2>
      <p className="mt-1.5 text-[12px] leading-relaxed text-gray-400">{t(language, 'audio.noPlanBody')}</p>
      <button type="button" onClick={onGoPlan} className="mt-4 rounded-lg border border-violet-400/25 bg-violet-500/10 px-3 py-1.5 text-[12px] text-violet-200 hover:bg-violet-500/20">{t(language, 'frames.goPlan')}</button>
    </div>
  </div>;

  const progress = soundProgress(view);
  const files = view?.library.files ?? [];
  const copyFolder = async () => {
    if (!view) return;
    try { await navigator.clipboard.writeText(view.library.folder); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { setCopied(false); }
  };
  const loadingReason = !view ? t(language, mix.error ? 'audio.blocked.error' : 'audio.blocked.loading') : null;

  return <div className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-[17px] font-bold tracking-tight text-white">{t(language, 'audio.title')}</h2>
        <p className="mt-1 max-w-[640px] text-[12px] leading-relaxed text-gray-400">{t(language, 'audio.lead')}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px] text-gray-500">
          <span className="tabular-nums">{t(language, 'audio.progress', { ready: progress.ready, total: progress.total })}</span>
          <Badge tone="info">{t(language, mode === 'cart' ? 'frames.mode.cart' : 'frames.mode.stepwise')}</Badge>
          <Badge tone="free">{t(language, 'audio.uploadFree')}</Badge>
          {view && <Badge tone="info">{t(language, 'audio.lang', { lang: view.language.toUpperCase() })}</Badge>}
        </p>
      </div>
      <div className="flex flex-col items-end gap-1.5">
        <button type="button" onClick={openCart} disabled={!!blocker} title={blocker ? t(language, `audio.blocker.${blocker}` as MessageKey) : undefined}
          className="flex h-10 items-center gap-1.5 rounded-xl bg-lime-300 px-4 text-[12.5px] font-bold text-gray-900 hover:bg-lime-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime-200/60 disabled:cursor-not-allowed disabled:bg-gray-800/80 disabled:text-gray-500">
          <ShoppingCart size={15} />{t(language, 'audio.approve', { total: `${cartApprox ? '≈ ' : ''}${formatUsd(language, cartTotal)}` })}
        </button>
        {blocker && <BlockerHint text={t(language, `audio.blocker.${blocker}` as MessageKey)} onFix={blockerFix} />}
      </div>
    </header>

    {(production.error) && <p role="alert" className="flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-200"><AlertTriangle size={13} />{production.error}
      <button type="button" onClick={production.refresh} className="ml-auto flex items-center gap-1 text-violet-300 hover:text-violet-200"><RefreshCw size={11} />{t(language, 'preview.retry')}</button></p>}
    {production.notice && <p role="status" className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[11.5px] text-gray-300">{production.notice}
      <button type="button" onClick={production.dismissNotice} aria-label={t(language, 'frames.close')} className="ml-auto text-gray-500 hover:text-gray-200"><X size={12} /></button></p>}
    {paused.length > 0 && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-200">
      <AlertTriangle size={13} />{t(language, 'cart.resumeBody', { count: paused.length })}
      <button type="button" onClick={() => cart.openResume(paused.map(item => item.id), Math.round(pausedTotal * 10000) / 10000)} className="ml-auto rounded-md border border-amber-300/30 px-2 py-0.5 hover:bg-amber-500/10">{t(language, 'cart.resume', { total: formatUsd(language, pausedTotal) })}</button>
    </div>}

    {mix.error && <p role="alert" className="flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-200"><AlertTriangle size={13} />{mix.error}
      <button type="button" onClick={mix.refresh} className="ml-auto flex items-center gap-1 text-violet-300 hover:text-violet-200"><RefreshCw size={11} />{t(language, 'preview.retry')}</button>
      <button type="button" onClick={mix.dismissError} aria-label={t(language, 'frames.close')} className="text-amber-300/70 hover:text-amber-100"><X size={12} /></button></p>}

    <p role="note" className="flex items-start gap-2 text-[11.5px] leading-relaxed text-gray-400">
      <Info size={13} className="mt-0.5 shrink-0 text-violet-300" />
      <span><span className="font-semibold text-gray-200">{t(language, 'audio.generationTitle')}</span> {view ? view.generation.reason[language] : t(language, 'audio.generationBody')}</span>
    </p>

    {view && (view.voices?.length ?? 0) > 0 && tracksOfRole(view, 'narration').length > 0 && <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
      <label htmlFor="cf-voice" className="flex items-center gap-1.5 text-gray-300"><Mic size={13} className="text-violet-300" />{t(language, 'audio.voice')}</label>
      <select id="cf-voice" value={view.voice ?? 'brian'} onChange={event => void mix.change({ op: 'voice', voice: event.target.value })}
        className="h-7 rounded-md border border-white/10 bg-black/30 px-1.5 text-[11px] capitalize text-gray-200 outline-none focus:border-violet-400/40">
        {view.voices!.map(voice => <option key={voice} value={voice}>{voice}</option>)}
      </select>
      <span className="text-[10.5px] text-gray-500">{t(language, 'audio.voiceHint')}</span>
    </div>}

    <section aria-labelledby="cf-library" className={`${CARD_CLASS} space-y-2 p-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="cf-library" className={`${LABEL_CLASS} mb-0`}>{t(language, 'audio.library')} · {files.length}</h3>
        <div className="flex items-center gap-1.5">
          <input ref={uploadRef} type="file" accept={AUDIO_ACCEPT} multiple className="hidden" onChange={event => { const list = [...(event.target.files ?? [])]; event.target.value = ''; void mix.upload(list); }} />
          <button type="button" onClick={() => uploadRef.current?.click()} disabled={!!loadingReason || mix.busy} title={loadingReason ?? undefined}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-violet-400/30 bg-violet-500/10 px-2.5 text-[11.5px] text-violet-200 hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-50">
            <Upload size={13} />{t(language, mix.busy ? 'audio.uploading' : 'audio.upload')}
          </button>
          <button type="button" onClick={mix.refresh} className="flex h-8 items-center gap-1 rounded-lg border border-white/10 px-2 text-[11.5px] text-gray-300 hover:bg-white/[0.05]"><RefreshCw size={12} />{t(language, 'audio.rescan')}</button>
        </div>
      </div>
      {loadingReason && <BlockerHint text={loadingReason} onFix={mix.error ? mix.refresh : null} />}
      {view && <p className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-gray-500"><FolderOpen size={12} />{t(language, 'audio.folderHint')}
        <code className="max-w-full truncate rounded bg-black/30 px-1.5 py-0.5 font-mono text-[10px] text-gray-400" title={view.library.folder}>{view.library.folder}</code>
        <button type="button" onClick={() => void copyFolder()} className="flex items-center gap-1 text-violet-300 hover:text-violet-200"><Copy size={11} />{t(language, copied ? 'audio.copied' : 'audio.copyPath')}</button></p>}
      {view && !files.length && <p className="text-[11px] text-gray-500">{t(language, 'audio.libraryEmpty')}</p>}
      {files.length > 0 && <ul className="grid gap-1 sm:grid-cols-2">{files.map(file => <li key={file.storagePath} className="flex min-w-0 items-center gap-2 rounded-lg border border-white/[0.05] bg-black/15 px-2 py-1 text-[11px]">
        <Volume2 size={12} className="shrink-0 text-gray-500" /><span className="min-w-0 flex-1 truncate text-gray-300" title={file.name}>{file.name}</span>
        <span className="shrink-0 tabular-nums text-gray-600">{(file.bytes / 1024 / 1024).toFixed(1)} MB</span>
        {file.url && <PlayButton url={file.url} language={language} />}
      </li>)}</ul>}
    </section>

    {(['narration', 'sfx', 'music'] as const).map(role => {
      const tracks = tracksOfRole(view, role);
      return <section key={role} aria-labelledby={`cf-audio-${role}`}>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 id={`cf-audio-${role}`} className={`${LABEL_CLASS} flex items-center gap-1.5`}>{ROLE_ICON[role]}{t(language, `audio.role.${role}` as MessageKey)} · {tracks.length}</h3>
          <span className="text-[11px] text-gray-500">{t(language, `audio.roleHint.${role}` as MessageKey)}</span>
        </div>
        {!view ? <p className="text-[11px] text-gray-600">{loadingReason}</p>
          : tracks.length === 0 ? <p className="text-[11px] text-gray-600">{t(language, `audio.none.${role}` as MessageKey)}</p>
          : <ul className="space-y-2">{tracks.map(track => <li key={track.id}><TrackRow language={language} track={track} files={files} busy={mix.busy}
            item={itemById(pview, track.itemId ?? `audio:${track.id}`)} mode={mode} canGenerate={canGenerate} inCart={cart.extras.has(track.itemId ?? `audio:${track.id}`)}
            onRequest={item => request(item)} onCancel={item => void production.cancel(item.id)}
            onRetry={item => { if (projectId) void retryItem(projectId, item.id, language, cart, production); }}
            onChange={settings => void mix.change({ op: 'track', trackId: track.id, settings })}
            onSource={file => void mix.change(file ? { op: 'source', trackId: track.id, storagePath: file.storagePath, name: file.name } : { op: 'clearSource', trackId: track.id })}
            onUpload={list => void mix.upload(list, track.id)} /></li>)}</ul>}
      </section>;
    })}

    <footer className="space-y-1 border-t border-white/[0.07] pt-3 text-[11px] text-gray-500">
      <p>{t(language, 'audio.footerPrice')}</p>
      <p>{t(language, 'audio.footerPreview')}</p>
      <p>{t(language, 'audio.footerRights')}</p>
    </footer>
  </div>;
}

function PlayButton({ url, language }: { url: string; language: FactoryLanguage }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  return <>
    <audio ref={ref} src={url} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
    <button type="button" onClick={() => { const audio = ref.current; if (!audio) return; if (audio.paused) void audio.play(); else audio.pause(); }}
      className="shrink-0 rounded-md border border-white/10 px-1.5 py-px text-[10.5px] text-gray-300 hover:bg-white/[0.05]">{t(language, playing ? 'video.pause' : 'video.play')}</button>
  </>;
}

interface TrackRowProps {
  language: FactoryLanguage;
  track: MixTrack;
  files: LibraryFile[];
  busy: boolean;
  /** The track's paid production item (audio:<trackId>). */
  item: ProductionItem | undefined;
  mode: 'cart' | 'stepwise';
  canGenerate: boolean;
  inCart: boolean;
  onRequest: (item: ProductionItem) => void;
  onCancel: (item: ProductionItem) => void;
  onRetry: (item: ProductionItem) => void;
  onChange: (settings: SettingsPatch) => void;
  onSource: (file: LibraryFile | null) => void;
  onUpload: (files: File[]) => void;
}

/** One track: generate it on Wiro, or its file (library or upload); on/off, volume, ducking, timing and fades. */
function TrackRow({ language, track, files, busy, item, mode, canGenerate, inCart, onRequest, onCancel, onRetry, onChange, onSource, onUpload }: TrackRowProps) {
  const id = useId();
  const uploadRef = useRef<HTMLInputElement>(null);
  const s = track.settings;
  const sceneTiming = track.role !== 'music';
  const sourceMissing = s.source?.missing;
  const state = itemState(item);
  const working = isBusy(item);
  const shown = shownAttempt(item);
  const price = priceText(language, item?.quote);
  const button = 'flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] disabled:cursor-not-allowed disabled:opacity-50';
  const generateLabel = mode === 'cart' && inCart ? t(language, 'frames.inCart') : mode === 'cart' ? t(language, 'frames.addToCart', { price })
    : t(language, shown ? 'audio.regenerate' : 'audio.generate', { price });
  const detail = track.role === 'narration' && item?.chars ? t(language, 'audio.chars', { chars: item.chars })
    : track.role === 'sfx' && item?.seconds ? formatSeconds(language, item.seconds) : track.role === 'music' ? t(language, 'audio.music30') : null;
  return <article className={`${CARD_CLASS} space-y-2 p-3 ${s.enabled ? '' : 'opacity-70'}`}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-white">
          {track.sceneId && <span className="font-mono text-gray-400">{track.sceneId}</span>}
          {track.role === 'narration' && track.lang && <Badge tone="info">{track.lang.toUpperCase()}</Badge>}
          <span className="truncate">{track.role === 'music' ? t(language, 'audio.musicBed') : track.role === 'sfx' ? track.text : t(language, 'audio.voiceLine')}</span>
        </p>
        {track.role !== 'sfx' && track.text && <p className="mt-0.5 line-clamp-2 text-[11px] text-gray-500">“{track.text}”</p>}
      </div>
      <label className="flex items-center gap-1.5 text-[11px] text-gray-400"><input type="checkbox" checked={s.enabled} onChange={event => onChange({ enabled: event.target.checked })} className="accent-lime-300" />{t(language, 'audio.enabled')}</label>
    </div>

    {item && <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-white/[0.05] bg-black/15 px-2 py-1.5">
      <Sparkles size={12} className="shrink-0 text-violet-300" />
      <span className="text-[10.5px] font-semibold text-gray-300">{t(language, 'audio.generated')}</span>
      <span className="text-[10.5px] text-gray-500">{t(language, `frames.state.${state}` as MessageKey)}</span>
      {detail && <span className="text-[10.5px] tabular-nums text-gray-500">· {detail}</span>}
      {item.quote && !item.quote.verified && <span className="text-[10.5px] text-amber-300/80">· {t(language, 'audio.unverified')}</span>}
      {track.generated?.url && <PlayButton url={track.generated.url} language={language} />}
      <span className="ml-auto flex flex-wrap items-center gap-1.5">
        {latestAttempt(item)?.status === 'queued' || latestAttempt(item)?.status === 'paused_budget'
          ? <button type="button" onClick={() => onCancel(item)} className={`${button} border-white/10 text-gray-300 hover:bg-white/[0.05]`}><X size={11} />{t(language, 'frames.cancel')}</button> : null}
        {state === 'failed' && <button type="button" onClick={() => onRetry(item)} disabled={!canGenerate} className={`${button} border-violet-400/30 text-violet-200 hover:bg-violet-500/10`}><RefreshCw size={11} />{t(language, 'frames.retry')}</button>}
        {!working && state !== 'failed' && item.quote?.usd != null && <button type="button" onClick={() => onRequest(item)} disabled={!canGenerate}
          className={`${button} ${inCart ? 'border-lime-300/40 bg-lime-300/10 text-lime-200' : 'border-violet-400/30 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20'}`}>
          {inCart ? <ShoppingCart size={11} /> : <Sparkles size={11} />}{generateLabel}
        </button>}
      </span>
      <div className="basis-full"><ItemStatus language={language} item={item} /></div>
      {track.generated && !s.source && <p className="basis-full text-[10.5px] text-lime-200/80">{t(language, 'audio.generatedPlaying', { n: track.generated.n })}</p>}
      {track.generated && s.source && !sourceMissing && <p className="flex basis-full flex-wrap items-center gap-1.5 text-[10.5px] text-gray-500">{t(language, 'audio.libraryOverrides')}
        <button type="button" onClick={() => onSource(null)} className="text-violet-300 hover:text-violet-200">{t(language, 'audio.useGenerated')}</button></p>}
    </div>}

    <div className="flex flex-wrap items-center gap-1.5">
      <label htmlFor={`${id}-file`} className="text-[10.5px] text-gray-500">{t(language, 'audio.file')}</label>
      <select id={`${id}-file`} value={s.source?.storagePath ?? ''} onChange={event => onSource(files.find(file => file.storagePath === event.target.value) ?? null)}
        className="h-7 min-w-0 max-w-[260px] flex-1 rounded-md border border-white/10 bg-black/30 px-1.5 text-[11px] text-gray-200 outline-none focus:border-violet-400/40">
        <option value="">{t(language, track.generated ? 'audio.generatedOption' : 'audio.noFile')}</option>
        {s.source && !files.some(file => file.storagePath === s.source!.storagePath) && <option value={s.source.storagePath}>{s.source.name}</option>}
        {files.map(file => <option key={file.storagePath} value={file.storagePath}>{file.name}</option>)}
      </select>
      <input ref={uploadRef} type="file" accept={AUDIO_ACCEPT} className="hidden" onChange={event => { const list = [...(event.target.files ?? [])]; event.target.value = ''; onUpload(list); }} />
      <button type="button" onClick={() => uploadRef.current?.click()} disabled={busy} title={busy ? t(language, 'audio.uploading') : undefined}
        className="flex h-7 items-center gap-1 rounded-md border border-violet-400/30 bg-violet-500/10 px-2 text-[11px] text-violet-200 hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-50"><Upload size={11} />{t(language, 'audio.uploadHere')}</button>
      {busy && <span className="text-[10.5px] text-gray-500">{t(language, 'audio.uploading')}</span>}
      {s.source?.url && !sourceMissing && <PlayButton url={s.source.url} language={language} />}
      {sourceMissing && <span className="text-[10.5px] text-amber-300">{t(language, 'audio.missing')}</span>}
      {!s.source && !track.generated && <span className="text-[10.5px] text-gray-500">{t(language, track.role === 'sfx' ? 'audio.cueOnly' : 'audio.silent')}</span>}
    </div>

    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4">
      <Slider language={language} label={t(language, 'audio.gain')} value={s.gain} min={0} max={2} step={0.05} format={gainDb} onCommit={gain => onChange({ gain })} />
      {track.role !== 'narration'
        ? <div className="space-y-0.5 text-[10.5px] text-gray-500">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={s.duck} onChange={event => onChange({ duck: event.target.checked })} className="accent-lime-300" />{t(language, 'audio.duck')}</label>
          {s.duck && <Slider language={language} label={t(language, 'audio.duckLevel')} value={s.duckLevel} min={0} max={1} step={0.05} format={v => `${Math.round(v * 100)}%`} onCommit={duckLevel => onChange({ duckLevel })} />}
        </div>
        : <p className="text-[10.5px] leading-snug text-gray-600">{t(language, 'audio.duckNarration')}</p>}
      <NumberField label={t(language, sceneTiming ? 'audio.offsetScene' : 'audio.offsetStart')} value={s.offsetSec} min={-600} max={600} onCommit={offsetSec => offsetSec != null && onChange({ offsetSec })} />
      <NumberField label={t(language, 'audio.duration')} value={s.durationSec} min={0.05} max={600} placeholder={t(language, track.role === 'narration' ? 'audio.durationScene' : 'audio.durationAuto')} onCommit={durationSec => onChange({ durationSec })} nullable />
      <NumberField label={t(language, 'audio.mediaStart')} value={s.mediaStartSec} min={0} max={600} onCommit={mediaStartSec => mediaStartSec != null && onChange({ mediaStartSec })} />
      <NumberField label={t(language, 'audio.fadeIn')} value={s.fadeInSec} min={0} max={30} onCommit={fadeInSec => fadeInSec != null && onChange({ fadeInSec })} />
      <NumberField label={t(language, 'audio.fadeOut')} value={s.fadeOutSec} min={0} max={30} onCommit={fadeOutSec => fadeOutSec != null && onChange({ fadeOutSec })} />
      {track.role === 'music' && <label className="flex items-center gap-1.5 self-end text-[10.5px] text-gray-500"><input type="checkbox" checked={s.loop} onChange={event => onChange({ loop: event.target.checked })} className="accent-lime-300" />{t(language, 'audio.loop')}</label>}
    </div>
  </article>;
}

/** Range input that saves when released (pointer or keyboard), not on every step. */
function Slider({ language, label, value, min, max, step, format, onCommit }: { language: FactoryLanguage; label: string; value: number; min: number; max: number; step: number; format: (value: number) => string; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onCommit(draft); };
  return <label className="block text-[10.5px] text-gray-500">
    <span className="flex justify-between gap-2"><span>{label}</span><span className="tabular-nums text-gray-300">{format(draft)}</span></span>
    <input type="range" min={min} max={max} step={step} value={draft} lang={language} onChange={event => setDraft(Number(event.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} className="w-full accent-lime-300" />
  </label>;
}

/** Seconds field that saves on Enter or when it loses focus; out of range shows why and is not saved. */
function NumberField({ label, value, min, max, placeholder, nullable = false, onCommit }: { label: string; value: number | null; min: number; max: number; placeholder?: string; nullable?: boolean; onCommit: (value: number | null) => void }) {
  const [draft, setDraft] = useState(value == null ? '' : String(value));
  useEffect(() => setDraft(value == null ? '' : String(value)), [value]);
  const parsed = draft.trim() === '' ? null : Number(draft.replace(',', '.'));
  const invalid = parsed === null ? !nullable : !Number.isFinite(parsed) || parsed < min || parsed > max;
  const commit = () => { if (!invalid && parsed !== value) onCommit(parsed); };
  return <label className="block text-[10.5px] text-gray-500">
    <span>{label}</span>
    <input inputMode="decimal" value={draft} placeholder={placeholder} onChange={event => setDraft(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') commit(); }}
      aria-invalid={invalid || undefined} className={`mt-0.5 h-7 w-full rounded-md border bg-black/30 px-1.5 font-mono text-[11px] tabular-nums text-gray-100 outline-none focus:border-violet-400/40 ${invalid ? 'border-red-400/50' : 'border-white/10'}`} />
    {invalid && <span className="text-[10px] text-red-300">{`${min} … ${max}`}</span>}
  </label>;
}

