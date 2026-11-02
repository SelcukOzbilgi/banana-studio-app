// Fork: Content Factory generation core (engine). Approvals, the send loop,
// polling, cancel/retry/select/lock. Provider work goes through injected
// adapters (adapters.mjs wires the app's existing image queue and Seedance
// route; tests pass fakes), so this file never talks to a provider itself.
//
// Money rules, enforced here and nowhere else:
// 1. An attempt is sent only if a recorded approval lists (itemId, n) at the
//    attempt's estimate and the approval's total is the sum of its lines.
// 2. Before sending, finished + running costs plus this attempt must stay under
//    the budget cap, unless the user approved going over it; otherwise the
//    attempt pauses (paused_budget) and waits for an extra approval.
// 3. The durable "submitting" marker is written before the adapter is called;
//    a marked attempt is only ever observed (polled), never sent again, also
//    after a restart. A retry is a new attempt and needs its own approval.

import { randomUUID } from 'node:crypto';
import { getBudgetCapUsd } from '../../../../src/lib/contentFactory/budget.ts';
import { resolveFormat } from '../plan/formats/index.mjs';
import { planStateFormat } from '../styles/format.mjs';
import { composeCharacterSheetPrompt, composeNegativePrompt, composeSceneImagePrompt } from '../plan/compose.mjs';
import { clipRequest } from '../av/clips.mjs';
import { DEFAULT_VOICE, audioRun, isVoice, narrationLanguage } from '../av/audio.mjs';
import { mixSlots, normalizeMix } from '../av/mix.mjs';
import {
  ADAPTER_OF, IN_FLIGHT, PENDING, PHASES, STATUS, TERMINAL, attemptGenerationId, authorizeAttempt, budgetView, buildQuote, checkApproval,
  isCurrent, isItemId, isReady, latestAttempt, normalizeProduction, overCapAtSubmit, planItems, round4, selectedAttempt, unitPrice,
} from './model.mjs';
import { FACTORY_AUDIO, ProductionError, activeProjects, ensureEpisodeFolders, factoryUnitPrices, mutateProduction, readFactoryProject } from './store.mjs';

/** Parallel sends per lane. Wiro images take ~20–40 s and clips ~3 min, so stills and clips run side by side; the budget cap is checked per send. */
export const DEFAULT_LIMITS = Object.freeze({ image: 6, video: 3, audio: 3 });
const LOCKABLE = new Set(['character', 'still']);
const MAX_PROMPT = 8000;
/**
 * A "submitting" marker older than this belongs to a process that stopped (an
 * adapter answers within ~2 minutes). Younger ones may belong to another live
 * app build on the same workspace and are left to it.
 */
export const SUBMIT_GRACE_MS = 5 * 60_000;

const hasWork = production => Object.values(production.items).some(item => (item.attempts ?? []).some(a => !TERMINAL.has(a.status)));
const clean = text => (typeof text === 'string' ? text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').slice(0, 300) : '');
const errorOf = (code, message) => ({ code, message: clean(message) || code });

/**
 * @param {{
 *   workspace: any,
 *   adapters?: { image?: Adapter, video?: Adapter, audio?: Adapter },
 *   prices?: () => { imageUsd: number|null, videoClipUsd: number|null },
 *   clock?: { now(): number },
 *   limits?: { image?: number, video?: number, audio?: number },
 *   pollMs?: number,
 *   log?: (line: string) => void,
 * }} options
 * Adapter: { submit(job) → { status: 'accepted'|'rejected'|'deferred'|'unknown', error?, retryAfterMs? },
 *            poll(job) → { status: 'running'|'done'|'failed'|'missing'|'unknown', asset?, actualUsd?, error?, charged? },
 *            cancel?(job) → { cancelled: boolean } }
 */
export function createGenerationCore({ workspace, adapters = {}, prices = () => factoryUnitPrices(workspace), clock = { now: () => Date.now() }, limits = {}, pollMs = 3000, log = () => {} }) {
  const caps = { ...DEFAULT_LIMITS, ...limits };
  /** Audio also needs the Wiro keys (its adapter calls Wiro itself); without them its items say "add your Wiro key". */
  const availability = () => {
    const audioReady = !!adapters.audio && adapters.audio.ready?.() !== false;
    return { available: { image: !!adapters.image, video: !!adapters.video, audio: audioReady }, reasons: adapters.audio && !audioReady ? { audio: 'audio_no_wiro' } : {} };
  };
  /** generationId → last poll time (memory only). */
  const polled = new Map();
  /** Attempts whose adapter call is running in this process. */
  const busy = new Set();
  let ticking = null, timer = null;

  const context = project => {
    const state = project.planState;
    const plan = state?.plan ?? null;
    return {
      plan, format: (state?.style ? planStateFormat(state) : null) ?? resolveFormat(state?.formatId ?? plan?.formatId ?? null), planGeneration: state?.generation ?? null,
      paymentMode: project.paymentMode === 'stepwise' ? 'stepwise' : 'cart', capUsd: getBudgetCapUsd(project),
    };
  };
  const quoteOf = (project, production, request, mode) => {
    const ctx = context(project);
    if (!ctx.plan) throw new ProductionError('no_plan', 409);
    const { available, reasons } = availability();
    return buildQuote({ plan: ctx.plan, planGeneration: ctx.planGeneration, production, prices: prices(), paymentMode: mode ?? ctx.paymentMode, capUsd: ctx.capUsd, available, reasons, request });
  };

  // ── Reads ────────────────────────────────────────────────────────────────

  function view(projectId) {
    const project = readFactoryProject(workspace, projectId);
    if (!project) throw new ProductionError('not_found', 404);
    const ctx = context(project);
    const production = normalizeProduction(project.production);
    const items = ctx.plan ? planItems(ctx.plan) : [];
    const budget = budgetView(production, ctx.capUsd);
    const cart = ctx.plan ? quoteOf(project, production, {}) : null;
    // "Kalan tahmin": every still-needed item of every phase, priced (not just the next step).
    const remaining = ctx.plan ? quoteOf(project, production, { phases: [...PHASES] }, 'cart') : null;
    const unit = prices();
    return {
      projectId: project.id, revision: production.revision, paymentMode: ctx.paymentMode, planGeneration: ctx.planGeneration,
      available: availability().available, folder: production.folder,
      unitPrices: { image: unitPrice('still', unit), video: unitPrice('video', unit, 5), ...(unit.audio ? { audio: { ...unit.audio, models: { narration: FACTORY_AUDIO.narration.slug, music: FACTORY_AUDIO.music.slug, sfx: FACTORY_AUDIO.sfx.slug } } } : {}) },
      items: items.map(item => publicItem(item, production.items[item.id], ctx.planGeneration, unit)),
      budget: { ...budget, approvedUsd: round4(budget.pendingUsd + budget.inFlightUsd), remainingUsd: remaining?.totalUsd ?? 0, remainingApprox: !!remaining?.approximate },
      cart,
      // What each clip request will be before it is paid for (clip inspector): prompt, seconds, aspect, model.
      clips: ctx.plan ? Object.fromEntries(items.filter(item => item.kind === 'video').map(item => {
        const scene = ctx.plan.scenes.find(s => s.id === item.ref);
        return [item.ref, scene ? clipRequest(ctx.plan, scene) : null];
      }).filter(([, request]) => request)) : {},
      active: hasWork(production),
    };
  }
  // Records come freshly parsed from the store, so a normalized copy is safe to read.
  const normalize = value => normalizeProduction(value);

  const mediaUrl = key => { try { return workspace.mediaUrl(key); } catch { return null; } };
  function publicItem(planItem, item, planGeneration, unit) {
    const selected = selectedAttempt(item);
    // Audio: what one new run of this track costs and sends (shown on its row before it is added to the cart).
    const audio = planItem.kind === 'audio' ? { role: planItem.role, prompt: planItem.prompt, seconds: planItem.seconds ?? null, chars: planItem.chars ?? null, quote: unitPrice('audio', unit, null, planItem) } : {};
    return {
      id: planItem.id, kind: planItem.kind, ref: planItem.ref, phase: planItem.phase, label: planItem.label, deps: planItem.deps, ...audio,
      locked: !!item?.locked, selected: selected?.n ?? null,
      stale: !!selected && selected.planGeneration != null && planGeneration != null && selected.planGeneration !== planGeneration,
      attempts: (item?.attempts ?? []).map(a => ({
        n: a.n, status: a.status, estimateUsd: a.estimateUsd, verified: !!a.verified, actualUsd: a.actualUsd ?? null, charged: a.charged ?? null,
        basePrompt: a.basePrompt ?? null, createdAt: a.createdAt ?? null, submittedAt: a.submittedAt ?? null, finishedAt: a.finishedAt ?? null,
        waitReason: a.waitReason ?? null, error: a.error ?? null, planGeneration: a.planGeneration ?? null, fullPrompt: a.fullPrompt ?? null, ...(a.voice ? { voice: a.voice } : {}),
        asset: a.asset ? { ...a.asset, url: mediaUrl(a.asset.storagePath) } : null,
      })),
    };
  }

  function quote(projectId, request = {}) {
    const project = readFactoryProject(workspace, projectId);
    if (!project) throw new ProductionError('not_found', 404);
    const items = Array.isArray(request.items) ? request.items.filter(isItemId).slice(0, 200) : undefined;
    const phases = Array.isArray(request.phases) ? request.phases.filter(p => PHASES.includes(p)) : undefined;
    return quoteOf(project, normalize(project.production), { ...(items ? { items } : {}), ...(phases ? { phases } : {}) });
  }

  // ── Approval ────────────────────────────────────────────────────────────

  /**
   * Records an approval for exactly `lines` ([{ itemId, n, prompt? }]) at
   * `totalUsd` and queues one attempt per line. Over the cap it needs allowOverCap.
   */
  function approve(projectId, { lines, totalUsd, allowOverCap = false } = {}) {
    const now = clock.now();
    const { result } = mutateProduction(workspace, projectId, (production, project) => {
      const ctx = context(project);
      if (!ctx.plan) throw new ProductionError('no_plan', 409);
      const check = checkApproval({
        quoteFor: ids => quoteOf(project, production, { items: ids, phases: [] }, 'cart'),
        lines, totalUsd, allowOverCap, paymentMode: ctx.paymentMode,
      });
      if (!check.ok) throw new ProductionError(check.code, check.code === 'over_budget' ? 402 : check.code === 'invalid' || check.code === 'empty' ? 400 : 409, check.quote ?? null);
      const approval = {
        id: randomUUID(), at: now, mode: ctx.paymentMode, phase: ctx.paymentMode === 'stepwise' ? check.lines[0].phase : null,
        lines: check.lines.map(line => ({ itemId: line.itemId, n: line.n, estimateUsd: line.estimateUsd })),
        totalUsd: check.totalUsd, allowOverCap: !!(check.exceeds && allowOverCap), capUsd: ctx.capUsd,
      };
      production.approvals.push(approval);
      // The narrator voice is the episode's choice at approval time; a later change applies to new runs only.
      const savedVoice = normalizeMix(project.mix).voice;
      const voice = isVoice(savedVoice) ? savedVoice : DEFAULT_VOICE;
      for (const line of check.lines) {
        const item = production.items[line.itemId] ??= { id: line.itemId, kind: line.kind, ref: line.ref, locked: false, selected: null, attempts: [] };
        item.attempts.push({
          n: line.n, status: STATUS.QUEUED, approvalId: approval.id, estimateUsd: line.estimateUsd, verified: line.verified,
          basePrompt: line.basePrompt, planGeneration: ctx.planGeneration, ...(line.seconds ? { seconds: line.seconds } : {}), ...(line.role === 'narration' ? { voice } : {}),
          generationId: attemptGenerationId(project.id, line.itemId, line.n),
          createdAt: now, submittedAt: null, finishedAt: null, actualUsd: null, charged: null, asset: null, error: null, waitReason: null,
        });
      }
      // Gallery folders exist before anything is paid for, so every result lands there.
      ensureEpisodeFolders(workspace, project, production, now);
      const projectPatch = ['setup', 'plan'].includes(project.step) ? { step: 'frames', updatedAt: Math.max(now, project.updatedAt + 1) } : null;
      return { approval, ...(projectPatch ? { projectPatch } : {}) };
    });
    log(`[content-factory] approved lines=${result.approval.lines.length} total=${result.approval.totalUsd} overCap=${result.approval.allowOverCap}`);
    wake();
    return result.approval;
  }

  /** Extra approval for attempts paused by the budget cap: the user confirms the new total and going over the cap. */
  function approveOverCap(projectId, { itemIds, totalUsd } = {}) {
    const now = clock.now();
    const { result } = mutateProduction(workspace, projectId, (production, project) => {
      const ids = Array.isArray(itemIds) ? itemIds.filter(isItemId) : [];
      const paused = ids.map(id => ({ id, attempt: latestAttempt(production.items[id]) }));
      if (!paused.length || paused.some(entry => entry.attempt?.status !== STATUS.PAUSED)) throw new ProductionError('quote_changed', 409);
      const total = round4(paused.reduce((sum, entry) => sum + entry.attempt.estimateUsd, 0));
      if (!Number.isFinite(totalUsd) || Math.abs(total - totalUsd) > 0.00005) throw new ProductionError('quote_changed', 409);
      const approval = { id: randomUUID(), at: now, mode: context(project).paymentMode, phase: null, resume: true,
        lines: paused.map(entry => ({ itemId: entry.id, n: entry.attempt.n, estimateUsd: entry.attempt.estimateUsd })), totalUsd: total, allowOverCap: true, capUsd: getBudgetCapUsd(project) };
      production.approvals.push(approval);
      for (const entry of paused) Object.assign(entry.attempt, { status: STATUS.QUEUED, approvalId: approval.id, waitReason: null });
      return { approval };
    });
    wake();
    return result.approval;
  }

  // ── Per-item actions ────────────────────────────────────────────────────

  async function cancel(projectId, itemId) {
    if (!isItemId(itemId)) throw new ProductionError('invalid', 400);
    const now = clock.now();
    const first = mutateProduction(workspace, projectId, production => {
      const attempt = latestAttempt(production.items[itemId]);
      if (!attempt || TERMINAL.has(attempt.status)) return { unchanged: true, outcome: { cancelled: false, reason: 'nothing' } };
      if (PENDING.has(attempt.status)) {
        Object.assign(attempt, { status: STATUS.CANCELLED, charged: false, finishedAt: now, waitReason: null });
        return { outcome: { cancelled: true } };
      }
      return { unchanged: true, outcome: { cancelled: false, reason: 'already_sent' }, attempt: { ...attempt } };
    }).result;
    if (first.outcome.cancelled || first.outcome.reason !== 'already_sent') return first.outcome;
    // Sent (or being sent): only the adapter can stop it, and only before the provider has it.
    const item = readFactoryProject(workspace, projectId)?.production?.items?.[itemId];
    const adapter = adapters[ADAPTER_OF[item?.kind]];
    let stopped = false;
    try { stopped = !!(await adapter?.cancel?.({ generationId: first.attempt.generationId, itemId, kind: item?.kind }))?.cancelled; }
    catch { stopped = false; }
    if (!stopped) return { cancelled: false, reason: 'already_sent' };
    mutateProduction(workspace, projectId, production => {
      const attempt = latestAttempt(production.items[itemId]);
      if (attempt?.n !== first.attempt.n || TERMINAL.has(attempt.status)) return { unchanged: true };
      Object.assign(attempt, { status: STATUS.CANCELLED, charged: false, finishedAt: clock.now() });
      return {};
    });
    return { cancelled: true };
  }

  /**
   * Retry never sends anything by itself. An attempt that was sent (or may have
   * been) is observed, not repeated; a finished one stays; a failed or cancelled
   * item gets a one-line quote that needs its own approval.
   */
  function retry(projectId, itemId) {
    if (!isItemId(itemId)) throw new ProductionError('invalid', 400);
    const project = readFactoryProject(workspace, projectId);
    if (!project) throw new ProductionError('not_found', 404);
    const production = normalize(project.production);
    const attempt = latestAttempt(production.items[itemId]);
    if (attempt && (IN_FLIGHT.has(attempt.status) || PENDING.has(attempt.status))) return { status: 'in_flight', n: attempt.n };
    if (attempt?.status === STATUS.DONE) return { status: 'done', n: attempt.n };
    return { status: 'needs_approval', quote: quoteOf(project, production, { items: [itemId], phases: [] }) };
  }

  function select(projectId, itemId, n) {
    if (!isItemId(itemId) || !Number.isSafeInteger(n)) throw new ProductionError('invalid', 400);
    mutateProduction(workspace, projectId, production => {
      const item = production.items[itemId];
      if (item?.locked) throw new ProductionError('locked', 409);
      const attempt = item?.attempts?.find(a => a.n === n);
      if (!attempt || attempt.status !== STATUS.DONE || !attempt.asset) throw new ProductionError('not_done', 409);
      item.selected = n;
      return {};
    });
    return true;
  }

  function lock(projectId, itemId, locked) {
    if (!isItemId(itemId) || typeof locked !== 'boolean') throw new ProductionError('invalid', 400);
    mutateProduction(workspace, projectId, (production, project) => {
      const item = production.items[itemId];
      if (!item || !LOCKABLE.has(item.kind)) throw new ProductionError('not_lockable', 400);
      if (locked && !selectedAttempt(item)?.asset) throw new ProductionError('not_done', 409);
      if (locked && item.selected == null) item.selected = selectedAttempt(item).n;
      // Locking accepts the shown result for the current plan, also one made under an older plan.
      if (locked) { const chosen = selectedAttempt(item); const generation = project.planState?.generation ?? null; if (generation != null && chosen.planGeneration != null) chosen.planGeneration = generation; }
      item.locked = locked;
      return {};
    });
    wake();
    return true;
  }

  // ── The send / poll loop ────────────────────────────────────────────────

  /** Job payload for an adapter: prompts are composed in code from the plan and the format card. */
  function buildJob(project, production, item, attempt, ctx) {
    const { plan, format } = ctx;
    const avoid = format ? `\n\nAvoid: ${composeNegativePrompt(format)}` : '';
    const base = { projectId: project.id, itemId: item.id, kind: item.kind, n: attempt.n, generationId: attempt.generationId, folderId: production.folder?.episodeFolderId ?? null, label: `${project.seriesTitle || 'Content Factory'} #${project.episodeNumber} · ${item.id}` };
    if (item.kind === 'audio') {
      // The approved text (narration is billed per character of it), cue length and voice; never re-read from a later plan edit.
      const slot = mixSlots(plan).find(entry => entry.id === item.ref);
      if (!slot || !attempt.basePrompt) return null;
      const run = audioRun(slot.role, { prompt: attempt.basePrompt, seconds: attempt.seconds ?? null, voice: attempt.voice ?? DEFAULT_VOICE, languageCode: narrationLanguage(project, plan) }, FACTORY_AUDIO);
      return { ...base, role: slot.role, trackId: slot.id, prompt: run.fields.prompt, slug: run.slug, fields: run.fields };
    }
    if (item.kind === 'character') {
      const character = plan.characters.find(c => c.id === item.ref);
      if (!character) return null;
      const look = attempt.basePrompt ?? character.lockedLook;
      const prompt = format ? composeCharacterSheetPrompt({ ...character, lockedLook: look }, format) : look;
      return { ...base, prompt: `${prompt}${avoid}`.slice(0, MAX_PROMPT), aspectRatio: '16:9', references: [] };
    }
    const scene = plan.scenes.find(s => s.id === item.ref);
    if (!scene) return null;
    if (item.kind === 'still') {
      const scenePrompt = attempt.basePrompt ?? scene.imagePrompt;
      const prompt = format ? composeSceneImagePrompt(plan, { ...scene, imagePrompt: scenePrompt }, format) : scenePrompt;
      const references = scene.characterIds.map((id, index) => {
        const sheet = selectedAttempt(production.items[`char:${id}`]);
        // A sheet made for an older plan is never a reference: the character may look different now.
        if (!isCurrent(sheet, ctx.planGeneration)) return null;
        const character = plan.characters.find(c => c.id === id);
        return sheet?.asset ? { id: `sheet-${id}`.slice(0, 120), storagePath: sheet.asset.storagePath, personId: index + 1, personName: (character?.name ?? id).slice(0, 40) } : null;
      }).filter(Boolean);
      return { ...base, prompt: `${prompt}${avoid}`.slice(0, MAX_PROMPT), aspectRatio: plan.aspectRatio || '9:16', references };
    }
    if (item.kind === 'video') {
      // The approved still is the first frame; the locked looks go into the prompt (av/clips.mjs).
      const still = selectedAttempt(production.items[`still:${scene.id}`]);
      const request = clipRequest(plan, scene, { motion: attempt.basePrompt ?? scene.videoPrompt ?? '' });
      // The approved length is what was priced; a later scene edit never makes a longer (dearer) clip.
      return { ...base, prompt: request.prompt.slice(0, MAX_PROMPT), aspectRatio: request.aspectRatio, durationSec: attempt.seconds ?? request.durationSec, model: request.model, quality: request.quality,
        firstFrame: still?.asset ? { storagePath: still.asset.storagePath } : null };
    }
    return { ...base, prompt: '' };
  }

  /** Why a queued attempt cannot be sent yet (dependencies), or null. */
  function waitReason(production, planItem, planGeneration = null) {
    for (const dep of planItem.deps) {
      if (!isReady(production.items[dep], planGeneration)) return dep.startsWith('char:') ? 'needs_locked_sheet' : 'needs_locked_still';
    }
    return null;
  }

  /** Mark → call → record. Returns after the adapter answered. */
  async function send(projectId, itemId, n) {
    const key = `${projectId}|${itemId}|${n}`;
    if (busy.has(key)) return;
    busy.add(key);
    try {
      const now = clock.now();
      const marked = mutateProduction(workspace, projectId, (production, project) => {
        const ctx = context(project);
        const item = production.items[itemId];
        const attempt = item?.attempts?.find(a => a.n === n);
        if (!attempt || attempt.status !== STATUS.QUEUED || (attempt.retryAt && attempt.retryAt > now)) return { unchanged: true };
        const denied = authorizeAttempt(production, itemId, attempt);
        if (denied) {
          Object.assign(attempt, { status: STATUS.FAILED, charged: false, finishedAt: now, error: errorOf('not_authorized', `No recorded approval covers this attempt (${denied}); nothing was sent.`) });
          return {};
        }
        const planItem = ctx.plan && planItems(ctx.plan).find(entry => entry.id === itemId);
        if (!planItem) {
          Object.assign(attempt, { status: STATUS.CANCELLED, charged: false, finishedAt: now, error: errorOf('not_in_plan', 'This item is no longer in the plan; nothing was sent.') });
          return {};
        }
        // Approved against an older plan (the plan was rewritten since): its scene ids may now mean other scenes. Never sent.
        if (attempt.planGeneration != null && ctx.planGeneration != null && attempt.planGeneration !== ctx.planGeneration) {
          Object.assign(attempt, { status: STATUS.CANCELLED, charged: false, finishedAt: now, waitReason: null, error: errorOf('plan_changed', 'The plan was rewritten after this was approved; nothing was sent.') });
          return {};
        }
        const reason = waitReason(production, planItem, ctx.planGeneration);
        if (reason) { if (attempt.waitReason === reason) return { unchanged: true }; attempt.waitReason = reason; return {}; }
        const approval = production.approvals.find(entry => entry.id === attempt.approvalId);
        if (overCapAtSubmit(production, ctx.capUsd, attempt, approval)) {
          Object.assign(attempt, { status: STATUS.PAUSED, waitReason: 'budget_cap' });
          return {};
        }
        const job = buildJob(project, production, item, attempt, ctx);
        if (!job) { Object.assign(attempt, { status: STATUS.CANCELLED, charged: false, finishedAt: now, error: errorOf('not_in_plan', 'This item is no longer in the plan; nothing was sent.') }); return {}; }
        // Durable marker first: from here on this attempt is only observed.
        Object.assign(attempt, { status: STATUS.SUBMITTING, submittedAt: now, waitReason: null, fullPrompt: job.prompt.slice(0, 4000), referenceIds: (job.references ?? []).map(ref => ref.id) });
        return { job };
      });
      const job = marked.result?.job;
      if (!job) return;
      const adapter = adapters[ADAPTER_OF[job.kind]];
      let answer;
      try { answer = await adapter.submit(job); }
      catch (error) { answer = { status: 'unknown', error: error?.message ?? 'The adapter failed.' }; }
      mutateProduction(workspace, projectId, production => {
        const attempt = production.items[itemId]?.attempts?.find(a => a.n === n);
        // Another app build that started meanwhile may have marked this send as interrupted: our answer still decides it.
        const interrupted = attempt?.status === STATUS.UNKNOWN && attempt.error?.code === 'interrupted' && attempt.submittedAt === now;
        if (!attempt || (attempt.status !== STATUS.SUBMITTING && !interrupted)) return { unchanged: true };
        const at = clock.now();
        if (interrupted) attempt.error = null;
        if (answer?.status === 'accepted') attempt.status = STATUS.RUNNING;
        else if (answer?.status === 'rejected') Object.assign(attempt, { status: STATUS.FAILED, charged: false, finishedAt: at, error: errorOf('rejected', answer.error) });
        // Refused before anything was queued (queue full, provider busy): back to the queue, same approval.
        else if (answer?.status === 'deferred') Object.assign(attempt, { status: STATUS.QUEUED, submittedAt: null, retryAt: at + Math.max(1000, Math.min(600_000, answer.retryAfterMs ?? 30_000)), waitReason: 'provider_busy' });
        else Object.assign(attempt, { status: STATUS.UNKNOWN, error: errorOf('unconfirmed', answer?.error ?? 'The provider did not confirm the request.') });
        return {};
      });
      log(`[content-factory] sent ${itemId}#${n} answer=${answer?.status}`);
    } finally { busy.delete(key); }
  }

  async function observe(projectId, itemId, n) {
    const key = `${projectId}|${itemId}|${n}`;
    if (busy.has(key)) return;
    busy.add(key);
    try {
      const project = readFactoryProject(workspace, projectId);
      const item = project?.production?.items?.[itemId];
      const attempt = item?.attempts?.find(a => a.n === n);
      if (!attempt || !IN_FLIGHT.has(attempt.status)) return;
      polled.set(attempt.generationId, clock.now());
      const adapter = adapters[ADAPTER_OF[item.kind]];
      if (!adapter) return;
      let state;
      try { state = await adapter.poll({ generationId: attempt.generationId, itemId, kind: item.kind, submittedAt: attempt.submittedAt }); }
      catch { return; }
      if (!state || state.status === 'running' || state.status === 'unknown') {
        if (state?.status === 'running' && attempt.status === STATUS.UNKNOWN) mutateProduction(workspace, projectId, production => {
          const current = production.items[itemId]?.attempts?.find(a => a.n === n);
          if (current?.status !== STATUS.UNKNOWN) return { unchanged: true };
          Object.assign(current, { status: STATUS.RUNNING, error: null });
          return {};
        });
        return;
      }
      mutateProduction(workspace, projectId, (production, fresh) => {
        const target = production.items[itemId];
        const current = target?.attempts?.find(a => a.n === n);
        if (!current || !IN_FLIGHT.has(current.status)) return { unchanged: true };
        const at = clock.now();
        if (state.status === 'done' && state.asset?.storagePath) {
          Object.assign(current, { status: STATUS.DONE, charged: true, finishedAt: at, error: null, asset: { generationId: state.asset.generationId ?? current.generationId, storagePath: state.asset.storagePath, mediaType: state.asset.mediaType ?? 'image' },
            actualUsd: Number.isFinite(state.actualUsd) && state.actualUsd >= 0 ? round4(state.actualUsd) : null });
          // The newest result becomes the shown version unless the item is locked on another one.
          // A lock on a result of an older plan does not hold: the new result is shown and waits for a new lock.
          const shown = selectedAttempt(target);
          if (target.locked && shown && !isCurrent(shown, fresh.planState?.generation ?? null)) target.locked = false;
          if (!target.locked) target.selected = current.n;
          // A new sound is what the user paid for: its track plays it (a library file picked before steps aside; picking one again overrides it).
          if (target.kind === 'audio') {
            const mix = normalizeMix(fresh.mix);
            const saved = mix.tracks[target.ref];
            if (saved?.source) return { projectPatch: { mix: { ...mix, revision: mix.revision + 1, tracks: { ...mix.tracks, [target.ref]: { ...saved, source: null } } } } };
          }
        } else if (state.status === 'missing' && state.charged === null) {
          // The result row was deleted (gallery) after the request may have reached the provider: the charge is unknown.
          Object.assign(current, { status: STATUS.FAILED, charged: null, finishedAt: at, error: errorOf('row_deleted', state.error ?? 'The result was deleted before it arrived; the request may have been charged.') });
        } else if (state.status === 'missing') {
          Object.assign(current, { status: STATUS.FAILED, charged: false, finishedAt: at, error: errorOf('not_sent', 'The provider request was never created; nothing was charged.') });
        } else {
          Object.assign(current, { status: STATUS.FAILED, charged: state.charged ?? null, finishedAt: at, error: errorOf(state.code === 'unconfirmed_timeout' ? state.code : 'failed', state.error) });
        }
        return {};
      });
      log(`[content-factory] ${itemId}#${n} ${state.status}`);
    } finally { busy.delete(key); }
  }

  /** One pass: poll what is out, then send what is queued and ready, within the per-adapter limits. */
  function tick() {
    if (ticking) return ticking;
    ticking = (async () => {
      const now = clock.now();
      const projects = activeProjects(workspace, hasWork);
      const running = { image: 0, video: 0, audio: 0 };
      const polls = [], queued = [];
      let orphaned = false;
      for (const project of projects) {
        const order = new Map(planItems(project.planState?.plan).map((item, index) => [item.id, index]));
        const staleFor = generation => attempt => attempt.planGeneration != null && generation != null && attempt.planGeneration !== generation;
        const stale = staleFor(project.planState?.generation ?? null);
        // Paused at the cap but approved against an older plan: cancelled (queued ones are cancelled inside send).
        if (Object.values(project.production.items ?? {}).some(item => (item.attempts ?? []).some(a => a.status === STATUS.PAUSED && stale(a)))) {
          mutateProduction(workspace, project.id, (production, current) => {
            const old = staleFor(current.planState?.generation ?? null);
            for (const item of Object.values(production.items)) for (const a of item.attempts ?? []) {
              if (a.status === STATUS.PAUSED && old(a)) Object.assign(a, { status: STATUS.CANCELLED, charged: false, finishedAt: now, waitReason: null, error: errorOf('plan_changed', 'The plan was rewritten after this was approved; nothing was sent.') });
            }
            return {};
          });
        }
        for (const item of Object.values(project.production.items ?? {})) {
          for (const attempt of item.attempts ?? []) {
            if (IN_FLIGHT.has(attempt.status)) {
              running[ADAPTER_OF[item.kind]] += 1;
              const last = polled.get(attempt.generationId) ?? 0;
              const every = attempt.status === STATUS.UNKNOWN ? pollMs * 5 : pollMs;
              if (attempt.status !== STATUS.SUBMITTING && now - last >= every) polls.push(observe(project.id, item.id, attempt.n));
              if (attempt.status === STATUS.SUBMITTING && !busy.has(`${project.id}|${item.id}|${attempt.n}`) && now - (attempt.submittedAt ?? 0) >= SUBMIT_GRACE_MS) orphaned = true;
            } else if (attempt.status === STATUS.QUEUED && !(attempt.retryAt > now)) {
              queued.push({ projectId: project.id, itemId: item.id, kind: item.kind, n: attempt.n, order: order.get(item.id) ?? 1e9 });
            }
          }
        }
      }
      // A send marker left by a process that stopped (or by another build that never answered) is observed from now on.
      if (orphaned) recover();
      await Promise.all(polls);
      queued.sort((a, b) => a.order - b.order);
      const sends = [];
      for (const entry of queued) {
        const lane = ADAPTER_OF[entry.kind];
        if (!adapters[lane] || running[lane] >= caps[lane]) continue;
        // Dependencies and the budget are re-checked inside send's transaction; a waiting attempt frees its slot.
        const before = readFactoryProject(workspace, entry.projectId);
        const planItem = planItems(before?.planState?.plan).find(item => item.id === entry.itemId);
        if (planItem && waitReason({ items: before.production.items }, planItem, before.planState?.generation ?? null)) { sends.push(send(entry.projectId, entry.itemId, entry.n)); continue; }
        running[lane] += 1;
        sends.push(send(entry.projectId, entry.itemId, entry.n));
      }
      await Promise.all(sends);
    })().catch(error => { log(`[content-factory] production tick failed: ${error?.message ?? error}`); })
      .finally(() => { ticking = null; });
    return ticking;
  }

  /** After a restart: an attempt caught between its marker and the provider's answer is observed, never sent again. */
  function recover() {
    const now = clock.now();
    for (const project of activeProjects(workspace, hasWork)) {
      mutateProduction(workspace, project.id, production => {
        let changed = false;
        for (const item of Object.values(production.items)) for (const attempt of item.attempts ?? []) {
          // A young marker may be another live app build's send in progress; the tick takes it over once it is old.
          if (attempt.status === STATUS.SUBMITTING && !busy.has(`${project.id}|${item.id}|${attempt.n}`) && !(now - (attempt.submittedAt ?? 0) < SUBMIT_GRACE_MS)) { Object.assign(attempt, { status: STATUS.UNKNOWN, error: errorOf('interrupted', 'The app stopped while this request was being sent. It is checked, never sent again.') }); changed = true; }
        }
        return changed ? {} : { unchanged: true };
      });
    }
  }

  function wake() { void tick(); }
  function start() {
    recover();
    if (!timer) { timer = setInterval(wake, pollMs); timer.unref?.(); }
    wake();
  }
  function stop() { if (timer) clearInterval(timer); timer = null; }

  return { view, quote, approve, approveOverCap, cancel, retry, select, lock, tick, wake, start, stop, recover, get available() { return availability().available; } };
}
