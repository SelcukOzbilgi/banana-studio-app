import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, FolderOpen, ImageOff, Loader2, Lock, PencilLine, RefreshCw, ShoppingCart, Unlock, X } from 'lucide-react';
import { postNativeAction } from '../../../desktop/shared/nativeBridge';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { formatUsd, t, type MessageKey } from '../../lib/contentFactory/i18n';
import { setCharacterLook, setScenePrompt, type EpisodePlan } from '../../lib/contentFactory/planReview';
import {
  PRODUCTION_PHASES, finishedAttempts, framesBlocker, isBusy, itemById, itemState, itemsOfKind, latestAttempt, phaseProgress, shownAttempt,
  type ItemState, type ProductionItem, type ProductionView,
} from '../../lib/contentFactory/production';
import { Badge, BlockerHint, CARD_CLASS, FIELD_CLASS, LABEL_CLASS } from './ui';
import { retryItem, type CartController, type ProductionController } from './useProduction';

const STATE_TONE: Record<ItemState, string> = {
  empty: 'text-gray-500', waiting: 'text-gray-400', queued: 'text-violet-300', running: 'text-violet-200', unknown: 'text-amber-300',
  paused: 'text-amber-300', done: 'text-emerald-300', failed: 'text-red-300', cancelled: 'text-gray-500',
};
const RUNNING: ReadonlySet<ItemState> = new Set(['queued', 'running', 'unknown']);

interface FramesStepProps {
  language: FactoryLanguage;
  projectId: string | null;
  plan: EpisodePlan | null;
  production: ProductionController;
  cart: CartController;
  onEditPlan: (change: (plan: EpisodePlan) => EpisodePlan) => void;
  onGoPlan: () => void;
}

/** Fork: step 3 "Kareler" (10 §3): character sheets first (generate, review, lock),
 * then scene stills that use the locked sheets as references. Every paid action
 * goes through the cart and its approval dialog. */
export function FramesStep({ language, projectId, plan, production, cart, onEditPlan, onGoPlan }: FramesStepProps) {
  const view = production.view;
  const [selectedScene, setSelectedScene] = useState<string | null>(null);
  const sheets = itemsOfKind(view, 'character');
  const stills = itemsOfKind(view, 'still');
  const sheetProgress = phaseProgress(view, 'characters'), stillProgress = phaseProgress(view, 'stills');
  const paused = (view?.items ?? []).filter(item => latestAttempt(item)?.status === 'paused_budget');
  const pausedTotal = paused.reduce((sum, item) => sum + (latestAttempt(item)?.estimateUsd ?? 0), 0);
  const mode = view?.paymentMode ?? 'cart';

  if (!plan) return <div className="grid min-h-[300px] place-items-center rounded-2xl border border-dashed border-white/[0.09] bg-[#0f141b] p-8 text-center">
    <div className="max-w-[420px]">
      <h2 className="text-[15px] font-bold text-white">{t(language, 'frames.noPlanTitle')}</h2>
      <p className="mt-1.5 text-[12px] leading-relaxed text-gray-400">{t(language, 'frames.noPlanBody')}</p>
      <button type="button" onClick={onGoPlan} className="mt-4 rounded-lg border border-violet-400/25 bg-violet-500/10 px-3 py-1.5 text-[12px] text-violet-200 hover:bg-violet-500/20">{t(language, 'frames.goPlan')}</button>
    </div>
  </div>;

  // The main button: one approval for everything needed (Sepet) or for the next step (Adım adım).
  const extras = [...cart.extras.keys()].filter(id => !view?.cart?.lines.some(line => line.itemId === id));
  const cartCount = (view?.cart?.lines.length ?? 0) + (mode === 'cart' ? extras.length : 0);
  const rawBlocker = framesBlocker(view, !!plan);
  const blocker = rawBlocker && (rawBlocker === 'busy' || rawBlocker === 'nothing') && mode === 'cart' && extras.length ? null : rawBlocker;
  const blockerFix = blocker === 'no_plan' ? onGoPlan : blocker === 'no_wiro' ? () => postNativeAction('keys') : null;
  const ctaLabel = mode === 'stepwise' && view?.cart?.phase
    ? t(language, 'frames.approveStep', { phase: t(language, `cart.phase.${view.cart.phase}` as MessageKey), count: view.cart.lines.length })
    : t(language, 'frames.approveCart', { count: cartCount });
  const openCart = () => void cart.open(mode === 'cart' ? { phases: [...PRODUCTION_PHASES], items: [...cart.extras.keys()] } : {});

  const price = (kind: 'image' | 'video') => view ? `${view.unitPrices[kind].verified ? '' : '≈ '}${formatUsd(language, view.unitPrices[kind].usd)}` : '';
  /** Regenerate / generate one item: into the cart (Sepet) or straight to its own approval (Adım adım). */
  const request = (item: ProductionItem, prompt: string | null = null) => {
    // Sepet: no prompt snapshot; the approval reads the plan's prompt as it is then (a later edit is never dropped).
    if (mode === 'cart') { if (cart.extras.has(item.id)) cart.removeExtra(item.id); else cart.addExtra(item.id, null); return; }
    if (prompt) cart.addExtra(item.id, prompt);
    void cart.open({ items: [item.id], phases: [] });
  };
  const retry = (item: ProductionItem) => { if (projectId) void retryItem(projectId, item.id, language, cart, production); };
  const scene = selectedScene ? plan.scenes.find(s => s.id === selectedScene) ?? null : null;

  return <div className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-[17px] font-bold tracking-tight text-white">{t(language, 'frames.title')}</h2>
        <p className="mt-1 max-w-[620px] text-[12px] leading-relaxed text-gray-400">{t(language, 'frames.lead')}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px] text-gray-500">
          <span className="tabular-nums">{t(language, 'frames.progress', { locked: sheetProgress.locked, sheets: sheetProgress.total, done: stillProgress.done, scenes: stillProgress.total })}</span>
          <Badge tone="info">{t(language, mode === 'cart' ? 'frames.mode.cart' : 'frames.mode.stepwise')}</Badge>
        </p>
      </div>
      <div className="flex flex-col items-end gap-1.5">
        <button type="button" onClick={openCart} disabled={!!blocker} title={blocker ? t(language, `frames.blocker.${blocker}` as MessageKey) : undefined}
          className="flex h-10 items-center gap-1.5 rounded-xl bg-lime-300 px-4 text-[12.5px] font-bold text-gray-900 hover:bg-lime-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime-200/60 disabled:cursor-not-allowed disabled:bg-gray-800/80 disabled:text-gray-500">
          <ShoppingCart size={15} />{ctaLabel}
        </button>
        {blocker && <BlockerHint text={t(language, `frames.blocker.${blocker}` as MessageKey)} onFix={blockerFix} />}
      </div>
    </header>

    {production.error && <p role="alert" className="flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-200"><AlertTriangle size={13} />{production.error}
      <button type="button" onClick={production.refresh} className="ml-auto flex items-center gap-1 text-violet-300 hover:text-violet-200"><RefreshCw size={11} />{t(language, 'preview.retry')}</button></p>}
    {production.notice && <p role="status" className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[11.5px] text-gray-300">{production.notice}
      <button type="button" onClick={production.dismissNotice} aria-label={t(language, 'frames.close')} className="ml-auto text-gray-500 hover:text-gray-200"><X size={12} /></button></p>}
    {paused.length > 0 && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-200">
      <AlertTriangle size={13} />{t(language, 'cart.resumeBody', { count: paused.length })}
      <button type="button" onClick={() => cart.openResume(paused.map(item => item.id), Math.round(pausedTotal * 10000) / 10000)} className="ml-auto rounded-md border border-amber-300/30 px-2 py-0.5 hover:bg-amber-500/10">{t(language, 'cart.resume', { total: formatUsd(language, pausedTotal) })}</button>
    </div>}

    <section aria-labelledby="cf-sheets">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 id="cf-sheets" className={LABEL_CLASS}>{t(language, 'frames.sheets')} · {sheetProgress.locked}/{sheetProgress.total}</h3>
        <span className="text-[11px] text-gray-500">{t(language, 'frames.sheetsHint')}</span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {plan.characters.map(character => {
          const item = itemById(view, `char:${character.id}`);
          return <React.Fragment key={character.id}><CharacterCard language={language} item={item} name={character.name} color={character.signatureColor} look={character.lockedLook}
            price={price('image')} mode={mode} inCart={!!item && cart.extras.has(item.id)} production={production}
            onLook={value => onEditPlan(p => setCharacterLook(p, character.id, value))}
            onRequest={prompt => item && request(item, prompt)} onRetry={() => item && retry(item)}
            onResume={() => item && cart.openResume([item.id], latestAttempt(item)?.estimateUsd ?? 0)} /></React.Fragment>;
        })}
      </div>
    </section>

    <section aria-labelledby="cf-stills">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 id="cf-stills" className={LABEL_CLASS}>{t(language, 'frames.scenes')} · {stillProgress.done}/{stillProgress.total}</h3>
        <span className="text-[11px] text-gray-500">{t(language, sheetProgress.locked < sheetProgress.total ? 'frames.needsSheets' : 'frames.scenesHint')}</span>
      </div>
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        {plan.scenes.map(s => {
          const item = itemById(view, `still:${s.id}`);
          const state = itemState(item);
          const shown = shownAttempt(item);
          return <li key={s.id}>
            <button type="button" onClick={() => setSelectedScene(current => current === s.id ? null : s.id)} aria-pressed={selectedScene === s.id}
              className={`group relative block w-full overflow-hidden rounded-lg border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 ${selectedScene === s.id ? 'border-lime-300/70' : item?.locked ? 'border-emerald-400/40' : 'border-white/[0.08] hover:border-white/20'}`}>
              <Thumb url={shown?.asset?.url ?? null} state={state} ratio="9 / 16" language={language} />
              <span className="absolute left-1 top-1 rounded bg-black/60 px-1 font-mono text-[10px] text-gray-200">{s.id}</span>
              {s.kind === 'video' && <span className="absolute right-1 top-1"><Badge tone="video">{t(language, 'frames.video')}</Badge></span>}
              <span className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1 pt-4 text-[10px]">
                <span className={STATE_TONE[state]}>{item?.locked ? t(language, 'frames.approved') : t(language, `frames.state.${state}` as MessageKey)}</span>
                {item?.locked && <Check size={11} className="text-emerald-300" />}
                {item && cart.extras.has(item.id) && <ShoppingCart size={11} className="text-lime-300" />}
              </span>
            </button>
          </li>;
        })}
      </ul>
      {scene ? <React.Fragment key={scene.id}><SceneDetail language={language} item={itemById(view, `still:${scene.id}`)} sceneId={scene.id} beat={scene.beat} caption={scene.onScreenText} prompt={scene.imagePrompt}
        price={price('image')} mode={mode} inCart={cart.extras.has(`still:${scene.id}`)} production={production}
        onPrompt={value => onEditPlan(p => setScenePrompt(p, scene.id, 'imagePrompt', value))}
        onRequest={prompt => { const item = itemById(view, `still:${scene.id}`); if (item) request(item, prompt); }}
        onRetry={() => { const item = itemById(view, `still:${scene.id}`); if (item) retry(item); }}
        onResume={() => { const item = itemById(view, `still:${scene.id}`); if (item) cart.openResume([item.id], latestAttempt(item)?.estimateUsd ?? 0); }}
        onClose={() => setSelectedScene(null)} /></React.Fragment>
        : <p className="mt-2 text-[11px] text-gray-600">{t(language, 'frames.selectScene')}</p>}
    </section>

    <footer className="space-y-1 border-t border-white/[0.07] pt-3 text-[11px] text-gray-500">
      {plan.scenes.some(s => s.kind === 'video') && <p>{t(language, 'frames.videoNote')} <span className="text-gray-400">{price('video')}</span></p>}
      <p>{t(language, 'frames.audioNote')}</p>
      <p className="flex items-center gap-1.5"><FolderOpen size={12} />{t(language, 'frames.folder')}</p>
    </footer>
  </div>;
}

export function Thumb({ url, state, ratio, language }: { url: string | null; state: ItemState; ratio: string; language: FactoryLanguage }) {
  return <span className="relative block w-full bg-[#0b0f15]" style={{ aspectRatio: ratio }}>
    {url ? <img src={url} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
      : <span className="absolute inset-0 grid place-items-center bg-[repeating-linear-gradient(135deg,rgba(255,255,255,0.03)_0_8px,transparent_8px_16px)] text-gray-600">
        {RUNNING.has(state) ? <Loader2 size={16} className="cf-spin text-violet-300" /> : <span className="flex flex-col items-center gap-1 text-[10px]"><ImageOff size={14} />{t(language, 'frames.noImage')}</span>}
      </span>}
    {url && RUNNING.has(state) && <span className="absolute inset-0 grid place-items-center bg-black/40"><Loader2 size={16} className="cf-spin text-violet-200" /></span>}
  </span>;
}

/** The core's own fixed errors in the panel language; a provider's message is shown as it came. */
const CORE_ERRORS: Record<string, MessageKey> = {
  not_authorized: 'frames.err.not_authorized', not_in_plan: 'frames.err.not_in_plan', plan_changed: 'frames.err.plan_changed',
  not_sent: 'frames.err.not_sent', interrupted: 'frames.err.interrupted', unconfirmed_timeout: 'frames.err.unconfirmed_timeout',
};
const attemptErrorText = (language: FactoryLanguage, error: { code: string; message: string }) => (CORE_ERRORS[error.code] ? t(language, CORE_ERRORS[error.code]) : error.message);

/** Status line under an item: wait reason, error, cost (estimate → actual) and whether a failure was charged. */
export function ItemStatus({ language, item }: { language: FactoryLanguage; item: ProductionItem | undefined }) {
  const latest = latestAttempt(item);
  if (!latest) return null;
  const shown = shownAttempt(item);
  const cost = shown?.actualUsd != null ? t(language, 'frames.actual', { price: formatUsd(language, shown.actualUsd) })
    : shown ? `≈ ${formatUsd(language, shown.estimateUsd)}` : null;
  return <div className="space-y-0.5 text-[10.5px] leading-snug">
    {latest.waitReason && ['queued', 'paused_budget'].includes(latest.status) && <p className="text-gray-400">{t(language, `frames.wait.${latest.waitReason}` as MessageKey)}</p>}
    {latest.error && ['failed', 'unknown', 'cancelled'].includes(latest.status) && <p className={latest.status === 'cancelled' ? 'text-gray-400' : 'text-red-300/90'}>{attemptErrorText(language, latest.error)}{latest.status === 'failed' && <span className="text-gray-500"> · {t(language, latest.charged === false ? 'frames.notCharged' : 'frames.chargeUnknown')}</span>}</p>}
    {cost && <p className="tabular-nums text-gray-500">v{shown!.n} · {cost}{item?.stale && <span className="ml-1 text-amber-300/80">· {t(language, 'frames.stale')}</span>}</p>}
  </div>;
}

export function VersionStrip({ language, item, production }: { language: FactoryLanguage; item: ProductionItem | undefined; production: ProductionController }) {
  const versions = item ? finishedAttempts(item) : [];
  if (versions.length < 2) return null;
  const shown = shownAttempt(item);
  return <div className="flex flex-wrap items-center gap-1 text-[10.5px]">
    <span className="text-gray-500">{t(language, 'frames.versions')}:</span>
    {versions.map(attempt => <button key={attempt.n} type="button" disabled={item!.locked} onClick={() => void production.select(item!.id, attempt.n)}
      title={item!.locked ? t(language, 'frames.lockedHint') : t(language, 'frames.chooseVersion', { n: attempt.n })}
      className={`rounded-md border px-1.5 py-px ${shown?.n === attempt.n ? 'border-emerald-400/40 text-emerald-300' : 'border-white/10 text-gray-400 hover:text-gray-200'} disabled:cursor-not-allowed`}>
      v{attempt.n}{shown?.n === attempt.n ? ' ✓' : ''}
    </button>)}
  </div>;
}

interface ItemActionsProps {
  language: FactoryLanguage;
  item: ProductionItem | undefined;
  kind: 'character' | 'still';
  price: string;
  mode: 'cart' | 'stepwise';
  inCart: boolean;
  production: ProductionController;
  prompt: string | null;
  onRequest: (prompt: string | null) => void;
  onRetry: () => void;
  onResume: () => void;
}
/** The buttons of a sheet or a still. A disabled action always says why, with a link when there is a fix. */
function ItemActions({ language, item, kind, price, mode, inCart, production, prompt, onRequest, onRetry, onResume }: ItemActionsProps) {
  const state = itemState(item);
  const latest = latestAttempt(item);
  const shown = shownAttempt(item);
  // Locked under an older plan: the lock no longer counts; locking again keeps this version for the current plan (free).
  const relock = !!item?.locked && !!item.stale;
  const lockKey: MessageKey = relock ? 'frames.relock' : kind === 'character' ? (item?.locked ? 'frames.unlock' : 'frames.lock') : (item?.locked ? 'frames.unapproveStill' : 'frames.approveStill');
  const busy = isBusy(item);
  const button = 'flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] disabled:cursor-not-allowed disabled:opacity-50';
  const generateLabel = mode === 'cart' && inCart ? t(language, 'frames.inCart')
    : mode === 'cart' ? t(language, 'frames.addToCart', { price })
    : t(language, shown ? 'frames.regenerate' : 'frames.generate', { price });
  return <div className="flex flex-wrap items-center gap-1.5">
    {shown && !busy && <button type="button" onClick={() => item && void production.lock(item.id, relock || !item.locked)}
      className={`${button} ${item?.locked && !relock ? 'border-white/10 text-gray-300 hover:bg-white/[0.05]' : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'}`}>
      {item?.locked && !relock ? <Unlock size={11} /> : <Lock size={11} />}{t(language, lockKey)}
    </button>}
    {latest?.status === 'paused_budget' && <button type="button" onClick={onResume} className={`${button} border-amber-300/30 text-amber-200 hover:bg-amber-500/10`}>{t(language, 'cart.resume', { total: formatUsd(language, latest.estimateUsd) })}</button>}
    {busy && <button type="button" onClick={() => item && void production.cancel(item.id)} className={`${button} border-white/10 text-gray-300 hover:bg-white/[0.05]`}><X size={11} />{t(language, 'frames.cancel')}</button>}
    {state === 'failed' && <button type="button" onClick={onRetry} className={`${button} border-violet-400/30 text-violet-200 hover:bg-violet-500/10`}><RefreshCw size={11} />{t(language, 'frames.retry')}</button>}
    {!busy && state !== 'failed' && (!shown || !item?.locked
      ? (shown || mode === 'stepwise' || inCart) && <button type="button" onClick={() => onRequest(prompt)} className={`${button} ${inCart ? 'border-lime-300/40 bg-lime-300/10 text-lime-200' : 'border-violet-400/30 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20'}`}>
        {inCart ? <ShoppingCart size={11} /> : <RefreshCw size={11} />}{generateLabel}
      </button>
      : <BlockerHint text={t(language, 'frames.lockedHint')} onFix={() => item && void production.lock(item.id, false)} />)}
    {busy && <span className="text-[10.5px] text-gray-500">{t(language, 'frames.busyHint')}</span>}
  </div>;
}

interface CharacterCardProps {
  language: FactoryLanguage; item: ProductionItem | undefined; name: string; color: string; look: string; price: string; mode: 'cart' | 'stepwise'; inCart: boolean;
  production: ProductionController; onLook: (value: string) => void; onRequest: (prompt: string | null) => void; onRetry: () => void; onResume: () => void;
}
function CharacterCard({ language, item, name, color, look, price, mode, inCart, production, onLook, onRequest, onRetry, onResume }: CharacterCardProps) {
  const [editing, setEditing] = useState(false);
  const state = itemState(item);
  const shown = shownAttempt(item);
  return <article className={`${CARD_CLASS} overflow-hidden ${item?.locked ? 'ring-1 ring-emerald-400/30' : ''}`}>
    <Thumb url={shown?.asset?.url ?? null} state={state} ratio="16 / 9" language={language} />
    <div className="space-y-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-white"><i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} /><span className="truncate">{name}</span></span>
        <span className={`flex items-center gap-1 text-[10.5px] ${item?.locked ? 'text-emerald-300' : STATE_TONE[state]}`}>{item?.locked ? <><Lock size={10} />{t(language, 'frames.locked')}</> : t(language, `frames.state.${state}` as MessageKey)}</span>
      </div>
      <ItemStatus language={language} item={item} />
      <VersionStrip language={language} item={item} production={production} />
      {editing
        ? <label className="block"><span className="mb-1 block text-[10.5px] text-gray-500">{t(language, 'frames.lookLabel')}</span>
          <textarea value={look} onChange={event => onLook(event.target.value)} rows={4} className={`${FIELD_CLASS} text-[11.5px]`} disabled={item?.locked} /></label>
        : <p className="line-clamp-2 text-[11px] leading-snug text-gray-500">{look}</p>}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <ItemActions language={language} item={item} kind="character" price={price} mode={mode} inCart={inCart} production={production} prompt={null} onRequest={onRequest} onRetry={onRetry} onResume={onResume} />
        <button type="button" onClick={() => setEditing(value => !value)} className="flex items-center gap-1 text-[10.5px] text-gray-500 hover:text-gray-300"><PencilLine size={11} />{t(language, editing ? 'frames.close' : 'frames.editLook')}</button>
      </div>
    </div>
  </article>;
}

interface SceneDetailProps {
  language: FactoryLanguage; item: ProductionItem | undefined; sceneId: string; beat: string; caption: string | null; prompt: string; price: string; mode: 'cart' | 'stepwise'; inCart: boolean;
  production: ProductionController; onPrompt: (value: string) => void; onRequest: (prompt: string | null) => void; onRetry: () => void; onResume: () => void; onClose: () => void;
}
/** Inline inspector of one scene still: versions, the prompt (edited in the plan) and the paid actions. */
function SceneDetail({ language, item, sceneId, beat, caption, prompt, price, mode, inCart, production, onPrompt, onRequest, onRetry, onResume, onClose }: SceneDetailProps) {
  const state = itemState(item);
  const shown = shownAttempt(item);
  const versions = useMemo(() => (item ? finishedAttempts(item) : []), [item]);
  return <section aria-label={sceneId} className={`${CARD_CLASS} cf-step-in mt-3 grid gap-3 p-3 sm:grid-cols-[150px_minmax(0,1fr)]`}>
    <div className="space-y-1.5">
      <Thumb url={shown?.asset?.url ?? null} state={state} ratio="9 / 16" language={language} />
      {versions.length > 1 && <div className="grid grid-cols-3 gap-1">{versions.map(attempt => <button key={attempt.n} type="button" disabled={item?.locked} onClick={() => item && void production.select(item.id, attempt.n)}
        aria-label={t(language, 'frames.chooseVersion', { n: attempt.n })} title={item?.locked ? t(language, 'frames.lockedHint') : undefined}
        className={`overflow-hidden rounded border ${shown?.n === attempt.n ? 'border-emerald-400/60' : 'border-white/10 opacity-70 hover:opacity-100'} disabled:cursor-not-allowed`}>
        <Thumb url={attempt.asset?.url ?? null} state="done" ratio="9 / 16" language={language} />
      </button>)}</div>}
    </div>
    <div className="min-w-0 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-[13px] font-semibold text-white"><span className="font-mono text-gray-400">{sceneId}</span> · {beat}</h4>
          {caption && <p className="text-[11px] text-gray-500">“{caption}”</p>}
        </div>
        <button type="button" onClick={onClose} aria-label={t(language, 'frames.close')} className="grid h-7 w-7 place-items-center rounded-md text-gray-500 hover:bg-white/5 hover:text-gray-200"><X size={14} /></button>
      </div>
      <ItemStatus language={language} item={item} />
      <VersionStrip language={language} item={item} production={production} />
      <label className="block"><span className="mb-1 block text-[10.5px] text-gray-500">{t(language, 'frames.promptLabel')}</span>
        <textarea value={prompt} onChange={event => onPrompt(event.target.value)} rows={4} disabled={item?.locked} className={`${FIELD_CLASS} text-[11.5px] disabled:opacity-60`} /></label>
      <ItemActions language={language} item={item} kind="still" price={price} mode={mode} inCart={inCart} production={production} prompt={prompt} onRequest={onRequest} onRetry={onRetry} onResume={onResume} />
    </div>
  </section>;
}
