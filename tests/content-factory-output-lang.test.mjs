import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalWorkspace } from '../desktop/server/store.mjs';
import { LOCAL_AUTH, setWorkspace } from '../desktop/server/context.mjs';
import { createContentFactoryRoutes, outputLanguage } from '../desktop/server/contentFactory/routes.mjs';
import { buildCriticPrompt, buildPlanPrompt, buildRepairPrompt, buildInstructionRevisePrompt } from '../desktop/server/contentFactory/plan/prompts.mjs';
import { buildTopicEnhancePrompt } from '../desktop/server/contentFactory/topicEnhance.mjs';
import { effectiveRules, validatePlan } from '../desktop/server/contentFactory/plan/schema.mjs';
import { resolveFormat } from '../desktop/server/contentFactory/plan/formats/index.mjs';
import { defaultDraftFields, effectiveOutputLang, sanitizeDraftPatch } from '../src/lib/contentFactory/project.ts';
import { approveCritique, topicAnswer, validPlan } from './fixtures/content-factory-plan.mjs';

// Fork: per-episode "Çıktı dili". Fake runners only: no CLI, no Gemini, no network.

let dir, store;
test.beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-cf-outlang-')); store = new LocalWorkspace(dir); setWorkspace(store); });
test.afterEach(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const rpc = (name, args = {}) => store.execute({ rpc: name, args }, false);
const ok = (name, args) => { const result = rpc(name, args); assert.equal(result.error, null, `${name}: ${result.error?.message}`); return result.data; };
const TOPIC = 'Poyraz vs Lodos, köprüde gün batımı düellosu';
const newProject = (draft = {}) => ok('create_content_factory_project', { p_draft: { topic: TOPIC, formatId: 'bogaz-duellosu', ...draft } });

function fakeRes() {
  const res = {
    statusCode: 200, body: undefined, writableEnded: false, destroyed: false,
    setHeader() { return res; }, status(code) { res.statusCode = code; return res; },
    json(body) { res.body = body; res.writableEnded = true; return res; }, on() { return res; }, off() { return res; },
  };
  return res;
}
async function call(handler, method, body, query) { const res = fakeRes(); await handler({ method, body, query, headers: {}, [LOCAL_AUTH]: true }, res); return res; }
function fakeRunner(answers = {}) {
  const calls = [];
  const run = async req => {
    calls.push(req);
    const answer = answers[req.step];
    return { text: JSON.stringify(typeof answer === 'function' ? answer(req) : answer ?? (req.step === 'critic' ? approveCritique() : validPlan())), usage: { input_tokens: 1, output_tokens: 1 } };
  };
  return { run, calls };
}
function setup(claude = fakeRunner()) {
  const api = createContentFactoryRoutes({ workspace: store, runners: () => ({ runClaude: claude.run }), log: () => {} });
  return { ...api, ...api.routes, claude };
}

test('draft: outputLang is tr, en or null (follow the panel); anything else is refused', () => {
  assert.equal(defaultDraftFields().outputLang, null);
  assert.deepEqual(sanitizeDraftPatch({ outputLang: 'en' }), { ok: true, patch: { outputLang: 'en' } });
  assert.deepEqual(sanitizeDraftPatch({ outputLang: null }), { ok: true, patch: { outputLang: null } });
  assert.equal(sanitizeDraftPatch({ outputLang: 'de' }).ok, false);
  assert.equal(effectiveOutputLang({ outputLang: null }, 'tr'), 'tr');
  assert.equal(effectiveOutputLang({ outputLang: 'en' }, 'tr'), 'en');
  assert.equal(rpc('create_content_factory_project', { p_draft: { topic: TOPIC, outputLang: 'xx' } }).error?.code, 'CF_INVALID');
  const project = newProject({ outputLang: 'en' });
  assert.equal(project.outputLang, 'en');
  const updated = ok('update_content_factory_project', { p_id: project.id, p_patch: { outputLang: 'tr' }, p_revision: project.revision });
  assert.equal(updated.outputLang, 'tr');
});

test('outputLanguage: request value, then the episode, then the panel language; invalid values fall back', () => {
  assert.equal(outputLanguage({ outputLang: 'en' }, 'tr'), 'en');
  assert.equal(outputLanguage({ outputLang: null }, 'en'), 'en');
  assert.equal(outputLanguage({}, 'tr'), 'tr');
  assert.equal(outputLanguage({ outputLang: 'de' }, 'tr'), 'tr');
  assert.equal(outputLanguage(null, 'tr', 'en'), 'en');
  assert.equal(outputLanguage({ outputLang: 'en' }, 'tr', 'fr'), 'en');
});

test('plan run: the episode output language writes the plan, the UI language keeps the messages', async () => {
  const api = setup();
  const project = newProject({ outputLang: 'en', planner: { strategy: 'single', critic: true } });
  assert.equal((await call(api['content-factory-plan'], 'POST', { projectId: project.id, lang: 'tr' })).statusCode, 202);
  const busy = await call(api['content-factory-plan'], 'POST', { projectId: project.id, lang: 'tr' });
  assert.equal(busy.body.code, 'running');
  assert.equal(busy.body.error, 'Bu bölüm için plan zaten yazılıyor.', 'route messages stay in the panel language');
  await api.settled(project.id);
  const [draft, critic] = api.claude.calls;
  assert.match(draft.system, /Output language: English\./);
  assert.doesNotMatch(draft.system, /Output language: Turkish/);
  assert.match(critic.system, /in English\./);
  assert.deepEqual(draft.schema.properties.language.enum, ['en']);
  const saved = ok('get_content_factory_project', { p_id: project.id }).planState;
  assert.equal(saved.lang, 'en');
  assert.equal(saved.plan.language, 'en');
  assert.equal(saved.validation.ok, true, 'an English plan passes validation');
  assert.equal(saved.reviewValidation.ok, true);
});

test('plan run: an episode without an output language follows the panel language (older drafts)', async () => {
  const api = setup();
  const project = newProject({ planner: { strategy: 'single', critic: false } });
  assert.equal(project.outputLang, null);
  await call(api['content-factory-plan'], 'POST', { projectId: project.id, lang: 'en' });
  await api.settled(project.id);
  assert.match(api.claude.calls[0].system, /Output language: English\./);
  const tr = setup();
  const other = newProject({ planner: { strategy: 'single', critic: false } });
  await call(tr['content-factory-plan'], 'POST', { projectId: other.id, lang: 'tr' });
  await tr.settled(other.id);
  assert.match(tr.claude.calls[0].system, /Output language: Turkish\./);
});

test('critique and revise after a language change: the Turkish plan is accepted, the new text is English', async () => {
  const api = setup();
  const project = newProject({ planner: { strategy: 'single', critic: false } });
  await call(api['content-factory-plan'], 'POST', { projectId: project.id, lang: 'tr' });
  await api.settled(project.id);
  const stored = ok('get_content_factory_project', { p_id: project.id });
  assert.equal(stored.planState.plan.language, 'tr');
  ok('update_content_factory_project', { p_id: project.id, p_patch: { outputLang: 'en' }, p_revision: stored.revision });

  const critic = setup();
  await call(critic['content-factory-plan'], 'POST', { projectId: project.id, mode: 'critique', lang: 'tr' });
  await critic.settled(project.id);
  const polled = await call(critic['content-factory-plan'], 'GET', undefined, { projectId: project.id });
  assert.equal(polled.body.run.status, 'done', 'the Turkish plan is not rejected as invalid');
  assert.match(critic.claude.calls[0].system, /Write summary, problem and suggestion in English\./);

  const revise = setup();
  await call(revise['content-factory-plan'], 'POST', { projectId: project.id, mode: 'revise', instruction: 'Daha hızlı', lang: 'tr' });
  await revise.settled(project.id);
  assert.match(revise.claude.calls[0].system, /Output language: English\./);
  assert.match(revise.claude.calls[0].system, /rewrite them in English and set "language" to "en"/);
  const saved = ok('get_content_factory_project', { p_id: project.id }).planState;
  assert.equal(saved.plan.language, 'en');
  assert.equal(saved.lang, 'en');
});

test('topic Enhance: the draft output language writes the answer; errors keep the panel language', async () => {
  const api = setup(fakeRunner({ enhance: topicAnswer() }));
  assert.equal((await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, formatId: 'bogaz-duellosu', lang: 'tr', outputLang: 'en' })).statusCode, 200);
  assert.match(api.claude.calls[0].system, /Write every field in English\./);
  // Invalid request value: the saved episode's choice wins, then the panel language.
  const project = newProject({ outputLang: 'en' });
  await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, projectId: project.id, lang: 'tr', outputLang: 'de' });
  assert.match(api.claude.calls[1].system, /Write every field in English\./);
  await call(api['content-factory-enhance'], 'POST', { topic: TOPIC, lang: 'tr', outputLang: 'de' });
  assert.match(api.claude.calls[2].system, /Write every field in Turkish\./);
  const empty = await call(api['content-factory-enhance'], 'POST', { topic: '  ', lang: 'tr', outputLang: 'en' });
  assert.equal(empty.statusCode, 400);
  assert.equal(empty.body.error, empty.body.messages.tr, 'the error is shown in the panel language');
});

test('prompt builders: English output ignores the Turkish samples and casing rules of the format card', () => {
  const format = resolveFormat('bogaz-duellosu');
  const rules = effectiveRules(format);
  const plan = buildPlanPrompt({ format, rules, topic: 'x', lang: 'en' });
  assert.match(plan.system, /Output language: English\. .*ignore checklist items about Turkish casing/);
  assert.match(buildPlanPrompt({ format, rules, topic: 'x', lang: 'tr' }).system, /Use correct Turkish letters/);
  // Turkish names stay Turkish in English plans: "Çaycı İnce", never "Çaycı Ince".
  assert.match(plan.system, /Proper names, place names and Turkish words .*correct Turkish letters, including the dotted capital İ and ı, Ş, Ğ, Ç, Ö, Ü/);
  assert.match(plan.system, /"İnce", "Kadıköy", never "Ince"/);
  for (const build of [() => buildRepairPrompt({ format, rules, lang: 'en', plan: {}, errors: [] }), () => buildInstructionRevisePrompt({ format, rules, lang: 'en', plan: {}, instruction: 'x' })]) assert.match(build().system, /dotted capital İ/);
  assert.doesNotMatch(buildPlanPrompt({ format, rules, topic: 'x', lang: 'tr' }).system, /never "Ince"/);
  assert.match(buildRepairPrompt({ format, rules, lang: 'en', plan: {}, errors: [] }).system, /in English\./);
  assert.match(buildCriticPrompt({ format, rules, lang: 'en', plan: {} }).system, /Do not flag English on-screen text for Turkish casing/);
  assert.doesNotMatch(buildCriticPrompt({ format, rules, lang: 'tr', plan: {} }).system, /Do not flag English/);
  assert.match(buildInstructionRevisePrompt({ format, rules, lang: 'en', plan: {}, instruction: 'x' }).system, /rewrite them in English/);
  assert.match(buildTopicEnhancePrompt({ format, topic: 'x', lang: 'en' }).system, /write your answer in English/);
});

test('validation: an English plan with English captions passes; nothing Turkish-only flags it', () => {
  const format = resolveFormat('bogaz-duellosu');
  const plan = { ...validPlan(), language: 'en', hookText: 'EUROPE OR ASIA?' };
  plan.scenes = plan.scenes.map(scene => ({ ...scene, onScreenText: scene.onScreenText ? 'WHO WON?' : null, narration: scene.narration ? 'The wind turns.' : null }));
  const result = validatePlan(plan, format, { lang: 'en' });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(validatePlan(plan, format, { lang: 'tr' }).ok, false, 'a plan in the other language does not pass as Turkish');
});
