// Content Factory plan engine: format card + topic → validated episode plan,
// with one targeted repair, an optional critic pass and one revise round.
//
// Every provider call goes through an injected runner, so tests use fakes and
// the engine itself never spawns a CLI, reads a key or touches the network.
// Flow (spec 09 §5.1-5.2):
//   plan → code fixes → validate → [repair once if invalid]
//        → critic (default on) → [revise once if any blocker/major finding]
//        → validate (an invalid revision is discarded; the reviewed plan stays)

import { freeFormatId, resolveFormat } from './formats/index.mjs';
import { PLAN_LANGUAGES, buildCritiqueSchema, buildPlanSchema, effectiveRules, estimateCost, keepSceneStash, normalizePlan, validatePlan, validateSchema, withoutSceneStash } from './schema.mjs';
import { buildCriticPrompt, buildInstructionRevisePrompt, buildPlanPrompt, buildRepairPrompt, buildRevisePrompt } from './prompts.mjs';
import { PlanError, stepParams } from './errors.mjs';

export { PlanError } from './errors.mjs';

export const PLAN_PROVIDERS = Object.freeze(['claude', 'gemini']);
export const DEFAULT_PLAN_PROVIDER = 'claude';
export const TOPIC_MAX_CHARS = 4000;
/** Longest user note for "Ne değişsin?" (plan revision on request). */
export const INSTRUCTION_MAX_CHARS = 1000;
/** Reasoning effort per step (Claude CLI `--effort`; the Gemini runner maps it to a thinking level). */
export const STEP_EFFORT = Object.freeze({ plan: 'high', repair: 'medium', critic: 'medium', revise: 'high' });

const RUNNER_KEYS = { claude: 'runClaude', gemini: 'runGemini' };

/** Accepts structured output, a JSON string, a fenced block or JSON wrapped in prose. */
export function parseModelJson(output) {
  if (output?.structured && typeof output.structured === 'object') return { ok: true, value: output.structured, raw: null };
  const raw = typeof output === 'string' ? output : typeof output?.text === 'string' ? output.text : '';
  const attempts = [raw, raw.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '')];
  const first = raw.indexOf('{'), last = raw.lastIndexOf('}');
  if (first >= 0 && last > first) attempts.push(raw.slice(first, last + 1));
  for (const text of attempts) {
    try { const value = JSON.parse(text); if (value && typeof value === 'object' && !Array.isArray(value)) return { ok: true, value, raw }; } catch { /* next */ }
  }
  return { ok: false, value: undefined, raw };
}

/** Claude CLI and Gemini usage objects → one shape. */
export function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') return { inputTokens: 0, outputTokens: 0 };
  const n = value => (Number.isFinite(value) ? value : 0);
  if ('promptTokenCount' in usage || 'candidatesTokenCount' in usage) {
    return { inputTokens: n(usage.promptTokenCount), outputTokens: n(usage.candidatesTokenCount) + n(usage.thoughtsTokenCount) };
  }
  return { inputTokens: n(usage.input_tokens) + n(usage.cache_read_input_tokens) + n(usage.cache_creation_input_tokens), outputTokens: n(usage.output_tokens) };
}

/**
 * One provider call: picks the injected runner, records a step with timing
 * and usage, and turns runner failures into PlanError. Shared by
 * generatePlan() and critiquePlan().
 */
/** Runner errors may carry both UI languages (`messages`); otherwise the one message serves both. */
export const failureDetail = error => {
  const detail = error?.message || String(error);
  return { detail, detailTr: error?.messages?.tr ?? detail, detailEn: error?.messages?.en ?? detail };
};

function createCaller({ deps, lang, signal, clock, steps, onCall = () => {} }) {
  const abortError = () => new PlanError('aborted', {}, { lang });
  return async (step, name, prompt, schema) => {
    if (signal?.aborted) throw abortError();
    const run = deps[RUNNER_KEYS[name]];
    if (typeof run !== 'function') {
      steps.push({ step, provider: name, status: 'failed', reason: 'provider_unavailable' });
      throw new PlanError('provider_unavailable', stepParams(step, name), { lang });
    }
    onCall();
    const started = clock.now();
    let output;
    try {
      output = await run({ step, system: prompt.system, user: prompt.user, schema, effort: STEP_EFFORT[step], signal });
    } catch (error) {
      steps.push({ step, provider: name, status: 'failed', durationMs: clock.now() - started });
      if (signal?.aborted || error?.code === 'aborted') throw abortError();
      throw new PlanError('provider_failed', { ...stepParams(step, name), ...failureDetail(error) }, { lang, cause: error });
    }
    // A runner that finished after cancel must not let the run go on (or be saved).
    if (signal?.aborted) {
      steps.push({ step, provider: name, status: 'cancelled', durationMs: clock.now() - started, usage: normalizeUsage(output?.usage) });
      throw abortError();
    }
    const parsed = parseModelJson(output);
    steps.push({ step, provider: name, status: parsed.ok ? 'ok' : 'bad_json', durationMs: clock.now() - started, usage: normalizeUsage(output?.usage) });
    return parsed;
  };
}

const criticOptions = (critic, provider) => {
  if (critic === false || critic?.enabled === false) return null;
  return { provider: (critic && typeof critic === 'object' && critic.provider) || provider };
};

/**
 * @param {{
 *   format: string | object | null, durationSec?: 15|30|45|60, topic: string, provider?: 'claude'|'gemini',
 *   critic?: boolean | { enabled?: boolean, provider?: 'claude'|'gemini' },
 *   lang?: 'tr'|'en', series?: { title?: string, episodeNumber?: number },
 *   characters?: object[], videoScenes?: { min?: number, max?: number, preferred?: number },
 *   maxProviderCalls?: number, signal?: AbortSignal,
 * }} input
 * @param {{
 *   runClaude?: (request: ProviderRequest) => Promise<ProviderOutput>,
 *   runGemini?: (request: ProviderRequest) => Promise<ProviderOutput>,
 *   clock?: { now(): number },
 * }} deps
 * @typedef {{ step: string, system: string, user: string, schema: object, effort: string, signal?: AbortSignal }} ProviderRequest
 * @typedef {{ text?: string, structured?: object, usage?: object, durationMs?: number }} ProviderOutput
 */
export async function generatePlan(input = {}, deps = {}) {
  const lang = input.lang ?? 'tr';
  if (!PLAN_LANGUAGES.includes(lang)) throw new PlanError('unknown_language', { lang });
  // `format: null` (stilsiz) plans with the free card for the chosen length.
  const format = resolveFormat(input.format ?? freeFormatId(input.durationSec));
  if (!format) throw new PlanError('unknown_format', { format: typeof input.format === 'string' ? input.format : input.format?.id ?? '?' }, { lang });
  const topic = typeof input.topic === 'string' ? input.topic.trim() : '';
  if (!topic) throw new PlanError('empty_topic', {}, { lang });
  if (topic.length > TOPIC_MAX_CHARS) throw new PlanError('topic_too_long', { length: topic.length, max: TOPIC_MAX_CHARS }, { lang });
  const provider = input.provider ?? DEFAULT_PLAN_PROVIDER;
  if (!PLAN_PROVIDERS.includes(provider)) throw new PlanError('unknown_provider', { provider }, { lang });
  const critic = criticOptions(input.critic, provider);
  if (critic && !PLAN_PROVIDERS.includes(critic.provider)) throw new PlanError('unknown_provider', { provider: critic.provider }, { lang });

  const clock = deps.clock ?? { now: () => Date.now() };
  const signal = input.signal;
  const rules = effectiveRules(format, { videoScenes: input.videoScenes });
  const lockedCharacters = Array.isArray(input.characters) && input.characters.length ? input.characters : undefined;
  const maxCalls = Math.max(1, Number.isFinite(input.maxProviderCalls) ? input.maxProviderCalls : Infinity);
  const planSchema = buildPlanSchema(format, { lang });
  const context = { format, rules, lang, lockedCharacters };
  const steps = [], fixes = [], warnings = [];
  const startedAt = clock.now();
  let calls = 0;

  const warn = (code, tr, en) => warnings.push({ code, tr, en });

  const call = createCaller({ deps, lang, signal, clock, steps, onCall: () => { calls += 1; } });

  const withinBudget = (step, name) => {
    if (calls < maxCalls) return true;
    steps.push({ step, provider: name, status: 'skipped', reason: 'call_budget' });
    return false;
  };

  const check = parsed => {
    if (!parsed.ok) return { plan: undefined, validation: { ok: false, errors: [], warnings: [], stats: null }, parsed };
    const normalized = normalizePlan(parsed.value, format, { lang, videoScenes: input.videoScenes, lockedCharacters });
    delete normalized.plan.costEstimate; // engine-owned, recomputed below
    return { plan: normalized.plan, fixes: normalized.fixes, validation: validatePlan(normalized.plan, format, { lang, videoScenes: input.videoScenes }), parsed };
  };

  // 1. Draft.
  let current = check(await call('plan', provider, buildPlanPrompt({ ...context, topic, series: input.series }), planSchema));
  fixes.push(...(current.fixes ?? []));

  // 2. One targeted repair if the draft is unparseable or breaks a rule.
  if (!current.validation.ok && withinBudget('repair', provider)) {
    let repaired;
    try {
      repaired = check(await call('repair', provider, buildRepairPrompt({ ...context, plan: current.plan, rawText: current.parsed.raw, errors: current.validation.errors }), planSchema));
    } catch (error) {
      if (error.code === 'aborted' || !current.plan) throw error;
      warn('repair_failed', error.messages.tr, error.messages.en);
    }
    // A repaired plan replaces the draft only when it parsed; a still-invalid
    // repair is returned as-is so the review screen can show its errors.
    if (repaired?.plan) { current = repaired; fixes.push(...(repaired.fixes ?? [])); }
  }
  if (!current.plan) throw new PlanError('bad_json', stepParams('plan', provider), { lang });

  let { plan, validation } = current;

  // 3. Critic and one revise round.
  let critique = null;
  if (critic && !validation.ok) {
    steps.push({ step: 'critic', provider: critic.provider, status: 'skipped', reason: 'invalid_plan' });
    warn('critic_skipped_invalid', 'Plan doğrulamadan geçmediği için eleştiri adımı atlandı.', 'The critic step was skipped because the plan failed validation.');
  } else if (critic && withinBudget('critic', critic.provider)) {
    let review;
    try {
      review = await call('critic', critic.provider, buildCriticPrompt({ ...context, plan, warnings: validation.warnings }), buildCritiqueSchema());
    } catch (error) {
      if (error.code === 'aborted') throw error;
      warn('critic_failed', error.messages.tr, error.messages.en);
    }
    if (review && (!review.ok || validateSchema(review.value, buildCritiqueSchema()).length)) {
      steps[steps.length - 1].status = 'invalid_output';
      warn('critic_invalid', 'Eleştiri yanıtı beklenen biçimde değildi; plan eleştirisiz döndü.', 'The critique did not match the expected format; the plan is returned without it.');
    } else if (review) {
      critique = { ...review.value, provider: critic.provider, revised: false };
      // Revise when the critic asks for it or flags anything above minor.
      const needsRevision = critique.verdict === 'revise' || critique.findings.some(f => f.severity === 'blocker' || f.severity === 'major');
      if (needsRevision && withinBudget('revise', provider)) {
        let revised;
        try {
          revised = check(await call('revise', provider, buildRevisePrompt({ ...context, plan, critique, warnings: validation.warnings }), planSchema));
        } catch (error) {
          if (error.code === 'aborted') throw error;
          warn('revise_failed', error.messages.tr, error.messages.en);
        }
        if (revised?.validation.ok) {
          plan = revised.plan; validation = revised.validation; critique.revised = true;
          fixes.push(...(revised.fixes ?? []));
        } else if (revised) {
          critique.revisionErrors = revised.validation.errors;
          warn('revise_invalid', 'Düzeltilmiş plan doğrulamadan geçmedi; eleştiri öncesi plan korundu.', 'The revised plan failed validation; the reviewed plan was kept.');
        }
      } else if (needsRevision) {
        critique.revisionSkipped = 'call_budget';
      }
    }
  }

  if (validation.stats) plan = { ...plan, costEstimate: estimateCost(plan, format) };
  const totals = steps.reduce((sum, step) => ({ inputTokens: sum.inputTokens + (step.usage?.inputTokens ?? 0), outputTokens: sum.outputTokens + (step.usage?.outputTokens ?? 0) }), { inputTokens: 0, outputTokens: 0 });
  return {
    plan,
    critique,
    validation,
    usage: { calls, ...totals, durationMs: clock.now() - startedAt },
    provider,
    criticProvider: critic?.provider ?? null,
    steps,
    fixes,
    warnings,
    formatId: format.id,
    lang,
    createdAt: new Date(clock.now()).toISOString(),
  };
}

/**
 * Critic-only pass on an existing plan: exactly one provider call, no repair
 * and no revise round. The caller decides what to do with the findings.
 * @param {{ format: string | object, plan: object, provider?: 'claude'|'gemini', lang?: 'tr'|'en',
 *   videoScenes?: { min?: number, max?: number, preferred?: number }, signal?: AbortSignal }} input
 * @param {{ runClaude?: Function, runGemini?: Function, clock?: { now(): number } }} deps
 */
export async function critiquePlan(input = {}, deps = {}) {
  const lang = input.lang ?? 'tr';
  if (!PLAN_LANGUAGES.includes(lang)) throw new PlanError('unknown_language', { lang });
  // `format: null` (stilsiz) plans with the free card for the chosen length.
  const format = resolveFormat(input.format ?? freeFormatId(input.durationSec));
  if (!format) throw new PlanError('unknown_format', { format: typeof input.format === 'string' ? input.format : input.format?.id ?? '?' }, { lang });
  const provider = input.provider ?? DEFAULT_PLAN_PROVIDER;
  if (!PLAN_PROVIDERS.includes(provider)) throw new PlanError('unknown_provider', { provider }, { lang });
  // The saved plan keeps its own language; only the findings follow `lang` (the episode output language may have changed since).
  const planLang = PLAN_LANGUAGES.includes(input.plan?.language) ? input.plan.language : lang;
  const validation = validatePlan(input.plan, format, { lang: planLang, videoScenes: input.videoScenes });
  if (!validation.ok) throw new PlanError('invalid_plan', { count: validation.errors.length }, { lang, details: validation.errors });

  const clock = deps.clock ?? { now: () => Date.now() };
  const steps = [];
  const startedAt = clock.now();
  const call = createCaller({ deps, lang, signal: input.signal, clock, steps });
  const { costEstimate, ...stored } = input.plan; // the critic judges the model-written plan only
  const plan = withoutSceneStash(stored);
  const rules = effectiveRules(format, { videoScenes: input.videoScenes });
  const schema = buildCritiqueSchema();
  const review = await call('critic', provider, buildCriticPrompt({ format, rules, lang, plan, warnings: validation.warnings }), schema);
  const shape = review.ok ? validateSchema(review.value, schema) : [];
  if (!review.ok || shape.length) {
    steps[steps.length - 1].status = 'invalid_output';
    throw new PlanError('bad_critique', stepParams('critic', provider), { lang, details: shape });
  }
  const step = steps[steps.length - 1];
  return {
    critique: { ...review.value, provider, revised: false },
    validation,
    usage: { calls: 1, ...step.usage, durationMs: clock.now() - startedAt },
    provider,
    steps,
    formatId: format.id,
    lang,
    createdAt: new Date(clock.now()).toISOString(),
  };
}

/** Trimmed user note for a revision; throws a PlanError when it is empty or too long. */
export function cleanInstruction(value, lang = 'tr') {
  const instruction = typeof value === 'string' ? value.trim() : '';
  if (!instruction) throw new PlanError('empty_instruction', {}, { lang });
  if (instruction.length > INSTRUCTION_MAX_CHARS) throw new PlanError('instruction_too_long', { length: instruction.length, max: INSTRUCTION_MAX_CHARS }, { lang });
  return instruction;
}

/**
 * "Ne değişsin?": revises an existing plan with the user's note instead of
 * writing a new one. One revise call; an unparseable or invalid revision
 * throws (the caller keeps the old plan). With the critic on, one critic call
 * reviews the revised plan (no further revise round). The result has the
 * generatePlan() shape so it is saved like a new plan.
 * @param {{ format: string | object, plan: object, instruction: string, provider?: 'claude'|'gemini',
 *   critic?: boolean | { enabled?: boolean, provider?: 'claude'|'gemini' }, lang?: 'tr'|'en',
 *   characters?: object[], videoScenes?: { min?: number, max?: number, preferred?: number },
 *   maxProviderCalls?: number, signal?: AbortSignal }} input
 * @param {{ runClaude?: Function, runGemini?: Function, clock?: { now(): number } }} deps
 */
export async function reviseWithInstruction(input = {}, deps = {}) {
  const lang = input.lang ?? 'tr';
  if (!PLAN_LANGUAGES.includes(lang)) throw new PlanError('unknown_language', { lang });
  const format = resolveFormat(input.format ?? freeFormatId(input.durationSec));
  if (!format) throw new PlanError('unknown_format', { format: typeof input.format === 'string' ? input.format : input.format?.id ?? '?' }, { lang });
  const instruction = cleanInstruction(input.instruction, lang);
  const provider = input.provider ?? DEFAULT_PLAN_PROVIDER;
  if (!PLAN_PROVIDERS.includes(provider)) throw new PlanError('unknown_provider', { provider }, { lang });
  const critic = criticOptions(input.critic, provider);
  if (critic && !PLAN_PROVIDERS.includes(critic.provider)) throw new PlanError('unknown_provider', { provider: critic.provider }, { lang });
  if (!input.plan || typeof input.plan !== 'object') throw new PlanError('invalid_plan', { count: 1 }, { lang });

  const clock = deps.clock ?? { now: () => Date.now() };
  const steps = [], warnings = [];
  const startedAt = clock.now();
  let calls = 0;
  const maxCalls = Math.max(1, Number.isFinite(input.maxProviderCalls) ? input.maxProviderCalls : Infinity);
  const call = createCaller({ deps, lang, signal: input.signal, clock, steps, onCall: () => { calls += 1; } });
  const rules = effectiveRules(format, { videoScenes: input.videoScenes });
  const lockedCharacters = Array.isArray(input.characters) && input.characters.length ? input.characters : undefined;
  const { costEstimate, ...stored } = input.plan; // engine-owned, recomputed below
  const current = withoutSceneStash(stored); // app-owned stash stays out of the model prompt; restored below
  const before = validatePlan(current, format, { lang, videoScenes: input.videoScenes });

  const parsed = await call('revise', provider, buildInstructionRevisePrompt({ format, rules, lang, plan: current, instruction, warnings: before.warnings, lockedCharacters }), buildPlanSchema(format, { lang }));
  if (!parsed.ok) throw new PlanError('bad_json', stepParams('revise', provider), { lang });
  const normalized = normalizePlan(parsed.value, format, { lang, videoScenes: input.videoScenes, lockedCharacters });
  delete normalized.plan.costEstimate;
  let plan = keepSceneStash(normalized.plan, stored);
  const validation = validatePlan(plan, format, { lang, videoScenes: input.videoScenes });
  if (!validation.ok) {
    steps[steps.length - 1].status = 'invalid_output';
    throw new PlanError('revise_invalid', { count: validation.errors.length }, { lang, details: validation.errors });
  }

  let critique = null;
  if (critic && calls < maxCalls) {
    let review;
    try {
      review = await call('critic', critic.provider, buildCriticPrompt({ format, rules, lang, plan, warnings: validation.warnings }), buildCritiqueSchema());
    } catch (error) {
      if (error.code === 'aborted') throw error;
      warnings.push({ code: 'critic_failed', tr: error.messages.tr, en: error.messages.en });
    }
    if (review && (!review.ok || validateSchema(review.value, buildCritiqueSchema()).length)) {
      steps[steps.length - 1].status = 'invalid_output';
      warnings.push({ code: 'critic_invalid', tr: 'Eleştiri yanıtı beklenen biçimde değildi; plan eleştirisiz döndü.', en: 'The critique did not match the expected format; the plan is returned without it.' });
    } else if (review) critique = { ...review.value, provider: critic.provider, revised: false };
  } else if (critic) steps.push({ step: 'critic', provider: critic.provider, status: 'skipped', reason: 'call_budget' });

  if (validation.stats) plan = { ...plan, costEstimate: estimateCost(plan, format) };
  const totals = steps.reduce((sum, step) => ({ inputTokens: sum.inputTokens + (step.usage?.inputTokens ?? 0), outputTokens: sum.outputTokens + (step.usage?.outputTokens ?? 0) }), { inputTokens: 0, outputTokens: 0 });
  return {
    plan, critique, validation,
    usage: { calls, ...totals, durationMs: clock.now() - startedAt },
    provider, criticProvider: critic?.provider ?? null,
    steps, fixes: normalized.fixes ?? [], warnings, instruction,
    formatId: format.id, lang, createdAt: new Date(clock.now()).toISOString(),
  };
}

/**
 * Prompt sizes (characters, schema included) of the calls a run makes, for the
 * estimate shown before a paid Gemini run: the draft call for `topic`, and the
 * critic call for `plan` (or, before a plan exists, without one).
 */
export function planCallSizes(input = {}) {
  const lang = PLAN_LANGUAGES.includes(input.lang) ? input.lang : 'tr';
  const format = resolveFormat(input.format ?? freeFormatId(input.durationSec));
  if (!format) return null;
  const rules = effectiveRules(format, { videoScenes: input.videoScenes });
  const lockedCharacters = Array.isArray(input.characters) && input.characters.length ? input.characters : undefined;
  const context = { format, rules, lang, lockedCharacters };
  const size = (prompt, schema) => prompt.system.length + prompt.user.length + JSON.stringify(schema).length;
  const planSchema = buildPlanSchema(format, { lang });
  return {
    draft: size(buildPlanPrompt({ ...context, topic: String(input.topic ?? '').slice(0, TOPIC_MAX_CHARS), series: input.series }), planSchema),
    critic: size(buildCriticPrompt({ ...context, plan: input.plan ?? {}, warnings: [] }), buildCritiqueSchema()),
    revise: size(buildInstructionRevisePrompt({ ...context, plan: input.plan ?? {}, instruction: String(input.instruction ?? '').slice(0, INSTRUCTION_MAX_CHARS) }), planSchema),
  };
}
