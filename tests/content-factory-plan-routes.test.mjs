import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalWorkspace } from '../desktop/server/store.mjs';
import { LOCAL_AUTH, setWorkspace } from '../desktop/server/context.mjs';
import { createContentFactoryRoutes, factoryProvider } from '../desktop/server/contentFactory/routes.mjs';
import { buildTopicEnhancePrompt, buildTopicEnhanceSchema, ENHANCE_INSTRUCTION_MAX_CHARS, enhanceTopic, normalizeTopicEnhance } from '../desktop/server/contentFactory/topicEnhance.mjs';
import { validateSchema } from '../desktop/server/contentFactory/plan/schema.mjs';
import { approveCritique, freePlan, topicAnswer, validPlan } from './fixtures/content-factory-plan.mjs';

// Fork: Content Factory plan endpoints with fake runners only. No CLI, no
// Gemini, no network: every provider answer below is canned JSON.

let dir, store;
test.beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-cf-routes-')); store = new LocalWorkspace(dir); setWorkspace(store); });
test.afterEach(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const rpc = (name, args = {}) => store.execute({ rpc: name, args }, false);
const ok = (name, args) => { const result = rpc(name, args); assert.equal(result.error, null, `${name}: ${result.error?.message}`); return result.data; };
const TOPIC = 'Poyraz vs Lodos, köprüde gün batımı düellosu';
const newProject = (draft = {}) => ok('create_content_factory_project', { p_draft: { topic: TOPIC, formatId: 'bogaz-duellosu', ...draft } });

function fakeRes() {
  const listeners = {};
  const res = {
    statusCode: 200, body: undefined, writableEnded: false, destroyed: false, headers: {},
    setHeader(name, value) { res.headers[name] = value; return res; },
    status(code) { res.statusCode = code; return res; },
    json(body) { res.body = body; res.writableEnded = true; return res; },
    on(event, fn) { (listeners[event] ??= []).push(fn); return res; },
    off(event, fn) { listeners[event] = (listeners[event] ?? []).filter(f => f !== fn); return res; },
    emit(event) { (listeners[event] ?? []).forEach(fn => fn()); },
  };
  return res;
}
const request = (method, body, query) => ({ method, body, query, headers: {}, [LOCAL_AUTH]: true });
async function call(handler, method, body, query) { const res = fakeRes(); await handler(request(method, body, query), res); return res; }

/** Fake runner that answers per step and records every request. */
function fakeRunner(answers = {}) {
  const calls = [];
  const run = async req => {
    calls.push(req);
    const answer = answers[req.step];
    if (typeof answer === 'function') return answer(req);
    if (answer instanceof Error) throw answer;
    return { text: JSON.stringify(answer ?? (req.step === 'critic' ? approveCritique() : validPlan())), usage: { input_tokens: 10, output_tokens: 20 } };
  };
  return { run, calls };
}

function setup({ claude = fakeRunner(), gemini = fakeRunner(), clock } = {}) {
  const logs = [];
  const api = createContentFactoryRoutes({ workspace: store, runners: () => ({ runClaude: claude.run, runGemini: gemini.run }), log: line => logs.push(line), ...(clock ? { clock } : {}) });
  return { ...api, ...api.routes, claude, gemini, logs };
}
const usageRows = () => store.execute({ table: 'usage_logs', op: 'select', columns: '*' }, true).data ?? [];

test('plan: start → poll → plan, critique and usage are stored on the project', async () => {
  const api = setup();
  const project = newProject();
  const started = await call(api['content-factory-plan'], 'POST', { projectId: project.id, lang: 'tr' });
  assert.equal(started.statusCode, 202);
  assert.equal(started.body.run.status, 'running');
  assert.equal(started.body.run.provider, 'claude', 'the contentFactory badge slot defaults to Claude');
  assert.equal(started.body.run.critic, true, 'critic follows the project (default on)');
  await api.settled(project.id);

  const polled = await call(api['content-factory-plan'], 'GET', undefined, { projectId: project.id });
  assert.equal(polled.body.run.status, 'done');
  assert.deepEqual(polled.body.run.steps.map(s => [s.step, s.status]), [['plan', 'ok'], ['critic', 'ok']]);
  assert.equal(polled.body.run.stage, null);

  const saved = ok('get_content_factory_project', { p_id: project.id });
  assert.equal(saved.step, 'plan', 'a setup-step draft moves to the plan step');
  assert.equal(saved.revision, project.revision, 'plan writes do not bump the draft revision (no autosave conflicts)');
  assert.equal(saved.planState.planRevision, 1);
  assert.equal(saved.planState.plan.scenes.length, 12);
  assert.equal(saved.planState.critique.verdict, 'approve');
  assert.equal(saved.planState.validation.ok, true);
  assert.equal(saved.planState.run.usage.calls, 2);
  assert.equal(saved.planState.run.usage.inputTokens, 20);
  assert.deepEqual(saved.planState.format.motionIfStill.slice(0, 2), ['ken-burns-in', 'ken-burns-out']);
  assert.equal(saved.planState.plan.costEstimate.videoClips, 3);

  const usage = usageRows();
  assert.equal(usage.length, 1, 'one usage row per plan run');
  assert.equal(usage[0].action, 'enhance');
  assert.equal(usage[0].model, 'anthropic/claude-opus-5.5');
  assert.equal(Number(usage[0].estimated_cost), 0, 'subscription calls cost 0');
  assert.ok(usage[0].prompt.startsWith(`Content Factory · plan: ${TOPIC}`));
});

test('plan: critic off on the project means one call; Gemini slot runs Gemini', async () => {
  ok('save_enhance_text_model', { p_slot: 'contentFactory', p_model: 'gemini-3.8-flash' });
  const at = Date.UTC(2026, 9, 31);
  const api = setup({ clock: { now: () => at } });
  assert.equal(factoryProvider(store), 'gemini');
  const project = newProject({ planner: { strategy: 'single', critic: false } });
  // Paid: the first request only quotes; nothing runs until that exact estimate comes back confirmed.
  const quoted = await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  assert.equal(quoted.statusCode, 402);
  assert.equal(quoted.body.code, 'paid_confirm');
  assert.ok(quoted.body.estimateUsd >= 0.01);
  assert.equal(api.gemini.calls.length, 0);
  assert.equal((await call(api['content-factory-plan'], 'POST', { projectId: project.id, confirmUsd: quoted.body.estimateUsd + 0.01 })).statusCode, 402, 'another amount is not a confirmation');
  assert.equal((await call(api['content-factory-plan'], 'POST', { projectId: project.id, confirmUsd: quoted.body.estimateUsd })).statusCode, 202);
  await api.settled(project.id);
  assert.equal(api.claude.calls.length, 0);
  assert.deepEqual(api.gemini.calls.map(c => c.step), ['plan']);
  const saved = ok('get_content_factory_project', { p_id: project.id });
  assert.equal(saved.planState.critique, null);
  assert.equal(usageRows()[0].model, 'gemini-3.8-flash');
  // 10 input + 20 output tokens at the intro price.
  const usd = (10 * 0.75 + 20 * 3.75) / 1e6;
  assert.equal(Number(usageRows()[0].estimated_cost), Math.round(usd * 1e6) / 1e6, 'priced from the token usage');
  assert.deepEqual(saved.production.sideCosts.map(e => [e.kind, e.usd, e.approx]), [['gemini_plan', Math.round(usd * 1e4) / 1e4, false]], 'counted as spent money of the episode');
});

test('plan: a Gemini run that does not fit the episode cap is refused before any call', async () => {
  ok('save_enhance_text_model', { p_slot: 'contentFactory', p_model: 'gemini-3.8-flash' });
  const api = setup({ clock: { now: () => Date.UTC(2026, 9, 31) } });
  const project = newProject({ budgetCapUsd: 0.5 });
  const record = store.get('content_factory_projects', project.id);
  // Earlier paid calls already used the cap (a reel lookup counts like production).
  store.put('content_factory_projects', project.id, { ...record, production: { version: 1, revision: 1, items: {}, approvals: [], folder: null, sideCosts: [{ kind: 'apify_reel', usd: 0.5, approx: false, at: 1, label: 'x' }] } });
  const quoted = await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  assert.equal(quoted.body.quote.overBudget, true);
  const refused = await call(api['content-factory-plan'], 'POST', { projectId: project.id, confirmUsd: quoted.body.estimateUsd });
  assert.equal(refused.statusCode, 402);
  assert.equal(refused.body.code, 'over_budget');
  assert.equal(api.gemini.calls.length, 0);
});

test('plan: refuses unknown and duplicate runs; GET with a bad id is 400', async () => {
  let release;
  const slow = fakeRunner({ plan: () => new Promise(resolve => { release = () => resolve({ text: JSON.stringify(validPlan()) }); }) });
  const api = setup({ claude: slow });
  assert.equal((await call(api['content-factory-plan'], 'POST', { projectId: 'missing' })).statusCode, 404);
  assert.equal((await call(api['content-factory-plan'], 'POST', { projectId: '../x' })).statusCode, 400);

  const project = newProject();
  assert.equal((await call(api['content-factory-plan'], 'POST', { projectId: project.id })).statusCode, 202);
  await new Promise(resolve => setImmediate(resolve));
  const twice = await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  assert.equal(twice.statusCode, 409);
  assert.equal(twice.body.code, 'running');
  const progress = await call(api['content-factory-plan'], 'GET', undefined, { projectId: project.id });
  assert.equal(progress.body.run.stage, 'plan', 'progress names the running step');
  release();
  await api.settled(project.id);
  assert.equal((await call(api['content-factory-plan'], 'GET', undefined, { projectId: '../x' })).statusCode, 400);
  assert.equal((await call(api['content-factory-plan'], 'PUT', {})).statusCode, 405);
});

test('plan: a free-mode (stilsiz) project plans with its chosen length', async () => {
  const claude = fakeRunner({ plan: freePlan({ seconds: 45, count: 6 }) });
  const api = setup({ claude });
  const free = newProject({ styleMode: 'free', formatId: null, durationSec: 45, topic: 'Çay vs Kahve (maskot düellosu)' });
  const started = await call(api['content-factory-plan'], 'POST', { projectId: free.id, lang: 'tr' });
  assert.equal(started.statusCode, 202);
  await api.settled(free.id);
  const saved = ok('get_content_factory_project', { p_id: free.id });
  assert.equal(saved.planState.formatId, 'free-45');
  assert.equal(saved.planState.plan.durationSec, 45);
  assert.equal(saved.planState.validation.ok, true, JSON.stringify(saved.planState.validation.errors));
  assert.equal(saved.planState.format.totalSeconds, 45);
  assert.deepEqual(claude.calls.map(c => c.step), ['plan', 'critic']);

  // The critique-only pass works on the free plan too.
  await call(api['content-factory-plan'], 'POST', { projectId: free.id, mode: 'critique' });
  await api.settled(free.id);
  assert.equal(ok('get_content_factory_project', { p_id: free.id }).planState.critique.verdict, 'approve');
});

test('cancel aborts the runner signal and leaves the project without a plan', async () => {
  let seen;
  const hanging = fakeRunner({ plan: req => new Promise((_, reject) => { seen = req.signal; req.signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { code: 'aborted' }))); }) });
  const api = setup({ claude: hanging });
  const project = newProject();
  await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  await new Promise(resolve => setImmediate(resolve));
  const cancelled = await call(api['content-factory-plan-cancel'], 'POST', { projectId: project.id });
  assert.equal(cancelled.body.cancelled, true);
  await api.settled(project.id);
  assert.equal(seen.aborted, true);
  const run = (await call(api['content-factory-plan'], 'GET', undefined, { projectId: project.id })).body.run;
  assert.equal(run.status, 'cancelled');
  assert.equal(run.error.code, 'aborted');
  assert.match(run.error.tr, /iptal/);
  assert.equal(run.steps[0].status, 'cancelled');
  assert.equal(ok('get_content_factory_project', { p_id: project.id }).planState, undefined);
  const again = await call(api['content-factory-plan-cancel'], 'POST', { projectId: project.id });
  assert.equal(again.body.cancelled, false, 'cancelling a finished run is a no-op');
});

test('cancel wins over a runner that ignores the signal: the late result is not saved', async () => {
  let release;
  const deaf = fakeRunner({ plan: () => new Promise(resolve => { release = () => resolve({ text: JSON.stringify(validPlan()) }); }) });
  const api = setup({ claude: deaf });
  const project = newProject();
  await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await call(api['content-factory-plan-cancel'], 'POST', { projectId: project.id })).body.cancelled, true);
  release();
  await api.settled(project.id);
  const run = (await call(api['content-factory-plan'], 'GET', undefined, { projectId: project.id })).body.run;
  assert.equal(run.status, 'cancelled');
  assert.deepEqual(api.claude.calls.map(c => c.step), ['plan'], 'no critic call after cancel');
  assert.equal(ok('get_content_factory_project', { p_id: project.id }).planState, undefined);
});

test('a regeneration does not overwrite plan edits saved while it ran', async () => {
  const api = setup();
  const project = newProject();
  await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  await api.settled(project.id);
  let release;
  const slow = fakeRunner({ plan: () => new Promise(resolve => { release = () => resolve({ text: JSON.stringify(validPlan()) }); }) });
  const api2 = setup({ claude: slow });
  await call(api2['content-factory-plan'], 'POST', { projectId: project.id, lang: 'en' });
  await new Promise(resolve => setImmediate(resolve));
  const state = ok('get_content_factory_project', { p_id: project.id }).planState;
  const edited = structuredClone(state.plan); edited.scenes[0].imagePrompt = 'Edited during the run.';
  ok('update_content_factory_plan', { p_id: project.id, p_plan: edited, p_plan_revision: state.planRevision });
  release();
  await api2.settled(project.id);
  const run = (await call(api2['content-factory-plan'], 'GET', undefined, { projectId: project.id })).body.run;
  assert.equal(run.status, 'failed');
  assert.equal(run.error.code, 'plan_conflict');
  assert.equal(ok('get_content_factory_project', { p_id: project.id }).planState.plan.scenes[0].imagePrompt, 'Edited during the run.');
});

test('deleting an episode stops its plan run and removes its preview folder', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-cf-del-'));
  try {
    let seen;
    const hanging = fakeRunner({ plan: req => new Promise((_, reject) => { seen = req.signal; req.signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { code: 'aborted' }))); }) });
    const api = createContentFactoryRoutes({ workspace: store, runners: () => ({ runClaude: hanging.run }), log: () => {}, preview: { previews: { register: () => '' }, dataDir, runtimeScriptPath: () => null } });
    const project = newProject();
    const folder = path.join(dataDir, 'content-factory', 'previews', project.id);
    fs.mkdirSync(folder, { recursive: true });
    await call(api.routes['content-factory-plan'], 'POST', { projectId: project.id });
    await new Promise(resolve => setImmediate(resolve));
    ok('delete_content_factory_project', { p_id: project.id });
    await api.settled(project.id);
    assert.equal(seen.aborted, true);
    const run = (await call(api.routes['content-factory-plan'], 'GET', undefined, { projectId: project.id })).body.run;
    assert.equal(run.status, 'cancelled');
    assert.equal(run.error.code, 'deleted');
    assert.equal(fs.existsSync(folder), false);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('runner errors with both languages show the matching language; bad ids carry TR/EN messages', async () => {
  const failing = Object.assign(new Error('Gemini API anahtarı yok.'), { messages: { tr: 'Gemini API anahtarı yok.', en: 'The Gemini API key is missing.' } });
  const api = setup({ claude: fakeRunner({ plan: failing }) });
  const project = newProject();
  await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  await api.settled(project.id);
  const run = (await call(api['content-factory-plan'], 'GET', undefined, { projectId: project.id })).body.run;
  assert.match(run.error.tr, /anahtarı yok/);
  assert.match(run.error.en, /key is missing/);
  assert.doesNotMatch(run.error.en, /anahtar/);
  const bad = await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, projectId: '../x', lang: 'en' });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.body.error, 'Invalid project id.');
  assert.match(bad.body.messages.tr, /Geçersiz/);
  const format = await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, formatId: 'nope', lang: 'en' });
  assert.equal(format.body.code, 'unknown_format');
});

test('a failing provider ends the run with a TR/EN error; nothing is stored', async () => {
  const api = setup({ claude: fakeRunner({ plan: new Error('Claude CLI bulunamadı.') }) });
  const project = newProject();
  await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  await api.settled(project.id);
  const run = (await call(api['content-factory-plan'], 'GET', undefined, { projectId: project.id })).body.run;
  assert.equal(run.status, 'failed');
  assert.equal(run.error.code, 'provider_failed');
  assert.match(run.error.tr, /Claude CLI bulunamadı/);
  assert.match(run.error.en, /failed during planning/);
  assert.equal(ok('get_content_factory_project', { p_id: project.id }).planState, undefined);
});

test('a second episode reuses the series characters as locked looks', async () => {
  const api = setup();
  const first = newProject();
  await call(api['content-factory-plan'], 'POST', { projectId: first.id });
  await api.settled(first.id);
  const second = ok('create_content_factory_project', { p_draft: { topic: 'Rövanş', formatId: 'bogaz-duellosu' }, p_series_id: first.seriesId });
  const changed = validPlan();
  changed.characters[0].lockedLook = 'A different look the model invented.';
  api.claude.calls.length = 0;
  const api2 = setup({ claude: fakeRunner({ plan: { ...changed } }) });
  await call(api2['content-factory-plan'], 'POST', { projectId: second.id });
  await api2.settled(second.id);
  assert.match(api2.claude.calls[0].user, /Original anime fighter POYRAZ/, 'locked characters are sent to the planner');
  const saved = ok('get_content_factory_project', { p_id: second.id });
  assert.equal(saved.planState.plan.characters[0].lockedLook, 'Original anime fighter POYRAZ, distinctive outfit and weapon.');
});

test('critique mode runs exactly one critic call on the stored plan', async () => {
  const api = setup();
  const project = newProject({ planner: { strategy: 'single', critic: false } });
  await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  await api.settled(project.id);
  const critic = { ...approveCritique(), verdict: 'revise', findings: [{ sceneId: 's01', severity: 'major', rule: 'hook', problem: 'Zayıf.', suggestion: 'Güçlendir.' }] };
  const api2 = setup({ claude: fakeRunner({ critic }) });
  const none = newProject();
  assert.equal((await call(api2['content-factory-plan'], 'POST', { projectId: none.id, mode: 'critique' })).statusCode, 409);
  await call(api2['content-factory-plan'], 'POST', { projectId: project.id, mode: 'critique' });
  await api2.settled(project.id);
  assert.deepEqual(api2.claude.calls.map(c => c.step), ['critic']);
  const saved = ok('get_content_factory_project', { p_id: project.id });
  assert.equal(saved.planState.critique.verdict, 'revise');
  assert.equal(saved.planState.planRevision, 2);
});

test('plan edits persist with their own revision; shape is enforced, video count is not', async () => {
  const api = setup();
  const project = newProject();
  await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  await api.settled(project.id);
  const state = ok('get_content_factory_project', { p_id: project.id }).planState;
  const edited = structuredClone(state.plan);
  // Six video scenes: above the format's 0–4, allowed in review as information.
  for (const i of [1, 2, 3]) { edited.scenes[i].kind = 'video'; edited.scenes[i].videoPrompt = 'Wind spirals.'; edited.scenes[i].motionIfStill = null; }
  edited.scenes[0].imagePrompt = 'Edited prompt.';
  const stillIndex = edited.scenes.findIndex(scene => scene.kind === 'still');
  edited.scenes[stillIndex].videoPromptStash = 'Kept motion.';
  const saved = ok('update_content_factory_plan', { p_id: project.id, p_plan: edited, p_plan_revision: state.planRevision });
  assert.equal(saved.planRevision, state.planRevision + 1);
  assert.equal(saved.plan.scenes[0].imagePrompt, 'Edited prompt.');
  assert.equal(saved.plan.costEstimate.videoClips, 6, 'cost counts follow the edit');
  assert.ok(!saved.reviewValidation.errors.some(e => e.code === 'video_count'), 'any video count is fine in review');
  assert.ok(saved.editedAt > 0);
  const reread = ok('get_content_factory_project', { p_id: project.id });
  assert.equal(reread.planState.plan.scenes[0].imagePrompt, 'Edited prompt.');
  assert.equal(reread.planState.plan.scenes[stillIndex].videoPromptStash, 'Kept motion.', 'a still keeps its stashed motion prompt');
  assert.equal(reread.planState.generation, state.generation, 'a plan edit never bumps the plan generation');
  assert.equal(reread.revision, project.revision, 'draft revision untouched');

  assert.equal(rpc('update_content_factory_plan', { p_id: project.id, p_plan: edited, p_plan_revision: state.planRevision }).error.code, 'CF_CONFLICT');
  const broken = structuredClone(edited); broken.scenes[0].kind = 'animated';
  assert.equal(rpc('update_content_factory_plan', { p_id: project.id, p_plan: broken, p_plan_revision: saved.planRevision }).error.code, 'CF_INVALID');
  const extra = structuredClone(edited); extra.characters.pop();
  assert.equal(rpc('update_content_factory_plan', { p_id: project.id, p_plan: extra, p_plan_revision: saved.planRevision }).error.code, 'CF_INVALID');
  assert.equal(rpc('update_content_factory_plan', { p_id: project.id, p_plan: edited }).error.code, 'CF_INVALID');
  assert.equal(rpc('update_content_factory_plan', { p_id: newProject().id, p_plan: edited, p_plan_revision: 1 }).error.code, 'CF_NOT_FOUND');
  // The draft path still cannot write planState.
  assert.equal(rpc('update_content_factory_project', { p_id: project.id, p_revision: project.revision, p_patch: { planState: null } }).error.code, 'CF_INVALID');
});

test('topic Enhance: schema, provider from the badge slot, usage row, errors', async () => {
  const api = setup({ claude: fakeRunner({ enhance: topicAnswer() }) });
  const res = await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, formatId: 'bogaz-duellosu', lang: 'tr' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.result.hookOptions.length, 3);
  assert.equal(res.body.result.provider, 'claude');
  assert.deepEqual(res.body.result.risks, []);
  const sent = api.claude.calls[0];
  assert.equal(sent.step, 'enhance');
  assert.deepEqual(sent.schema, buildTopicEnhanceSchema());
  assert.match(sent.user, /Boğaz Düellosu/);
  assert.match(sent.system, /Turkish/);
  assert.ok(usageRows()[0].prompt.startsWith('Content Factory · topic: '));

  assert.equal((await call(api['content-factory-enhance'], 'POST', { topic: '   ' })).statusCode, 400);
  assert.equal((await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, formatId: 'nope' })).statusCode, 400);
  assert.equal((await call(api['content-factory-enhance'], 'GET')).statusCode, 405);
  const bad = setup({ claude: fakeRunner({ enhance: { improvedTopic: 'x' } }) });
  const badRes = await call(bad['content-factory-enhance'], 'POST', { topic: TOPIC, lang: 'en' });
  assert.equal(badRes.statusCode, 502);
  assert.equal(badRes.body.code, 'bad_enhance');
  assert.match(badRes.body.error, /expected format/);
});

test('topic Enhance again: refines the previous suggestion with the note, same schema, validated input', async () => {
  const api = setup({ claude: fakeRunner({ enhance: topicAnswer() }) });
  const previousSuggestion = 'Poyraz ve Lodos köprüde düelloya tutuşur; kazanan Boğaz\'ın rüzgârı olur.';
  const res = await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, previousSuggestion, instruction: '  daha komik olsun  ', lang: 'tr' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.result.originalTopic, TOPIC, 'the chain keeps the user\'s own topic');
  const sent = api.claude.calls[0];
  assert.deepEqual(sent.schema, buildTopicEnhanceSchema());
  assert.match(sent.system, /enhance-again round/);
  assert.ok(sent.user.includes(`Previous suggestion to improve:\n"""\n${previousSuggestion}\n"""`));
  assert.ok(sent.user.includes('User\'s note for this round:\n"""\ndaha komik olsun\n"""'), 'the note is trimmed');

  // An empty note is a plain re-improve; a long note is capped.
  const plain = buildTopicEnhancePrompt({ topic: TOPIC, lang: 'en', previousSuggestion: 'x', instruction: '' });
  assert.match(plain.user, /No note from the user/);
  await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, previousSuggestion, instruction: 'a'.repeat(900) });
  assert.ok(api.claude.calls[1].user.includes(`"""\n${'a'.repeat(ENHANCE_INSTRUCTION_MAX_CHARS)}\n"""`));
  assert.ok(!api.claude.calls[1].user.includes('a'.repeat(ENHANCE_INSTRUCTION_MAX_CHARS + 1)));
  // A first round has no refine block, even with a stray note.
  await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, instruction: 'daha komik' });
  assert.doesNotMatch(api.claude.calls[2].user, /Previous suggestion|daha komik/);
  assert.doesNotMatch(api.claude.calls[2].system, /enhance-again/);

  const badType = await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, previousSuggestion: { x: 1 }, lang: 'en' });
  assert.equal(badType.statusCode, 400);
  assert.equal(badType.body.code, 'bad_refine');
  assert.equal((await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, previousSuggestion: 'x', instruction: 5 })).statusCode, 400);
  const tooLong = await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, previousSuggestion: 'x'.repeat(2001) });
  assert.equal(tooLong.statusCode, 400);
  assert.equal(tooLong.body.code, 'topic_too_long');
  assert.equal(api.claude.calls.length, 3, 'invalid input never reaches the model');
});

test('topic Enhance again on Gemini: capped and counted on the episode like a normal enhance', async () => {
  ok('save_enhance_text_model', { p_slot: 'contentFactory', p_model: 'gemini-3.8-flash' });
  const api = setup({ gemini: fakeRunner({ enhance: topicAnswer() }), clock: { now: () => Date.UTC(2026, 9, 31) } });
  const project = newProject({ budgetCapUsd: 5 });
  const res = await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, previousSuggestion: 'öneri', instruction: 'twist ekle', projectId: project.id, lang: 'tr' });
  assert.equal(res.statusCode, 200);
  assert.equal(api.claude.calls.length, 0);
  assert.match(api.gemini.calls[0].user, /twist ekle/);
  const saved = ok('get_content_factory_project', { p_id: project.id });
  assert.deepEqual(saved.production.sideCosts.map(e => e.kind), ['gemini_enhance']);
  assert.equal(usageRows()[0].model, 'gemini-3.8-flash');

  const full = newProject({ budgetCapUsd: 0.5 });
  const record = store.get('content_factory_projects', full.id);
  store.put('content_factory_projects', full.id, { ...record, production: { version: 1, revision: 1, items: {}, approvals: [], folder: null, sideCosts: [{ kind: 'apify_reel', usd: 0.5, approx: false, at: 1, label: 'x' }] } });
  const refused = await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, previousSuggestion: 'öneri', instruction: 'twist', projectId: full.id });
  assert.equal(refused.statusCode, 402);
  assert.equal(refused.body.code, 'over_budget');
  assert.equal(api.gemini.calls.length, 1, 'an over-cap round is refused before any call');
});

test('topic Enhance: closing the request aborts the runner', async () => {
  let signal;
  const api = setup({ claude: fakeRunner({ enhance: req => new Promise((_, reject) => { signal = req.signal; req.signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { code: 'aborted' }))); }) }) });
  const res = fakeRes();
  const pending = api['content-factory-enhance'](request('POST', { topic: TOPIC }), res);
  await new Promise(resolve => setImmediate(resolve));
  res.emit('close');
  await pending;
  assert.equal(signal.aborted, true);
  assert.equal(res.statusCode, 499);
});

test('unauthenticated requests are refused', async () => {
  const api = setup();
  const res = fakeRes();
  await api['content-factory-plan']({ method: 'POST', body: {}, headers: {} }, res);
  assert.equal(res.statusCode, 401);
});

test('topic Enhance helpers trim, dedupe and reject malformed answers', async () => {
  assert.equal(validateSchema(topicAnswer(), buildTopicEnhanceSchema()).length, 0);
  assert.equal(normalizeTopicEnhance({ ...topicAnswer(), hookOptions: [] }), null);
  assert.equal(normalizeTopicEnhance({ ...topicAnswer(), extra: 1 }), null);
  const many = normalizeTopicEnhance({ ...topicAnswer(), hookOptions: ['A', 'A', 'B', 'C', 'D'], risks: ['gerçek kişi adı', 'gerçek kişi adı'] });
  assert.deepEqual(many.hookOptions, ['A', 'B', 'C']);
  assert.deepEqual(many.risks, ['gerçek kişi adı']);
  await assert.rejects(enhanceTopic({ topic: 'x', provider: 'gemini', lang: 'en' }, {}), error => error.code === 'provider_unavailable' && /not connected/.test(error.message));
  const fenced = await enhanceTopic({ topic: 'x', provider: 'claude', lang: 'tr' }, { runClaude: async () => ({ text: '```json\n' + JSON.stringify(topicAnswer()) + '\n```' }) });
  assert.equal(fenced.hookOptions[1], 'Boğaz kimin?');
});

test('the Content Factory model survives a build without that slot rewriting the shared Enhance setting', () => {
  ok('save_enhance_text_model', { p_slot: 'contentFactory', p_model: 'gemini-3.8-flash' });
  // An older build (composer and gallery slots only) saves its own choice over the shared object.
  store.setting('enhanceTextModels', { composer: 'gemini-3.8-flash', galleryEditor: 'anthropic/claude-opus-5.5' });
  assert.equal(factoryProvider(store), 'gemini');
  assert.equal(ok('get_enhance_text_models').contentFactory, 'gemini-3.8-flash');
});

test('revise mode: the note revises the saved plan and is stored as a new generation', async () => {
  const api = setup();
  const project = newProject({ planner: { strategy: 'single', critic: false } });
  await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  await api.settled(project.id);
  const before = ok('get_content_factory_project', { p_id: project.id }).planState;

  const revised = validPlan(); revised.scenes[2].narration = 'Poyraz kazanır.';
  const api2 = setup({ claude: fakeRunner({ revise: revised }) });
  const started = await call(api2['content-factory-plan'], 'POST', { projectId: project.id, mode: 'revise', instruction: '  3. sahnede Poyraz kazansın  ' });
  assert.equal(started.statusCode, 202);
  assert.equal(started.body.run.mode, 'revise');
  await api2.settled(project.id);
  assert.deepEqual(api2.claude.calls.map(c => c.step), ['revise'], 'critic off on the project: one call');
  assert.match(api2.claude.calls[0].user, /<request>\n3\. sahnede Poyraz kazansın\n<\/request>/);
  const polled = await call(api2['content-factory-plan'], 'GET', undefined, { projectId: project.id });
  assert.equal(polled.body.run.status, 'done');
  const saved = ok('get_content_factory_project', { p_id: project.id }).planState;
  assert.equal(saved.plan.scenes[2].narration, 'Poyraz kazanır.');
  assert.equal(saved.generation, before.generation + 1, 'later steps see a changed plan, as after a rewrite');
  assert.equal(saved.planRevision, before.planRevision + 1);
  assert.ok(usageRows().some(row => row.prompt.startsWith('Content Factory · revise:')));

  // Critic on: revise, then the critic reviews the revised plan.
  const withCritic = newProject();
  await call(api['content-factory-plan'], 'POST', { projectId: withCritic.id });
  await api.settled(withCritic.id);
  const api3 = setup();
  await call(api3['content-factory-plan'], 'POST', { projectId: withCritic.id, mode: 'revise', instruction: 'Kapanış daha sert olsun.' });
  await api3.settled(withCritic.id);
  assert.deepEqual(api3.claude.calls.map(c => c.step), ['revise', 'critic']);
});

test('revise mode: bad notes and missing plans are rejected; an invalid revision keeps the old plan', async () => {
  const api = setup();
  const empty = newProject();
  assert.equal((await call(api['content-factory-plan'], 'POST', { projectId: empty.id, mode: 'revise', instruction: 'x' })).statusCode, 409, 'no plan yet');
  const project = newProject({ planner: { strategy: 'single', critic: false } });
  await call(api['content-factory-plan'], 'POST', { projectId: project.id });
  await api.settled(project.id);
  const blank = await call(api['content-factory-plan'], 'POST', { projectId: project.id, mode: 'revise', instruction: '   ', lang: 'en' });
  assert.equal(blank.statusCode, 400);
  assert.equal(blank.body.code, 'empty_instruction');
  assert.match(blank.body.error, /What should change/);
  const long = await call(api['content-factory-plan'], 'POST', { projectId: project.id, mode: 'revise', instruction: 'a'.repeat(1001) });
  assert.equal(long.statusCode, 400);
  assert.equal(long.body.code, 'instruction_too_long');
  assert.equal(api.claude.calls.length, 1, 'only the first plan call ran');

  const before = ok('get_content_factory_project', { p_id: project.id }).planState;
  const broken = validPlan(); broken.scenes[0].durationSec = 9;
  const api2 = setup({ claude: fakeRunner({ revise: broken }) });
  await call(api2['content-factory-plan'], 'POST', { projectId: project.id, mode: 'revise', instruction: 'Bozuk olsun.' });
  await api2.settled(project.id);
  const polled = await call(api2['content-factory-plan'], 'GET', undefined, { projectId: project.id });
  assert.equal(polled.body.run.status, 'failed');
  assert.equal(polled.body.run.error.code, 'revise_invalid');
  const after = ok('get_content_factory_project', { p_id: project.id }).planState;
  assert.equal(after.planRevision, before.planRevision, 'nothing was saved');
  assert.deepEqual(after.plan, before.plan);
});

test('revise mode on Gemini is quoted, confirmed and capped like other plan runs', async () => {
  const project = newProject({ planner: { strategy: 'single', critic: false }, budgetCapUsd: 5 });
  await (async () => { const api = setup(); await call(api['content-factory-plan'], 'POST', { projectId: project.id }); await api.settled(project.id); })();
  ok('save_enhance_text_model', { p_slot: 'contentFactory', p_model: 'gemini-3.8-flash' });
  const at = Date.UTC(2026, 9, 31);
  const api = setup({ clock: { now: () => at } });
  const quoted = await call(api['content-factory-plan'], 'POST', { projectId: project.id, mode: 'revise', instruction: 'Daha hızlı.' });
  assert.equal(quoted.statusCode, 402);
  assert.equal(quoted.body.code, 'paid_confirm');
  assert.ok(quoted.body.estimateUsd > 0);
  assert.equal(api.gemini.calls.length, 0);
  assert.equal((await call(api['content-factory-plan'], 'POST', { projectId: project.id, mode: 'revise', instruction: 'Daha hızlı.', confirmUsd: quoted.body.estimateUsd })).statusCode, 202);
  await api.settled(project.id);
  assert.deepEqual(api.gemini.calls.map(c => c.step), ['revise']);
  const saved = ok('get_content_factory_project', { p_id: project.id });
  assert.deepEqual(saved.production.sideCosts.map(e => e.kind), ['gemini_plan'], 'counted on the episode');

  // The episode's earlier paid calls already used the cap: the revision is refused before any call.
  const record = store.get('content_factory_projects', project.id);
  store.put('content_factory_projects', project.id, { ...record, budgetCapUsd: 0.5, production: { ...record.production, sideCosts: [{ kind: 'apify_reel', usd: 0.5, approx: false, at: 1, label: 'x' }] } });
  const q = await call(api['content-factory-plan'], 'POST', { projectId: project.id, mode: 'revise', instruction: 'x' });
  assert.equal(q.body.quote.overBudget, true);
  const over = await call(api['content-factory-plan'], 'POST', { projectId: project.id, mode: 'revise', instruction: 'x', confirmUsd: q.body.estimateUsd });
  assert.equal(over.statusCode, 402);
  assert.equal(api.gemini.calls.length, 1, 'no call after the refusal');
  assert.equal(over.body.code, 'over_budget');
});
