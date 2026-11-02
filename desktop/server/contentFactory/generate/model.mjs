// Fork: Content Factory generation core, pure part (no disk, no network, no clock).
//
// One project's production lives on its record under `production`:
//   { version, revision, items: { [itemId]: Item }, approvals: Approval[], folder }
// sideCosts [{ kind, usd, approx, at, label }]: paid calls outside production (Gemini, Apify; sideCosts.mjs)
// Item     { id, kind, ref, locked, selected: n|null, attempts: Attempt[] }
// Attempt  { n, status, approvalId, estimateUsd, verified, basePrompt, planGeneration,
//            generationId, submittedAt, finishedAt, actualUsd, charged, asset, error, waitReason }
// Approval { id, at, mode, phase, lines: [{ itemId, n, estimateUsd }], totalUsd, allowOverCap, capUsd }
//
// Item ids come from the plan: char:<characterId>, still:<sceneId>, video:<sceneId>,
// and one audio item per Ses track (av/mix.mjs mixSlots): audio:vo-<scene> per
// narration line, audio:sfx-<scene>-<n> per sound cue, audio:music for the bed.
// Every paid run is one attempt; an attempt runs only when a recorded approval
// lists exactly (itemId, n) at the attempt's estimate.

import { createHash } from 'node:crypto';
import { clipPrice, clipSeconds } from '../av/clips.mjs';
import { mixSlots } from '../av/mix.mjs';
import { audioPromptFor, sfxSeconds } from '../av/audio.mjs';

export const PRODUCTION_VERSION = 1;
export const PHASES = Object.freeze(['characters', 'stills', 'video', 'audio']);
export const KIND_PHASE = Object.freeze({ character: 'characters', still: 'stills', video: 'video', audio: 'audio' });
/** Which injected adapter serves an item kind. */
export const ADAPTER_OF = Object.freeze({ character: 'image', still: 'image', video: 'video', audio: 'audio' });
/** Design estimates (10 §2.4, 04): a Nano Banana 2.1 image ≈ $0.063, a 5 s Seedance 2.5 720p clip ≈ $1.25. Not verified. */
export const DESIGN_PRICES = Object.freeze({ imageUsd: 0.063, videoClipUsd: 1.25 });

export const STATUS = Object.freeze({
  QUEUED: 'queued', PAUSED: 'paused_budget', SUBMITTING: 'submitting', RUNNING: 'running', UNKNOWN: 'unknown',
  DONE: 'done', FAILED: 'failed', CANCELLED: 'cancelled',
});
/** Sent to the provider (or possibly sent): observed only, never submitted again. */
export const IN_FLIGHT = new Set([STATUS.SUBMITTING, STATUS.RUNNING, STATUS.UNKNOWN]);
/** Approved, nothing sent yet. */
export const PENDING = new Set([STATUS.QUEUED, STATUS.PAUSED]);
export const TERMINAL = new Set([STATUS.DONE, STATUS.FAILED, STATUS.CANCELLED]);

const EPS = 1e-6;
export const round4 = value => Math.round(value * 10000) / 10000;
const sum = values => round4(values.reduce((total, value) => total + value, 0));
const ITEM_ID = /^(char|still|video|audio):[A-Za-z0-9_-]{1,80}$/;
export const isItemId = value => typeof value === 'string' && ITEM_ID.test(value);
const safeRef = value => (typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) ? value : null);

/** Deterministic provider-side id for one attempt: the same attempt can never become two generations. */
export const attemptGenerationId = (projectId, itemId, n) =>
  `cf_${createHash('sha256').update(`${projectId}|${itemId}|${n}`).digest('hex').slice(0, 40)}`;

export function emptyProduction() {
  return { version: PRODUCTION_VERSION, revision: 0, items: {}, approvals: [], folder: null, sideCosts: [] };
}

const validSideCost = entry => entry && typeof entry === 'object' && typeof entry.kind === 'string' && Number.isFinite(entry.usd) && entry.usd >= 0;

/** Accepts whatever is stored; anything unreadable starts empty (never throws). */
export function normalizeProduction(value) {
  if (!value || typeof value !== 'object' || value.version !== PRODUCTION_VERSION) return emptyProduction();
  return {
    version: PRODUCTION_VERSION,
    revision: Number.isSafeInteger(value.revision) ? value.revision : 0,
    items: value.items && typeof value.items === 'object' && !Array.isArray(value.items) ? value.items : {},
    approvals: Array.isArray(value.approvals) ? value.approvals : [],
    folder: value.folder && typeof value.folder === 'object' ? value.folder : null,
    sideCosts: Array.isArray(value.sideCosts) ? value.sideCosts.filter(validSideCost) : [],
  };
}

/** Everything the plan asks to be produced, in phase order. */
export function planItems(plan) {
  const out = [];
  const characters = Array.isArray(plan?.characters) ? plan.characters : [];
  const scenes = Array.isArray(plan?.scenes) ? plan.scenes : [];
  for (const character of characters) {
    const ref = safeRef(character?.id);
    if (ref) out.push({ id: `char:${ref}`, kind: 'character', ref, phase: 'characters', label: character.name || ref, deps: [] });
  }
  for (const scene of scenes) {
    const ref = safeRef(scene?.id);
    if (!ref) continue;
    const deps = (Array.isArray(scene.characterIds) ? scene.characterIds : []).map(safeRef).filter(Boolean).map(id => `char:${id}`)
      .filter(id => out.some(item => item.id === id));
    out.push({ id: `still:${ref}`, kind: 'still', ref, phase: 'stills', label: ref, deps });
  }
  for (const scene of scenes) {
    const ref = safeRef(scene?.id);
    // A clip covers the scene inside the model's limits; its price follows its seconds.
    if (ref && scene.kind === 'video') out.push({ id: `video:${ref}`, kind: 'video', ref, phase: 'video', label: ref, deps: [`still:${ref}`], seconds: clipSeconds(scene.durationSec) });
  }
  // Sound: one item per mix track, so a result lands on exactly one track. The text is what is sent (and, for narration, billed per character).
  for (const slot of mixSlots(plan)) {
    if (slot.role === 'music' && !slot.text) continue;
    const id = `audio:${slot.id}`;
    if (!isItemId(id) || out.some(item => item.id === id)) continue;
    const prompt = audioPromptFor(plan, slot);
    if (!prompt) continue;
    const scene = slot.sceneId ? scenes.find(s => s?.id === slot.sceneId) : null;
    out.push({ id, kind: 'audio', ref: slot.id, phase: 'audio', role: slot.role, sceneId: slot.sceneId, label: slot.role === 'music' ? 'music' : `${slot.sceneId} · ${slot.role === 'sfx' ? slot.name : 'narration'}`,
      deps: [], prompt, ...(slot.role === 'narration' ? { chars: prompt.length } : {}), ...(slot.role === 'sfx' ? { seconds: sfxSeconds(scene?.durationSec) } : {}) });
  }
  return out;
}

/**
 * Unit price per kind. `prices.imageUsd`/`videoClipUsd` are the app's known Wiro
 * prices (null when unknown); unknown prices fall back to the design estimate and
 * are marked unverified ("≈ doğrulanmamış").
 */
export function unitPrice(kind, prices = {}, seconds = null, audio = null) {
  if (kind === 'character' || kind === 'still') {
    const known = Number.isFinite(prices.imageUsd) && prices.imageUsd > 0;
    return { usd: known ? prices.imageUsd : DESIGN_PRICES.imageUsd, verified: known };
  }
  if (kind === 'video') {
    const known = Number.isFinite(prices.videoClipUsd) && prices.videoClipUsd > 0;
    const base = known ? prices.videoClipUsd : DESIGN_PRICES.videoClipUsd;
    return { usd: Number.isFinite(seconds) && seconds > 0 ? clipPrice(base, seconds) : base, verified: known };
  }
  if (kind === 'audio') return audioPrice(prices.audio, audio);
  return { usd: null, verified: false };
}

/**
 * Wiro audio prices (generate/store.mjs FACTORY_AUDIO): narration bills every
 * prompt character (rounded up to $0.0001, never under-quoted), music is one
 * request, a sound effect is quoted at its published upper bound (unverified).
 */
export function audioPrice(rules, item) {
  const valid = value => Number.isFinite(value) && value > 0;
  if (!rules || !item) return { usd: null, verified: false };
  if (item.role === 'narration') return valid(rules.ttsUsdPerChar) && Number.isSafeInteger(item.chars) && item.chars > 0 ? { usd: Math.ceil(item.chars * rules.ttsUsdPerChar * 10000 - 1e-9) / 10000, verified: true } : { usd: null, verified: false };
  if (item.role === 'music') return valid(rules.musicUsd) ? { usd: rules.musicUsd, verified: true } : { usd: null, verified: false };
  if (item.role === 'sfx') return valid(rules.sfxMaxUsd) ? { usd: rules.sfxMaxUsd, verified: false } : { usd: null, verified: false };
  return { usd: null, verified: false };
}

export const latestAttempt = item => (item?.attempts?.length ? item.attempts[item.attempts.length - 1] : null);
export const selectedAttempt = item => {
  if (!item?.attempts?.length) return null;
  const chosen = item.selected != null ? item.attempts.find(a => a.n === item.selected && a.status === STATUS.DONE) : null;
  return chosen ?? [...item.attempts].reverse().find(a => a.status === STATUS.DONE) ?? null;
};
/** Whether a result was made for (or accepted under) this plan generation. Null on either side means "any" (carried, legacy). */
export const isCurrent = (attempt, planGeneration) => !!attempt && (attempt.planGeneration == null || planGeneration == null || attempt.planGeneration === planGeneration);
/**
 * A dependency is ready when its item has a finished, selected result for the
 * current plan and is locked (sheet locked, still approved). A lock from an
 * older plan does not count: the same id may now describe other content.
 */
export const isReady = (item, planGeneration = null) => !!item?.locked && !!selectedAttempt(item)?.asset && isCurrent(selectedAttempt(item), planGeneration);

/** What an item still needs: nothing (has a current result or a run), or a new attempt. */
export function itemNeed(item, planGeneration) {
  const latest = latestAttempt(item);
  const done = selectedAttempt(item);
  const current = isCurrent(done, planGeneration);
  if (item?.locked && done && current) return 'locked';
  if (latest && (IN_FLIGHT.has(latest.status) || PENDING.has(latest.status))) return 'in_flight';
  if (done && current) return 'done';
  return 'needed';
}

/**
 * Money on this project. spent = finished and charged; inFlight = sent, not finished;
 * pending = approved, not sent. Unknown actual costs (and failures with an unknown charge) count at their estimate.
 */
export function budgetView(production, capUsd) {
  let spent = 0, inFlight = 0, pending = 0, spentApprox = false, side = 0;
  // Paid calls outside production (Gemini, Apify) are spent money of the episode too.
  for (const entry of production.sideCosts ?? []) { side += entry.usd; if (entry.approx) spentApprox = true; }
  spent += side;
  for (const item of Object.values(production.items)) {
    for (const attempt of item.attempts ?? []) {
      const estimate = Number.isFinite(attempt.estimateUsd) ? attempt.estimateUsd : 0;
      // A failure whose charge is unknown (it was sent and may have been billed) counts as spent at its estimate.
      const maybeCharged = attempt.status === STATUS.FAILED && attempt.charged == null && attempt.submittedAt != null;
      if (attempt.status === STATUS.DONE || (TERMINAL.has(attempt.status) && attempt.charged === true) || maybeCharged) {
        if (Number.isFinite(attempt.actualUsd)) spent += attempt.actualUsd; else { spent += estimate; spentApprox = true; }
      } else if (IN_FLIGHT.has(attempt.status)) inFlight += estimate;
      else if (PENDING.has(attempt.status)) pending += estimate;
    }
  }
  const cap = Number.isFinite(capUsd) && capUsd > 0 ? capUsd : null;
  const committed = round4(spent + inFlight);
  return { capUsd: cap, spentUsd: round4(spent), inFlightUsd: round4(inFlight), pendingUsd: round4(pending), committedUsd: committed, spentApprox, sideUsd: round4(side) };
}

/** Kinds without an adapter (or without Wiro keys for audio) are listed, never quoted. */
export const UNAVAILABLE_REASON = Object.freeze({
  audio: { code: 'no_audio_path', tr: 'Ses üretim yolu bu oturumda yok; Ses adımında kendi dosyanı yükle ya da kütüphaneden seç. Ücretsiz.', en: 'The audio generation path is not available in this session; upload your own file or pick one from the library in the Audio step. Free.' },
  audio_no_wiro: { code: 'no_wiro', tr: 'Ses üretimi için Wiro anahtarını ekle (Sağlayıcı anahtarları). Bu arada kendi dosyanı yükleyebilirsin.', en: 'Add your Wiro key (Provider keys) to generate audio. You can upload your own file meanwhile.' },
  no_price: { code: 'no_price', tr: 'Bu kalemin fiyatı bilinmiyor; sepete girmez.', en: 'This item has no known price; it is not added to the cart.' },
  image: { code: 'no_image_path', tr: 'Görsel üretim yolu bu oturumda yok.', en: 'The image generation path is not available in this session.' },
  video: { code: 'no_video_path', tr: 'Video üretim yolu bu oturumda yok.', en: 'The video generation path is not available in this session.' },
});

/**
 * The cart: lines for a new attempt of each requested item, priced.
 * request.items: explicit item ids (a regenerate is allowed for a finished item);
 * request.phases: every still-needed item of these phases. Without a request,
 * cart mode asks for everything needed and stepwise mode for the first phase with work.
 * Stepwise quotes never span two phases.
 */
export function buildQuote({ plan, planGeneration = null, production, prices, paymentMode = 'cart', capUsd = null, available = {}, reasons = {}, request = {} }) {
  const items = planItems(plan);
  const byId = new Map(items.map(item => [item.id, item]));
  const explicit = new Set((Array.isArray(request.items) ? request.items : []).filter(id => byId.has(id)));
  const needOf = item => itemNeed(production.items[item.id], planGeneration);
  let phases = Array.isArray(request.phases) ? request.phases.filter(phase => PHASES.includes(phase)) : null;
  if (!phases && !explicit.size) {
    phases = paymentMode === 'stepwise'
      ? [PHASES.find(phase => items.some(item => item.phase === phase && available[ADAPTER_OF[item.kind]] && needOf(item) === 'needed'))].filter(Boolean)
      : [...PHASES];
  }
  const wanted = items.filter(item => explicit.has(item.id) || phases?.includes(item.phase));
  const lines = [], skipped = [], unavailable = [];
  for (const item of wanted) {
    const lane = ADAPTER_OF[item.kind];
    if (!available[lane]) { unavailable.push({ itemId: item.id, kind: item.kind, ...UNAVAILABLE_REASON[reasons[lane] ?? (item.kind === 'audio' ? 'audio' : lane)] }); continue; }
    const need = needOf(item);
    const isExplicit = explicit.has(item.id);
    if (need === 'locked' || need === 'in_flight' || (need === 'done' && !isExplicit)) { skipped.push({ itemId: item.id, reason: need }); continue; }
    const price = unitPrice(item.kind, prices, item.seconds ?? null, item);
    if (!Number.isFinite(price.usd)) { unavailable.push({ itemId: item.id, kind: item.kind, ...UNAVAILABLE_REASON.no_price }); continue; }
    const state = production.items[item.id];
    lines.push({ itemId: item.id, n: (state?.attempts?.length ?? 0) + 1, kind: item.kind, phase: item.phase, ref: item.ref, label: item.label, ...(item.seconds ? { seconds: item.seconds } : {}),
      ...(item.kind === 'audio' ? { role: item.role, prompt: item.prompt, ...(item.chars ? { chars: item.chars } : {}) } : {}),
      estimateUsd: round4(price.usd), verified: price.verified, regenerate: !!selectedAttempt(state) });
  }
  let selectedLines = lines;
  let phase = null;
  if (paymentMode === 'stepwise' && lines.length) {
    phase = PHASES.find(p => lines.some(line => line.phase === p));
    selectedLines = lines.filter(line => line.phase === phase);
    for (const line of lines) if (line.phase !== phase) skipped.push({ itemId: line.itemId, reason: 'next_step' });
  }
  const totalUsd = sum(selectedLines.map(line => line.estimateUsd));
  const budget = budgetView(production, capUsd);
  const afterUsd = round4(budget.committedUsd + budget.pendingUsd + totalUsd);
  return {
    mode: paymentMode, phase, lines: selectedLines, totalUsd,
    approximate: selectedLines.some(line => !line.verified),
    skipped, unavailable,
    budget: { ...budget, afterUsd, exceeds: budget.capUsd != null && afterUsd > budget.capUsd + EPS },
  };
}

/**
 * Checks a client approval against a fresh quote of the same items. Returns
 * { ok: true, lines, totalUsd, exceeds } or { ok: false, code }. The client must name
 * every line with the attempt number it saw and the exact total it was shown.
 */
export function checkApproval({ quoteFor, lines, totalUsd, allowOverCap, paymentMode }) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 200) return { ok: false, code: 'empty' };
  if (!Number.isFinite(totalUsd)) return { ok: false, code: 'quote_changed' };
  const ids = lines.map(line => line?.itemId);
  if (ids.some(id => !isItemId(id)) || new Set(ids).size !== ids.length) return { ok: false, code: 'invalid' };
  const fresh = quoteFor(ids);
  if (fresh.unavailable.some(entry => ids.includes(entry.itemId))) return { ok: false, code: 'unavailable', quote: fresh };
  const byId = new Map(fresh.lines.map(line => [line.itemId, line]));
  const accepted = [];
  for (const line of lines) {
    const priced = byId.get(line.itemId);
    if (!priced || priced.n !== line.n) return { ok: false, code: 'quote_changed', quote: fresh };
    // Audio is sent exactly as priced (narration bills per character): the server's text, never the client's.
    const own = typeof line.prompt === 'string' && line.prompt.trim() ? line.prompt.trim().slice(0, 8000) : null;
    accepted.push({ ...priced, basePrompt: priced.kind === 'audio' ? priced.prompt : own });
  }
  if (paymentMode === 'stepwise' && new Set(accepted.map(line => line.phase)).size > 1) return { ok: false, code: 'stepwise_one_phase', quote: fresh };
  const total = sum(accepted.map(line => line.estimateUsd));
  if (Math.abs(total - totalUsd) > 0.00005) return { ok: false, code: 'quote_changed', quote: fresh };
  const after = round4(fresh.budget.committedUsd + fresh.budget.pendingUsd + total);
  const exceeds = fresh.budget.capUsd != null && after > fresh.budget.capUsd + EPS;
  if (exceeds && allowOverCap !== true) return { ok: false, code: 'over_budget', quote: { ...fresh, lines: accepted, totalUsd: total, budget: { ...fresh.budget, afterUsd: after, exceeds } } };
  return { ok: true, lines: accepted, totalUsd: total, exceeds };
}

/**
 * Server-side gate before any adapter call: the attempt must be listed, at its
 * estimate, in a recorded approval whose total is the sum of its lines.
 * Returns null when authorized, otherwise a reason code.
 */
export function authorizeAttempt(production, itemId, attempt) {
  if (!attempt?.approvalId) return 'no_approval';
  const approval = production.approvals.find(entry => entry.id === attempt.approvalId);
  if (!approval) return 'no_approval';
  const line = approval.lines.find(entry => entry.itemId === itemId && entry.n === attempt.n);
  if (!line) return 'not_in_approval';
  if (Math.abs(line.estimateUsd - attempt.estimateUsd) > EPS) return 'estimate_mismatch';
  if (Math.abs(sum(approval.lines.map(entry => entry.estimateUsd)) - approval.totalUsd) > 0.00005) return 'total_mismatch';
  return null;
}

/** Budget gate at send time: finished + running costs plus this attempt must stay under the cap, unless approved over it. */
export function overCapAtSubmit(production, capUsd, attempt, approval) {
  const budget = budgetView(production, capUsd);
  if (budget.capUsd == null || approval?.allowOverCap) return false;
  return budget.committedUsd + (attempt.estimateUsd ?? 0) > budget.capUsd + EPS;
}
