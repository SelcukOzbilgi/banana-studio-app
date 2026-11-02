// Fork: paid calls of an episode that are not production attempts (Gemini plan
// runs and critiques, Gemini style calls, the Apify reel lookup). Their cost is
// priced here, checked against the episode's budget cap together with what
// production already committed, and recorded on the production record
// (`sideCosts`) so the cap check, "Harcanan" and Bitti count them.

import { getBudgetCapUsd } from '../../../../src/lib/contentFactory/budget.ts';
import { budgetView, normalizeProduction, round4 } from './model.mjs';
import { mutateProduction, readFactoryProject } from './store.mjs';

const EPS = 1e-9;
export const SIDE_COST_KINDS = Object.freeze(['gemini_plan', 'gemini_critique', 'gemini_enhance', 'gemini_style', 'gemini_montage_critic', 'apify_reel']);
/** At most this many side costs stay on one episode (the oldest are folded into one row). */
export const MAX_SIDE_COSTS = 200;

/** Gemini 3.8 Flash list price (src/services/authService.ts getGeminiFlashPricing): intro rate until 2027-01-01. */
export function geminiFlashPricing(now = Date.now()) {
  return now < Date.UTC(2027, 0, 1) ? { inputPer1M: 0.75, outputPer1M: 3.75 } : { inputPer1M: 1.5, outputPer1M: 7.5 };
}
/** Input tokens one image costs at Gemini 3's default (high) media resolution: an upper bound for a 512 px frame. */
export const GEMINI_IMAGE_TOKENS = 1120;

/**
 * Estimate shown before a paid Gemini call: prompt tokens (≈ chars / 4, images
 * at their token price) plus the output allowance (answer + thinking), rounded
 * up to a cent. Every call that is capped with `maxOutputTokens` uses that cap
 * as `outputTokens`, so the estimate is an upper bound.
 */
export function estimateGeminiUsd({ promptChars = 0, images = 0, outputTokens = 4000, calls = 1 } = {}, now = Date.now()) {
  const p = geminiFlashPricing(now);
  const input = Math.ceil(Math.max(0, promptChars) / 4) + Math.max(0, images) * GEMINI_IMAGE_TOKENS;
  const usd = (input * p.inputPer1M + outputTokens * p.outputPer1M) / 1_000_000 * Math.max(1, calls);
  return Math.max(0.01, Math.ceil(usd * 100 - 1e-9) / 100);
}

/** Actual price of one Gemini answer from its usage metadata (raw Gemini or normalized), or null when unknown. */
export function geminiUsageUsd(usage, now = Date.now()) {
  if (!usage || typeof usage !== 'object') return null;
  const p = geminiFlashPricing(now);
  let input, output;
  if ('inputTokens' in usage || 'outputTokens' in usage) { input = Number(usage.inputTokens) || 0; output = Number(usage.outputTokens) || 0; }
  else if ('input_tokens' in usage || 'output_tokens' in usage) { input = Number(usage.input_tokens) || 0; output = Number(usage.output_tokens) || 0; }
  else {
    input = Number(usage.promptTokenCount) || 0;
    output = Math.max((Number(usage.candidatesTokenCount) || 0) + (Number(usage.thoughtsTokenCount) || 0), (Number(usage.totalTokenCount) || 0) - input);
  }
  const usd = (input * p.inputPer1M + output * p.outputPer1M) / 1_000_000;
  return usd > 0 ? Math.round(usd * 1e6) / 1e6 : null;
}

/**
 * Money of one episode for a side call: its cap and what is already committed
 * (production spent + running + approved, and earlier side costs).
 * `projectId` null → an unsaved draft: only the cap the panel shows is known.
 * Returns { found: false } when a project id was given but no episode exists.
 */
export function episodeMoney(workspace, { projectId = null, draftCapUsd = undefined } = {}) {
  if (projectId == null) {
    const cap = Number(draftCapUsd);
    return { found: true, project: null, capUsd: draftCapUsd != null && Number.isFinite(cap) && cap > 0 ? cap : null, committedUsd: 0 };
  }
  const project = readFactoryProject(workspace, projectId);
  if (!project) return { found: false, project: null, capUsd: null, committedUsd: 0 };
  const capUsd = getBudgetCapUsd(project);
  const money = budgetView(normalizeProduction(project.production), capUsd);
  return { found: true, project, capUsd: money.capUsd, committedUsd: round4(money.committedUsd + money.pendingUsd) };
}

/** Whether `estimateUsd` on top of the episode's committed money passes its cap. */
export const overCap = (money, estimateUsd) => money.capUsd != null && money.committedUsd + estimateUsd > money.capUsd + EPS;

/**
 * Records one finished (or possibly billed) side call on the episode. `usd` null
 * → unknown: it counts at `estimateUsd` and is marked approximate. Never throws
 * (a deleted episode simply has nowhere to record it; usage_logs still has it).
 */
export function recordSideCost(workspace, projectId, { kind, usd = null, estimateUsd = null, label = '', at = Date.now() }) {
  if (!projectId || !SIDE_COST_KINDS.includes(kind)) return null;
  const known = Number.isFinite(usd) && usd >= 0;
  const amount = known ? round4(usd) : Number.isFinite(estimateUsd) && estimateUsd >= 0 ? round4(estimateUsd) : null;
  if (amount == null) return null;
  const entry = { kind, usd: amount, approx: !known, at, label: String(label ?? '').slice(0, 120) };
  try {
    mutateProduction(workspace, projectId, production => {
      production.sideCosts.push(entry);
      if (production.sideCosts.length > MAX_SIDE_COSTS) {
        const old = production.sideCosts.splice(0, production.sideCosts.length - MAX_SIDE_COSTS + 1);
        production.sideCosts.unshift({ kind: old[0].kind, usd: round4(old.reduce((sum, e) => sum + e.usd, 0)), approx: old.some(e => e.approx), at: old[0].at, label: 'older side costs' });
      }
      return {};
    });
    return entry;
  } catch { return null; }
}
