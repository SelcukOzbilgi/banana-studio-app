/** Fork: Content Factory production (generation core) — client types and pure
 * helpers. Mirrors desktop/server/contentFactory/generate (view, cart, budget);
 * the server owns every rule that touches money, this file only shapes what
 * the panel shows. Pure module (erasable TypeScript only): tests import it.
 * Documented in docs/fork/content-factory/11-uretim-cekirdegi.md. */

export type ProductionKind = 'character' | 'still' | 'video' | 'audio';
export type ProductionPhase = 'characters' | 'stills' | 'video' | 'audio';
export type AttemptStatus = 'queued' | 'paused_budget' | 'submitting' | 'running' | 'unknown' | 'done' | 'failed' | 'cancelled';
export type WaitReason = 'needs_locked_sheet' | 'needs_locked_still' | 'budget_cap' | 'provider_busy';

export const PRODUCTION_PHASES: readonly ProductionPhase[] = ['characters', 'stills', 'video', 'audio'];

export interface ProductionAsset { generationId: string; storagePath: string; mediaType: 'image' | 'video' | 'audio'; url: string | null }
export type AudioRole = 'narration' | 'sfx' | 'music';
/** Price of one new run (audio rows show it before anything is added to the cart). */
export interface UnitQuote { usd: number | null; verified: boolean }
export interface ProductionAttempt {
  n: number;
  status: AttemptStatus;
  estimateUsd: number;
  verified: boolean;
  actualUsd: number | null;
  /** true: billed; false: not billed; null: unknown (check provider usage). */
  charged: boolean | null;
  basePrompt: string | null;
  createdAt: number | null;
  submittedAt: number | null;
  finishedAt: number | null;
  waitReason: WaitReason | null;
  error: { code: string; message: string } | null;
  planGeneration: number | null;
  /** The full text that went to the provider (prompt + locked looks + negatives), once sent. */
  fullPrompt?: string | null;
  /** Narration: the Eleven v4 voice it was approved with. */
  voice?: string;
  asset: ProductionAsset | null;
}
export interface ProductionItem {
  id: string;
  kind: ProductionKind;
  ref: string;
  phase: ProductionPhase;
  label: string;
  deps: string[];
  locked: boolean;
  selected: number | null;
  /** The shown result was made for an older plan. */
  stale: boolean;
  attempts: ProductionAttempt[];
  /** Audio items (one per Ses track, ref = track id): what a new run sends and costs. */
  role?: AudioRole;
  prompt?: string;
  seconds?: number | null;
  chars?: number | null;
  quote?: UnitQuote;
}
export interface CartLine { itemId: string; n: number; kind: ProductionKind; phase: ProductionPhase; ref: string; label: string; estimateUsd: number; verified: boolean; regenerate: boolean; /** Clips: requested seconds (the price follows them); sound cues: their length. */ seconds?: number;
  /** Audio: the track's role, the exact text sent and, for narration, its billed characters. */ role?: AudioRole; prompt?: string; chars?: number }
/** What one clip request will be before it is paid for (server: av/clips.mjs clipRequest). */
export interface ClipRequest { model: string; slug: string; quality: string; mode: 'image_to_video'; generateAudio: boolean; durationSec: number; aspectRatio: string; prompt: string }
export interface CartBudget {
  capUsd: number | null; spentUsd: number; inFlightUsd: number; pendingUsd: number; committedUsd: number; spentApprox: boolean;
  afterUsd: number; exceeds: boolean;
}
export interface CartQuote {
  mode: 'cart' | 'stepwise';
  phase: ProductionPhase | null;
  lines: CartLine[];
  totalUsd: number;
  approximate: boolean;
  skipped: { itemId: string; reason: string }[];
  unavailable: { itemId: string; kind: ProductionKind; code: string; tr: string; en: string }[];
  budget: CartBudget;
}
export interface ProductionBudget {
  capUsd: number | null; spentUsd: number; inFlightUsd: number; pendingUsd: number; committedUsd: number; spentApprox: boolean;
  /** Approved and not finished (queued + running). */
  approvedUsd: number;
  /** Everything the plan still needs, priced, not yet approved. */
  remainingUsd: number;
  remainingApprox: boolean;
}
export interface ProductionView {
  projectId: string;
  revision: number;
  paymentMode: 'cart' | 'stepwise';
  planGeneration: number | null;
  available: { image: boolean; video: boolean; audio: boolean };
  /** One new image (sheet or still) and one clip; verified = the app's saved Wiro price, otherwise the design estimate. */
  unitPrices: { image: { usd: number; verified: boolean }; video: { usd: number; verified: boolean };
    /** Wiro audio rules: Eleven v4 per prompt character, Lyria 3 per request, Sound Effects v3 upper bound (unverified). */
    audio?: { ttsUsdPerChar: number; musicUsd: number; sfxMaxUsd: number; models: { narration: string; music: string; sfx: string } } };
  folder: { seriesFolderId: string; episodeFolderId: string } | null;
  items: ProductionItem[];
  budget: ProductionBudget;
  cart: CartQuote | null;
  /** By scene id: the clip request each video scene would send now. */
  clips?: Record<string, ClipRequest>;
  active: boolean;
  wiroConfigured: boolean;
}
export interface ApprovalLine { itemId: string; n: number; prompt?: string }
export interface Approval { id: string; at: number; lines: { itemId: string; n: number; estimateUsd: number }[]; totalUsd: number; allowOverCap: boolean }

const IN_FLIGHT: ReadonlySet<AttemptStatus> = new Set(['submitting', 'running', 'unknown']);
const PENDING: ReadonlySet<AttemptStatus> = new Set(['queued', 'paused_budget']);
const round4 = (value: number) => Math.round(value * 10000) / 10000;

export const latestAttempt = (item: ProductionItem | undefined | null): ProductionAttempt | null => item?.attempts.length ? item.attempts[item.attempts.length - 1] : null;
/** The version shown and used downstream: the chosen one, else the newest finished one. */
export function shownAttempt(item: ProductionItem | undefined | null): ProductionAttempt | null {
  if (!item?.attempts.length) return null;
  const chosen = item.selected != null ? item.attempts.find(a => a.n === item.selected && a.status === 'done') : undefined;
  return chosen ?? [...item.attempts].reverse().find(a => a.status === 'done') ?? null;
}
export const finishedAttempts = (item: ProductionItem): ProductionAttempt[] => item.attempts.filter(a => a.status === 'done' && a.asset);

/** One word for an item's state on a card. */
export type ItemState = 'empty' | 'waiting' | 'queued' | 'running' | 'unknown' | 'paused' | 'done' | 'failed' | 'cancelled';
export function itemState(item: ProductionItem | undefined | null): ItemState {
  const latest = latestAttempt(item);
  if (!latest) return 'empty';
  if (latest.status === 'queued') return latest.waitReason && latest.waitReason !== 'provider_busy' ? 'waiting' : 'queued';
  if (latest.status === 'paused_budget') return 'paused';
  if (latest.status === 'unknown') return 'unknown';
  if (IN_FLIGHT.has(latest.status)) return 'running';
  if (latest.status === 'done') return 'done';
  // A failed or cancelled retry keeps showing the older good version.
  return shownAttempt(item) ? 'done' : latest.status === 'failed' ? 'failed' : 'cancelled';
}
export const isBusy = (item: ProductionItem | undefined | null): boolean => { const latest = latestAttempt(item); return !!latest && (IN_FLIGHT.has(latest.status) || PENDING.has(latest.status)); };

/** Money a clip item holds: finished, running or approved attempts (actual cost when known). Null when nothing was paid or approved. */
export function paidClipUsd(item: ProductionItem | undefined | null): number | null {
  const held = (item?.attempts ?? []).filter(a => a.status === 'done' || IN_FLIGHT.has(a.status) || PENDING.has(a.status));
  if (!held.length) return null;
  return round4(held.reduce((sum, a) => sum + (a.status === 'done' && Number.isFinite(a.actualUsd) ? a.actualUsd as number : a.estimateUsd || 0), 0));
}

export const itemsOfKind = (view: ProductionView | null, kind: ProductionKind): ProductionItem[] => (view?.items ?? []).filter(item => item.kind === kind);
export const itemById = (view: ProductionView | null, id: string): ProductionItem | undefined => view?.items.find(item => item.id === id);

/** Progress per phase for the rail and the header: finished (shown) items out of all items. */
export function phaseProgress(view: ProductionView | null, phase: ProductionPhase): { done: number; total: number; running: number; locked: number } {
  const items = (view?.items ?? []).filter(item => item.phase === phase);
  return {
    // A result of an older plan is not done for this plan (the server neither sends nor renders it as current).
    done: items.filter(item => !!shownAttempt(item) && !item.stale).length, total: items.length,
    running: items.filter(item => IN_FLIGHT.has(latestAttempt(item)?.status as AttemptStatus)).length,
    locked: items.filter(item => item.locked && !item.stale).length,
  };
}

/** Lines grouped by phase with subtotals, in production order (the cart dialog). */
export function cartGroups(lines: readonly CartLine[]): { phase: ProductionPhase; lines: CartLine[]; subtotalUsd: number; approximate: boolean }[] {
  return PRODUCTION_PHASES.map(phase => {
    const group = lines.filter(line => line.phase === phase);
    return { phase, lines: group, subtotalUsd: round4(group.reduce((sum, line) => sum + line.estimateUsd, 0)), approximate: group.some(line => !line.verified) };
  }).filter(group => group.lines.length > 0);
}

/** The cart after the user removed some lines: same budget numbers, new total. The server re-checks it on approval. */
export function withoutLines(quote: CartQuote, removed: ReadonlySet<string>): CartQuote {
  const lines = quote.lines.filter(line => !removed.has(line.itemId));
  const totalUsd = round4(lines.reduce((sum, line) => sum + line.estimateUsd, 0));
  const afterUsd = round4(quote.budget.committedUsd + quote.budget.pendingUsd + totalUsd);
  return { ...quote, lines, totalUsd, approximate: lines.some(line => !line.verified), budget: { ...quote.budget, afterUsd, exceeds: quote.budget.capUsd != null && afterUsd > quote.budget.capUsd + 1e-6 } };
}

/** Exactly what the server needs to record an approval: the shown lines, their attempt numbers and the shown total. */
export const approvalRequest = (quote: CartQuote, prompts: Readonly<Record<string, string>> = {}): { lines: ApprovalLine[]; totalUsd: number } => ({
  lines: quote.lines.map(line => ({ itemId: line.itemId, n: line.n, ...(prompts[line.itemId] ? { prompt: prompts[line.itemId] } : {}) })),
  totalUsd: quote.totalUsd,
});

/** Stacked bar shares for the cart meter: spent, running/approved, this cart; each 0..1 of the cap (or of the total without a cap). */
export function meterShares(budget: CartBudget): { spent: number; approved: number; cart: number; scale: number } {
  const approved = round4(budget.inFlightUsd + budget.pendingUsd);
  const cart = round4(budget.afterUsd - budget.committedUsd - budget.pendingUsd);
  const scale = Math.max(budget.capUsd ?? 0, budget.afterUsd, 0.0001);
  return { spent: budget.spentUsd / scale, approved: approved / scale, cart: Math.max(0, cart) / scale, scale };
}

/** Rail "Maliyet": spent (finished), approved (queued + running), remaining estimate (not yet approved). */
export function railNumbers(view: ProductionView | null): { spentUsd: number; approvedUsd: number; remainingUsd: number; approximate: boolean; overCap: boolean } | null {
  if (!view) return null;
  const { budget } = view;
  const total = budget.spentUsd + budget.approvedUsd + budget.remainingUsd;
  return {
    spentUsd: budget.spentUsd, approvedUsd: budget.approvedUsd, remainingUsd: budget.remainingUsd,
    approximate: budget.spentApprox || budget.remainingApprox,
    overCap: budget.capUsd != null && total > budget.capUsd + 1e-6,
  };
}

/** Changes whenever a scene's shown still changes: the animatic recomposes on it. */
export const stillsKey = (view: ProductionView | null): string =>
  itemsOfKind(view, 'still').map(item => `${item.ref}:${shownAttempt(item)?.asset?.generationId ?? '-'}`).join('|');

/** Why the next character/still action cannot run yet, if anything blocks it (shown next to the disabled control). */
export type FramesBlocker = 'no_plan' | 'no_wiro' | 'no_image_path' | 'busy' | 'nothing';
export function framesBlocker(view: ProductionView | null, hasPlan: boolean): FramesBlocker | null {
  if (!hasPlan) return 'no_plan';
  if (!view) return null;
  if (!view.available.image) return 'no_image_path';
  if (!view.wiroConfigured) return 'no_wiro';
  if (!view.cart?.lines.length) return view.items.some(isBusy) ? 'busy' : 'nothing';
  return null;
}

/** Changes whenever a scene's shown clip changes: the animatic recomposes on it. */
export const clipsKey = (view: ProductionView | null): string =>
  itemsOfKind(view, 'video').map(item => `${item.ref}:${shownAttempt(item)?.asset?.generationId ?? '-'}`).join('|');

/** Changes whenever a track's shown generated sound changes: the mix view and the animatic reload on it. */
export const audioKey = (view: ProductionView | null): string =>
  itemsOfKind(view, 'audio').map(item => `${item.ref}:${shownAttempt(item)?.asset?.generationId ?? '-'}`).join('|');

/** Audio items that still need a first (or new, after a failure) run: the "generate all" quote. */
export function audioToGenerate(view: ProductionView | null): { items: ProductionItem[]; totalUsd: number; approximate: boolean } {
  const items = itemsOfKind(view, 'audio').filter(item => { const state = itemState(item); return state === 'empty' || state === 'failed' || state === 'cancelled' || (state === 'done' && item.stale); })
    .filter(item => item.quote?.usd != null);
  return { items, totalUsd: round4(items.reduce((sum, item) => sum + (item.quote?.usd ?? 0), 0)), approximate: items.some(item => !item.quote?.verified) };
}

/** Why sound cannot be generated yet (the upload path always works). */
export type AudioBlocker = 'no_plan' | 'no_audio_path' | 'no_wiro' | 'nothing';
export function audioBlocker(view: ProductionView | null, hasPlan: boolean, extras = 0): AudioBlocker | null {
  if (!hasPlan) return 'no_plan';
  if (!view) return null;
  if (!view.wiroConfigured) return 'no_wiro';
  if (!view.available.audio) return 'no_audio_path';
  if (!audioToGenerate(view).items.length && !extras) return 'nothing';
  return null;
}

/** Why the clip cart cannot be approved yet (shown next to the disabled control). */
export type VideoBlocker = 'no_plan' | 'no_video_scenes' | 'no_video_path' | 'no_wiro' | 'busy' | 'nothing';
export function videoBlocker(view: ProductionView | null, hasPlan: boolean, videoSceneCount: number, extras = 0): VideoBlocker | null {
  if (!hasPlan) return 'no_plan';
  if (!videoSceneCount) return 'no_video_scenes';
  if (!view) return null;
  if (!view.available.video) return 'no_video_path';
  if (!view.wiroConfigured) return 'no_wiro';
  const lines = (view.cart?.lines ?? []).filter(line => line.phase === 'video').length + extras;
  if (!lines && !itemsOfKind(view, 'video').some(item => itemState(item) === 'empty' || itemState(item) === 'failed' || itemState(item) === 'cancelled')) return itemsOfKind(view, 'video').some(isBusy) ? 'busy' : 'nothing';
  return null;
}

/** The first frame a clip starts from: the scene's approved still, or why it is not there yet. */
export function firstFrameState(view: ProductionView | null, sceneId: string): { ready: boolean; n: number | null; url: string | null; reason: 'no_still' | 'not_approved' | null } {
  const still = itemById(view, `still:${sceneId}`);
  const shown = shownAttempt(still);
  if (!shown?.asset) return { ready: false, n: null, url: null, reason: 'no_still' };
  const approved = !!still?.locked && !still.stale;
  return { ready: approved, n: shown.n, url: shown.asset.url, reason: approved ? null : 'not_approved' };
}
