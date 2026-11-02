// Fork: Content Factory text endpoints for the desktop server.
//   POST /api/content-factory-enhance        topic Enhance (one schema'd call, answers directly)
//   POST /api/content-factory-plan           start a plan run ({ projectId, mode?: 'plan'|'critique'|'revise', instruction? })
//                                            'revise' applies the user's "Ne değişsin?" note to the saved plan
//   GET  /api/content-factory-plan?projectId progress / result of the latest run (polled)
//   POST /api/content-factory-plan-cancel    stop the running plan ({ projectId })
//   POST /api/content-factory-preview        compose a draft HyperFrames preview from the saved plan
//                                            with placeholder frames ({ projectId }) → { preview: { url, … } }
// The provider is the `contentFactory` Enhance badge slot saved in the store;
// the critic switch is the project's `planner.critic`. Runners are injected,
// so tests use fakes; production wires createClaudeRunner/createGeminiRunner.
import fs from 'node:fs';
import path from 'node:path';
import { requireUser } from '../auth.mjs';
import { CONTENT_FACTORY_MODEL_KEY, readEnhanceTextModels } from '../../../src/lib/prompts/enhanceModel.ts';
import { PlanError, cleanInstruction, critiquePlan, generatePlan, planCallSizes, reviseWithInstruction } from './plan/engine.mjs';
import { episodeMoney, estimateGeminiUsd, geminiUsageUsd, overCap, recordSideCost } from './generate/sideCosts.mjs';
import { resolveFormat } from './plan/formats/index.mjs';
import { planStateFormat, projectFormat } from './styles/format.mjs';
import { usesDraftStyle } from '../../../src/lib/contentFactory/project.ts';
import { createStyleRoutes } from './styles/routes.mjs';
import { PLAN_CLAUDE_MODEL, PLAN_GEMINI_MODEL, createClaudeRunner, createGeminiRunner } from './plan/providers.mjs';
import { readProject, reviewVideoScenes, saveCritique, savePlanResult, seriesCharacters } from './planStore.mjs';
import { onProjectDeleted } from './projects.mjs';
import { enhanceTopic } from './topicEnhance.mjs';
import { composePreviewDraft } from './previewDraft.mjs';
import { selectedStillFiles } from './generate/store.mjs';
import { generatedAudioKeys, mixFileResolver, selectedClipFiles } from './av/store.mjs';
import { createMixRoutes } from './av/routes.mjs';

const PROVIDER_BY_MODEL = { 'anthropic/claude-opus-5.5': 'claude', 'gemini-3.8-flash': 'gemini' };
const MODEL_BY_PROVIDER = { claude: PLAN_CLAUDE_MODEL, gemini: PLAN_GEMINI_MODEL };
const LANGS = new Set(['tr', 'en']);
/** Finished runs stay readable this long so a poll after the end still sees the outcome. */
const KEEP_FINISHED_MS = 15 * 60_000;
const MAX_RUNNING = 2;
/** Output allowances (answer + thinking) and the size of a written plan, for the estimate before a paid Gemini run. */
const PLAN_OUTPUT_TOKENS = 16_000, CRITIC_OUTPUT_TOKENS = 8_000, PLAN_JSON_CHARS = 16_000, ENHANCE_OUTPUT_TOKENS = 4_000;

/**
 * What a Gemini plan run is quoted at before it starts: the draft call, and with
 * the critic on, the critic and one revise call (a repair call is rare and not
 * included). A critique run is one critic call on the saved plan.
 */
export function estimatePlanRunUsd(project, mode, { critic = true, characters = [], instruction = '', now = Date.now() } = {}) {
  const state = project.planState;
  const onSaved = mode === 'critique' || mode === 'revise';
  const sizes = planCallSizes({
    format: onSaved ? planStateFormat(state) : projectFormat(project), topic: project.topic, lang: LANGS.has(project.outputLang) ? project.outputLang : state?.lang ?? 'tr',
    series: { title: project.seriesTitle, episodeNumber: project.episodeNumber }, characters, plan: onSaved ? state?.plan : undefined, instruction,
  });
  if (!sizes) return null;
  if (mode === 'critique') return estimateGeminiUsd({ promptChars: sizes.critic, outputTokens: CRITIC_OUTPUT_TOKENS }, now);
  if (mode === 'revise') {
    // One revise call on the saved plan, and with the critic on, one critic call on the revised plan.
    const revise = estimateGeminiUsd({ promptChars: sizes.revise, outputTokens: PLAN_OUTPUT_TOKENS }, now);
    return critic ? Math.round((revise + estimateGeminiUsd({ promptChars: sizes.critic, outputTokens: CRITIC_OUTPUT_TOKENS }, now)) * 100) / 100 : revise;
  }
  const draft = estimateGeminiUsd({ promptChars: sizes.draft, outputTokens: PLAN_OUTPUT_TOKENS }, now);
  if (!critic) return draft;
  const review = estimateGeminiUsd({ promptChars: sizes.critic + PLAN_JSON_CHARS, outputTokens: CRITIC_OUTPUT_TOKENS }, now);
  const revise = estimateGeminiUsd({ promptChars: sizes.draft + PLAN_JSON_CHARS * 2, outputTokens: PLAN_OUTPUT_TOKENS }, now);
  return Math.round((draft + review + revise) * 100) / 100;
}
const ROUTE_MESSAGES = {
  not_found: { tr: 'Taslak bulunamadı. Önce kaydet.', en: 'Draft not found. Save it first.' },
  running: { tr: 'Bu bölüm için plan zaten yazılıyor.', en: 'A plan is already being written for this episode.' },
  busy: { tr: 'Aynı anda en fazla iki plan yazılabilir. Birinin bitmesini bekle.', en: 'At most two plans run at once. Wait for one to finish.' },
  no_plan: { tr: 'Eleştirilecek bir plan yok.', en: 'There is no plan to critique.' },
  conflict: { tr: 'Plan bu sırada değişti; eleştiri kaydedilmedi. Yeniden çalıştır.', en: 'The plan changed meanwhile; the critique was not saved. Run it again.' },
  revise_conflict: { tr: 'Plan bu sırada başka yerde düzenlendi; düzeltme üzerine yazılmadı. Yeniden dene.', en: 'The plan was edited elsewhere meanwhile; the revision was not written over it. Try again.' },
  plan_conflict: { tr: 'Plan bu sırada başka yerde düzenlendi; yeni plan üzerine yazılmadı. Yeniden oluştur.', en: 'The plan was edited elsewhere meanwhile; the new plan was not written over it. Generate it again.' },
  deleted: { tr: 'Bölüm silindi; plan durduruldu.', en: 'The episode was deleted; the plan was stopped.' },
  paid_confirm: { tr: 'Gemini ücretli; önce tahmini tutarı onayla.', en: 'Gemini is paid; confirm the estimate first.' },
  over_budget: { tr: 'Bu Gemini çağrısı bölümün bütçe tavanını aşar; tavanı yükselt ya da ücretsiz Claude\'u seç.', en: 'This Gemini call would exceed the episode budget cap; raise the cap or pick the free Claude.' },
  invalid_id: { tr: 'Geçersiz bölüm kimliği.', en: 'Invalid project id.' },
  unknown_format: { tr: 'Bilinmeyen format.', en: 'Unknown format.' },
  unexpected: { tr: 'Plan kaydedilemedi.', en: 'The plan could not be saved.' },
  runtime_missing: { tr: 'Önizleme için HyperFrames çalışma ortamı gerekli. Aşağıdaki karttan CLI\'ı kur.', en: 'The preview needs the HyperFrames runtime. Install the CLI from the card below.' },
  preview_unavailable: { tr: 'Önizleme yalnız masaüstü uygulamasında çalışır.', en: 'The preview only works in the desktop app.' },
  preview_failed: { tr: 'Taslak önizleme oluşturulamadı.', en: 'The draft preview could not be built.' },
};
const routeError = code => ({ code, ...ROUTE_MESSAGES[code] });
const rejectBody = (code, req) => {
  const lang = req.body?.lang ?? req.query?.lang;
  return { error: ROUTE_MESSAGES[code][LANGS.has(lang) ? lang : 'tr'], code, messages: routeError(code) };
};
const planErrorBody = error => error instanceof PlanError
  ? { code: error.code, tr: error.messages.tr, en: error.messages.en }
  : routeError('unexpected');

/** Which provider the contentFactory badge slot points at (default Claude). */
export const factoryProvider = workspace => PROVIDER_BY_MODEL[readEnhanceTextModels(workspace.setting('enhanceTextModels'), workspace.setting(CONTENT_FACTORY_MODEL_KEY)).contentFactory] ?? 'claude';
const factoryLanguage = (workspace, requested) => LANGS.has(requested) ? requested : LANGS.has(workspace.setting('contentFactorySettings')?.language) ? workspace.setting('contentFactorySettings').language : 'tr';
/**
 * Language of the generated text (plan, critique, revise, Enhance): the episode's own
 * "Çıktı dili", else the panel language. Messages and errors stay in the panel language.
 */
export const outputLanguage = (project, uiLang, requested) => LANGS.has(requested) ? requested : LANGS.has(project?.outputLang) ? project.outputLang : uiLang;

/**
 * @param {{
 *   workspace: any,
 *   claudeLocator?: { refresh(): Promise<{ available: boolean, path?: string, error?: string }> },
 *   geminiHandler?: (req: any, res: any) => Promise<unknown>,
 *   runners?: (req: any) => { runClaude?: Function, runGemini?: Function },
 *   clock?: { now(): number },
 *   log?: (line: string) => void,
 *   preview?: { previews: { register(runId: string, dir: string): string }, dataDir: string, runtimeScriptPath: () => string|null },
 *   styles?: { reel?: object, apify?: object },
 * }} options
 */
export function createContentFactoryRoutes({ workspace, claudeLocator, geminiHandler, runners, clock = { now: () => Date.now() }, log = line => console.info(line), preview = null, styles = {} }) {
  const buildRunners = runners ?? (req => ({
    ...(claudeLocator ? { runClaude: createClaudeRunner({ locator: claudeLocator }) } : {}),
    ...(geminiHandler ? { runGemini: createGeminiRunner({ handler: geminiHandler, request: req }) } : {}),
  }));
  /** projectId → run. One live run per project. */
  const runs = new Map();

  // Deleting an episode stops its plan run (no more provider calls) and drops its preview folder.
  onProjectDeleted(workspace, id => {
    const run = runs.get(id);
    if (run?.status === 'running') { run.deleted = true; run.abort.abort(); }
    if (preview?.dataDir) { try { fs.rmSync(path.join(preview.dataDir, 'content-factory', 'previews', id), { recursive: true, force: true }); } catch { /* best effort */ } }
  });

  const prune = () => {
    const now = clock.now();
    for (const [id, run] of runs) if (run.status !== 'running' && now - run.finishedAt > KEEP_FINISHED_MS) runs.delete(id);
  };

  // Subscription calls cost nothing per request (0, like claudeText.mjs);
  // Gemini is logged at its token price (sideCosts.mjs), or NULL when the price is unknown.
  const logUsage = async (user, provider, prompt, costUsd = null) => {
    try {
      await workspace.client(true).from('usage_logs').insert({
        user_id: user.id, action: 'enhance', model: MODEL_BY_PROVIDER[provider], prompt: prompt.slice(0, 500), image_count: 0,
        estimated_cost: provider === 'claude' ? 0 : Number.isFinite(costUsd) ? costUsd : null,
      });
    } catch { /* usage logging never fails a finished run */ }
  };

  const publicRun = run => run && {
    runId: run.runId, mode: run.mode, status: run.status, stage: run.stage, provider: run.provider, critic: run.critic,
    startedAt: run.startedAt, finishedAt: run.finishedAt ?? null,
    steps: run.steps.map(({ step, provider, status, durationMs }) => ({ step, provider, status, durationMs: durationMs ?? null })),
    error: run.error ?? null, warnings: run.warnings ?? [], planRevision: run.planRevision ?? null,
  };

  /** Wraps the runners so every provider call shows up as a progress step. */
  const tracked = (run, deps) => Object.fromEntries(Object.entries(deps).map(([key, fn]) => [key, async request => {
    const entry = { step: request.step, provider: key === 'runClaude' ? 'claude' : 'gemini', status: 'running', startedAt: clock.now() };
    run.stage = request.step; run.steps.push(entry);
    try {
      const output = await fn(request); entry.status = 'ok';
      // Gemini calls are priced from their usage; one without usage counts at the run's estimate.
      if (entry.provider === 'gemini') { const usd = geminiUsageUsd(output?.usage, clock.now()); if (usd == null) run.unpricedCalls += 1; else run.usd += usd; }
      return output;
    }
    catch (error) {
      entry.status = run.abort.signal.aborted ? 'cancelled' : 'failed';
      // Stopped mid-call: Gemini may bill what it processed. A refused or failed request is not billed.
      if (entry.provider === 'gemini' && run.abort.signal.aborted) run.unpricedCalls += 1;
      throw error;
    }
    finally { entry.durationMs = clock.now() - entry.startedAt; }
  }]));

  async function execute(run, project, deps, user) {
    try {
      if (run.mode === 'critique') {
        const state = project.planState;
        const result = await critiquePlan({ format: planStateFormat(state), plan: state.plan, provider: run.provider, lang: run.outputLang, videoScenes: reviewVideoScenes(state.plan), signal: run.abort.signal }, { ...tracked(run, deps), clock });
        if (run.abort.signal.aborted) throw new PlanError('aborted', {}, { lang: run.lang });
        try {
          const saved = saveCritique(workspace, project.id, result, state.planRevision);
          run.planRevision = saved.planState.planRevision;
        } catch (error) {
          if (error.code === 'CF_CONFLICT') { run.status = 'failed'; run.error = routeError('conflict'); return; }
          throw error;
        }
      } else if (run.mode === 'revise') {
        const state = project.planState;
        const result = await reviseWithInstruction({
          format: planStateFormat(state), plan: state.plan, instruction: run.instruction, provider: run.provider, critic: run.critic, lang: run.outputLang,
          videoScenes: reviewVideoScenes(state.plan), characters: seriesCharacters(workspace, project), signal: run.abort.signal,
        }, { ...tracked(run, deps), clock });
        if (run.abort.signal.aborted) throw new PlanError('aborted', {}, { lang: run.lang });
        // Saved like a new plan (new generation), so later steps see the plan changed; the style travels with it.
        let saved;
        try { saved = savePlanResult(workspace, project.id, result, state.planRevision, state.style ?? null); }
        catch (error) {
          if (error.code === 'CF_CONFLICT') { run.status = 'failed'; run.error = routeError('revise_conflict'); return; }
          throw error;
        }
        run.planRevision = saved.planState.planRevision;
        run.warnings = result.warnings;
      } else {
        const result = await generatePlan({
          format: projectFormat(project), topic: project.topic, provider: run.provider, critic: run.critic, lang: run.outputLang,
          series: { title: project.seriesTitle, episodeNumber: project.episodeNumber },
          characters: seriesCharacters(workspace, project), signal: run.abort.signal,
        }, { ...tracked(run, deps), clock });
        // Cancel wins over a result that arrived after it: nothing is saved.
        if (run.abort.signal.aborted) throw new PlanError('aborted', {}, { lang: run.lang });
        let saved;
        try { saved = savePlanResult(workspace, project.id, result, project.planState?.planRevision ?? null, usesDraftStyle(project) ? project.style : null); }
        catch (error) {
          if (error.code === 'CF_CONFLICT') { run.status = 'failed'; run.error = routeError('plan_conflict'); return; }
          throw error;
        }
        run.planRevision = saved.planState.planRevision;
        run.warnings = result.warnings;
      }
      run.status = 'done';
    } catch (error) {
      run.status = error?.code === 'aborted' ? 'cancelled' : 'failed';
      run.error = run.deleted ? routeError('deleted') : planErrorBody(error);
      if (!(error instanceof PlanError)) console.warn(`[content-factory] plan run failed: ${error?.message ?? error}`);
    } finally {
      run.finishedAt = clock.now(); run.stage = null;
      log(`[content-factory] ${run.mode} status=${run.status} provider=${run.provider} calls=${run.steps.length} ms=${run.finishedAt - run.startedAt}`);
      const label = `Content Factory · ${run.mode === 'critique' ? 'critic' : run.mode === 'revise' ? 'revise' : 'plan'}: ${project.topic}`;
      if (run.steps.length && run.provider === 'gemini') {
        // A call that may have been billed without a known price counts at the estimate (once per run, approximate).
        const known = Math.round(run.usd * 1e6) / 1e6;
        const usd = run.unpricedCalls ? null : known;
        const fallback = Math.round((known + (run.estimateUsd ?? 0)) * 1e6) / 1e6;
        await logUsage(user, 'gemini', label, usd ?? fallback);
        recordSideCost(workspace, project.id, { kind: run.mode === 'critique' ? 'gemini_critique' : 'gemini_plan', usd, estimateUsd: fallback, label, at: clock.now() });
      } else if (run.steps.length) await logUsage(user, run.provider, label);
    }
  }

  async function plan(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const user = await requireUser(req, res);
    if (!user) return;
    prune();
    if (req.method === 'GET') {
      let project;
      try { project = readProject(workspace, req.query?.projectId); } catch { return res.status(400).json(rejectBody('invalid_id', req)); }
      return res.status(200).json({ run: publicRun(runs.get(project?.id ?? req.query.projectId)) ?? null });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const lang = factoryLanguage(workspace, req.body?.lang);
    const mode = req.body?.mode === 'critique' || req.body?.mode === 'revise' ? req.body.mode : 'plan';
    let project;
    try { project = readProject(workspace, req.body?.projectId); } catch { return res.status(400).json(rejectBody('invalid_id', req)); }
    const reject = (status, code) => res.status(status).json({ error: routeError(code)[lang], code, messages: routeError(code) });
    if (!project) return reject(404, 'not_found');
    if (mode === 'plan' && !projectFormat(project)) return reject(400, 'unknown_format');
    if (mode !== 'plan' && !project.planState?.plan) return reject(409, 'no_plan');
    let instruction = null;
    if (mode === 'revise') {
      try { instruction = cleanInstruction(req.body?.instruction, lang); }
      catch (error) { const body = planErrorBody(error); return res.status(400).json({ error: body[lang], code: body.code, messages: body }); }
      if (!planStateFormat(project.planState)) return reject(400, 'unknown_format');
    }
    if (runs.get(project.id)?.status === 'running') return reject(409, 'running');
    if ([...runs.values()].filter(run => run.status === 'running').length >= MAX_RUNNING) return reject(429, 'busy');
    const provider = factoryProvider(workspace);
    const critic = mode === 'critique' ? true : project.planner?.critic !== false;
    let estimateUsd = null;
    if (provider === 'gemini') {
      // Paid: quoted from the prompt sizes, confirmed by the user, and inside the episode cap with what it already committed.
      estimateUsd = estimatePlanRunUsd(project, mode, { critic, characters: mode === 'critique' ? [] : seriesCharacters(workspace, project), instruction: instruction ?? '', now: clock.now() });
      const money = episodeMoney(workspace, { projectId: project.id });
      const quote = { estimateUsd, budgetCapUsd: money.capUsd, committedUsd: money.committedUsd, overBudget: estimateUsd != null && overCap(money, estimateUsd) };
      if (!Number.isFinite(req.body?.confirmUsd) || estimateUsd == null || Math.abs(req.body.confirmUsd - estimateUsd) > 1e-9) return res.status(402).json({ error: routeError('paid_confirm')[lang], code: 'paid_confirm', messages: routeError('paid_confirm'), estimateUsd, quote });
      if (quote.overBudget) return res.status(402).json({ error: routeError('over_budget')[lang], code: 'over_budget', messages: routeError('over_budget'), estimateUsd, quote });
    }
    const run = {
      runId: `${project.id}:${clock.now()}`, mode, status: 'running', stage: null, lang, outputLang: outputLanguage(project, lang),
      provider, critic, estimateUsd, usd: 0, unpricedCalls: 0, instruction,
      startedAt: clock.now(), steps: [], abort: new AbortController(),
    };
    runs.set(project.id, run);
    run.done = execute(run, project, buildRunners(req), user);
    return res.status(202).json({ run: publicRun(run) });
  }

  async function cancel(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!await requireUser(req, res)) return;
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const run = runs.get(String(req.body?.projectId ?? ''));
    if (!run || run.status !== 'running') return res.status(200).json({ run: publicRun(run) ?? null, cancelled: false });
    run.abort.abort();
    return res.status(200).json({ run: publicRun(run), cancelled: true });
  }

  async function enhance(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const user = await requireUser(req, res);
    if (!user) return;
    const lang = factoryLanguage(workspace, req.body?.lang);
    const formatId = req.body?.formatId;
    if (formatId != null && !resolveFormat(formatId)) return res.status(400).json({ error: ROUTE_MESSAGES.unknown_format[lang], code: 'unknown_format', messages: routeError('unknown_format') });
    let project = null;
    if (req.body?.projectId != null) { try { project = readProject(workspace, req.body.projectId); } catch { return res.status(400).json(rejectBody('invalid_id', req)); } }
    const provider = factoryProvider(workspace);
    let estimateUsd = null;
    if (provider === 'gemini' && project) {
      // Small but paid: it must fit the episode cap with what the episode already committed, and it is counted there.
      const refineChars = String(req.body?.previousSuggestion ?? '').length + String(req.body?.instruction ?? '').length;
      estimateUsd = estimateGeminiUsd({ promptChars: String(req.body?.topic ?? '').length + refineChars + 6000, outputTokens: ENHANCE_OUTPUT_TOKENS }, clock.now());
      const money = episodeMoney(workspace, { projectId: project.id });
      if (overCap(money, estimateUsd)) return res.status(402).json({ error: routeError('over_budget')[lang], code: 'over_budget', messages: routeError('over_budget'), estimateUsd });
    }
    // A closed request (the panel cancelled or closed) stops the CLI.
    const abort = new AbortController();
    const close = () => { if (!res.writableEnded) abort.abort(); };
    res.on?.('close', close);
    let sent = false;
    try {
      const result = await enhanceTopic({
        // A draft with its own style is enhanced against that style, not the preset.
        topic: req.body?.topic, previousSuggestion: req.body?.previousSuggestion, instruction: req.body?.instruction, format: project && usesDraftStyle(project) ? projectFormat(project) : formatId ? resolveFormat(formatId) : null, provider,
        // The panel sends the draft's current choice (it may not be saved yet); invalid values fall back.
        lang: outputLanguage(project, lang, req.body?.outputLang),
        characters: project ? seriesCharacters(workspace, project) : [], signal: abort.signal,
      }, ((deps) => Object.fromEntries(Object.entries(deps).map(([key, fn]) => [key, request => { sent = true; return fn(request); }])))(buildRunners(req)));
      const label = `Content Factory · topic: ${result.originalTopic}`;
      if (provider === 'gemini') {
        const usd = geminiUsageUsd(result.usage, clock.now());
        await logUsage(user, provider, label, usd);
        if (project) recordSideCost(workspace, project.id, { kind: 'gemini_enhance', usd, estimateUsd, label, at: clock.now() });
      } else await logUsage(user, provider, label);
      log(`[content-factory] enhance status=done provider=${provider}`);
      return res.status(200).json({ result });
    } catch (error) {
      // Sent and then stopped or failed: Gemini may bill what it processed, so the usage row is written anyway (price unknown).
      if (provider === 'gemini' && sent && (error.code === 'aborted' || error.code === 'bad_enhance')) {
        const label = `Content Factory · topic (${error.code === 'aborted' ? 'stopped' : 'failed'}): ${String(req.body?.topic ?? '').slice(0, 200)}`;
        await logUsage(user, provider, label, null);
        if (project && estimateUsd != null) recordSideCost(workspace, project.id, { kind: 'gemini_enhance', usd: null, estimateUsd, label, at: clock.now() });
      }
      const body = planErrorBody(error);
      const status = error.code === 'aborted' ? 499 : ['empty_topic', 'topic_too_long', 'bad_refine'].includes(error.code) ? 400 : error.code === 'provider_unavailable' ? 503 : 502;
      log(`[content-factory] enhance status=${status} provider=${provider}`);
      if (res.writableEnded || res.destroyed) return;
      return res.status(status).json({ error: body[lang], code: body.code, messages: body });
    } finally { res.off?.('close', close); }
  }

  /** Draft preview: local placeholder frames only, no provider or image calls. */
  async function previewDraft(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!await requireUser(req, res)) return;
    const lang = factoryLanguage(workspace, req.body?.lang);
    const reject = (status, code) => res.status(status).json({ error: routeError(code)[lang], code, messages: routeError(code) });
    if (!preview) return reject(503, 'preview_unavailable');
    let project;
    try { project = readProject(workspace, req.body?.projectId); } catch { return res.status(400).json(rejectBody('invalid_id', req)); }
    if (!project) return reject(404, 'not_found');
    if (!project.planState?.plan) return reject(409, 'no_plan');
    try {
      const result = composePreviewDraft({ project, dataDir: preview.dataDir, runtimeScriptPath: preview.runtimeScriptPath(), previews: preview.previews, stills: selectedStillFiles(workspace, project),
        clips: selectedClipFiles(workspace, project), mix: project.mix ?? null, audioFileOf: mixFileResolver(workspace), generatedAudio: generatedAudioKeys(workspace, project) });
      log(`[content-factory] preview status=done scenes=${result.sceneCount}`);
      // The run id is stable per project; the query only makes the player reload a recomposed draft.
      return res.status(200).json({ preview: { ...result, url: `${result.url}?v=${clock.now()}`, planRevision: project.planState.planRevision ?? null } });
    } catch (error) {
      if (error.code === 'runtime_missing') return reject(409, 'runtime_missing');
      if (error.code === 'no_plan' || error.code === 'no_scenes') return reject(409, 'no_plan');
      console.warn(`[content-factory] preview failed: ${error?.message ?? error}`);
      return reject(500, 'preview_failed');
    }
  }

  return {
    routes: {
      'content-factory-enhance': enhance, 'content-factory-plan': plan, 'content-factory-plan-cancel': cancel, 'content-factory-preview': previewDraft,
      ...createStyleRoutes({ workspace, buildRunners, provider: factoryProvider, language: factoryLanguage, logUsage, log, ...styles }),
      ...createMixRoutes({ workspace }).routes,
    },
    /** Test hook: waits for a project's current run to settle. */
    settled: projectId => runs.get(projectId)?.done ?? Promise.resolve(),
  };
}
