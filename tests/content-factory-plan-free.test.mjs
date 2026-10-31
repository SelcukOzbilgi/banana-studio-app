import test from 'node:test';
import assert from 'node:assert/strict';
import { FREE_DURATIONS, freeFormatId, planFormatId, resolveFormat } from '../desktop/server/contentFactory/plan/formats/index.mjs';
import { buildPlanSchema, normalizePlan, validatePlan, validateSchema } from '../desktop/server/contentFactory/plan/schema.mjs';
import { generatePlan } from '../desktop/server/contentFactory/plan/engine.mjs';
import { approveCritique, freePlan } from './fixtures/content-factory-plan.mjs';

// Fork: free ("stilsiz") mode plans against a generic card per chosen length.
// Fake runners only: no CLI, no network, no paid call.

const json = value => ({ text: JSON.stringify(value), usage: { input_tokens: 1, output_tokens: 1 } });
function fake(answers) {
  const calls = [];
  return { calls, runClaude: async req => { calls.push(req); const a = answers[req.step]; return typeof a === 'function' ? a(req) : json(a ?? (req.step === 'critic' ? approveCritique() : freePlan())); } };
}

test('free cards exist for every offered length and project ids map to them', () => {
  assert.deepEqual(FREE_DURATIONS, [15, 30, 45, 60]);
  for (const seconds of FREE_DURATIONS) {
    const format = resolveFormat(`free-${seconds}`);
    assert.equal(format.rules.totalSeconds, seconds);
    assert.equal(format.rules.aspectRatio, '9:16');
    assert.equal(format.free, true);
  }
  assert.equal(resolveFormat('free-20'), null);
  assert.equal(freeFormatId(99), 'free-30');
  assert.equal(planFormatId({ formatId: null, durationSec: 45 }), 'free-45');
  assert.equal(planFormatId({ formatId: 'bogaz-duellosu', durationSec: 45 }), 'bogaz-duellosu', 'a format card keeps its own fixed length');
});

test('free validation keeps only total length, caption fit and structure', () => {
  const format = resolveFormat('free-15');
  // 3 scenes, no video, no landmarks: fine in free mode.
  const plan = freePlan({ seconds: 15, count: 3 });
  assert.deepEqual(validateSchema(plan, buildPlanSchema(format, { lang: 'tr' })), []);
  const ok = validatePlan(plan, format, { lang: 'tr' });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.deepEqual(ok.stats, { totalSec: 15, sceneCount: 3, videoScenes: 0 });
  // Many short scenes and several video scenes are the planner's call too.
  assert.equal(validatePlan(freePlan({ seconds: 15, count: 15, videos: 8 }), format, { lang: 'tr' }).ok, true);

  const long = freePlan({ seconds: 15, count: 3 });
  long.scenes[2].durationSec += 3;
  assert.deepEqual(validatePlan(long, format, { lang: 'tr' }).errors.map(e => e.code), ['duration_sum']);
  const wordy = freePlan({ seconds: 15, count: 3 });
  wordy.scenes[1].onScreenText = 'Bu yazı güvenli alana sığmayacak kadar uzun bir başlık';
  assert.deepEqual(validatePlan(wordy, format, { lang: 'tr' }).errors.map(e => e.code), ['too_long']);
  const broken = freePlan({ seconds: 15, count: 3 });
  delete broken.scenes[0].imagePrompt;
  assert.equal(validatePlan(broken, format, { lang: 'tr' }).errors[0].code, 'required');
});

test('normalize forces the chosen length and clamps beat indexes in free mode', () => {
  const format = resolveFormat('free-45');
  const plan = freePlan({ seconds: 45, count: 9 });
  plan.durationSec = 30; plan.formatId = 'bogaz-duellosu'; plan.scenes[8].beatIndex = 12;
  const { plan: fixed } = normalizePlan(plan, format, { lang: 'tr' });
  assert.equal(fixed.durationSec, 45);
  assert.equal(fixed.formatId, 'free-45');
  assert.equal(fixed.scenes[8].beatIndex, 4);
});

test('format: null plans with the chosen duration; critic and revise use the generic rules', async () => {
  const revised = freePlan({ seconds: 60, count: 12, videos: 2 });
  const runner = fake({
    plan: freePlan({ seconds: 60, count: 10 }),
    critic: { verdict: 'revise', score: 6, summary: 'Hook geç.', findings: [{ sceneId: 's01', severity: 'major', rule: 'hook', problem: 'Hook 1.5 sn içinde değil.', suggestion: 'Çarpışmayla aç.' }] },
    revise: revised,
  });
  const result = await generatePlan({ format: null, durationSec: 60, topic: 'Çay vs Kahve (maskot düellosu)', lang: 'tr' }, runner);
  assert.equal(result.formatId, 'free-60');
  assert.equal(result.validation.ok, true, JSON.stringify(result.validation.errors));
  assert.equal(result.plan.durationSec, 60);
  assert.equal(result.plan.scenes.length, 12);
  assert.equal(result.critique.revised, true);
  assert.deepEqual(runner.calls.map(c => c.step), ['plan', 'critic', 'revise']);

  const [plan, critic, revise] = runner.calls;
  assert.match(plan.user, /no format card/i);
  assert.match(plan.user, /exactly 60 s/);
  assert.doesNotMatch(plan.user, /Follow the format beats closely/);
  assert.deepEqual(plan.schema.properties.durationSec.enum, [60]);
  assert.deepEqual(plan.schema.properties.aspectRatio.enum, ['9:16']);
  for (const rule of [/first 1\.5 s/, /Readable text/, /Character consistency/, /cliffhanger/, /known IP/]) assert.match(critic.user, rule);
  assert.match(revise.user, /sum to exactly 60 s/);
});

test('free mode in English stays English; an invalid draft is repaired once', async () => {
  const bad = freePlan({ seconds: 30, count: 5, lang: 'en' });
  bad.scenes[0].durationSec = 20; // 30 → 46 s: beyond the rescale limit
  const runner = fake({ plan: bad, repair: freePlan({ seconds: 30, count: 5, lang: 'en' }) });
  const result = await generatePlan({ format: null, durationSec: 30, topic: 'Tea vs coffee', lang: 'en', critic: false }, runner);
  assert.deepEqual(runner.calls.map(c => c.step), ['plan', 'repair']);
  assert.match(runner.calls[1].user, /durations sum to/);
  assert.equal(result.validation.ok, true);
  assert.equal(result.plan.language, 'en');
});
