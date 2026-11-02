import test from 'node:test';
import assert from 'node:assert/strict';
import format from '../desktop/server/contentFactory/plan/formats/bogaz-duellosu.mjs';
import { resolveFormat } from '../desktop/server/contentFactory/plan/formats/index.mjs';
import { buildCritiqueSchema, buildPlanSchema, estimateCost, normalizePlan, validatePlan, validateSchema } from '../desktop/server/contentFactory/plan/schema.mjs';
import { buildCriticPrompt, buildInstructionRevisePrompt, buildPlanPrompt, buildRepairPrompt, buildRevisePrompt } from '../desktop/server/contentFactory/plan/prompts.mjs';
import { INSTRUCTION_MAX_CHARS, PlanError, STEP_EFFORT, critiquePlan, generatePlan, normalizeUsage, parseModelJson, planCallSizes, reviseWithInstruction } from '../desktop/server/contentFactory/plan/engine.mjs';
import { requireUser } from '../desktop/server/auth.mjs';
import { LOCAL_AUTH, setWorkspace } from '../desktop/server/context.mjs';
import { createClaudeRunner, createGeminiRunner } from '../desktop/server/contentFactory/plan/providers.mjs';
import { composeCharacterSheetPrompt, composeSceneImagePrompt, composeSceneVideoPrompt } from '../desktop/server/contentFactory/plan/compose.mjs';

// ---------------------------------------------------------------------------
// Fixture: a valid 30 s plan shaped like the 06 §4 example. Fake data only.

const DURATIONS = [2, 2.5, 2.5, 2, 2.5, 1.5, 2.5, 2.5, 3, 2.5, 3, 3.5];
const VIDEO = new Set([0, 4, 8]);
const MOTIONS = ['ken-burns-in', 'zoom-punch', 'ken-burns-in', 'impact-flash', 'shake', 'parallax', 'zoom-punch', 'ken-burns-out', 'ken-burns-in'];

const character = (id, name, role, color, power) => ({
  id, name, role, signatureColor: color, power,
  lockedLook: `Original anime fighter ${name}, distinctive outfit and weapon.`,
  identityAnchors: [`${name} hair`, `${name} eyes`, `${name} coat`],
});

function validPlan() {
  let motion = 0;
  return {
    schemaVersion: 1, formatId: 'bogaz-duellosu', language: 'tr',
    series: { title: 'Boğaz Düellosu' },
    episode: { number: 1, title: 'Poyraz vs Lodos', logline: 'İki rüzgâr köprüde karşılaşır.' },
    hookText: 'AVRUPA mı ASYA mı?', durationSec: 30, aspectRatio: '9:16',
    setting: {
      place: 'İstanbul Boğazı', timeOfDay: 'gün batımı',
      sides: [
        { characterId: 'char_poyraz', label: 'Avrupa yakası', zone: 'european_shore', landmarks: ['Ortaköy Camii'] },
        { characterId: 'char_lodos', label: 'Asya yakası', zone: 'asian_shore', landmarks: ['Kız Kulesi'] },
      ],
    },
    characters: [
      character('char_poyraz', 'POYRAZ', 'fighter_a', '#2FE6D8', 'RÜZGÂR'),
      character('char_lodos', 'LODOS', 'fighter_b', '#FF7A1A', 'ATEŞ'),
      character('char_golge', '???', 'mystery', '#B48CFF', '?'),
    ],
    scenes: DURATIONS.map((durationSec, i) => {
      const video = VIDEO.has(i);
      return {
        id: `s${String(i + 1).padStart(2, '0')}`, beatIndex: i, beat: `vuruş ${i + 1}`, durationSec,
        kind: video ? 'video' : 'still',
        shot: { size: 'wide', angle: 'low', camera: video ? 'push-in' : 'static' },
        characterIds: i === 11 ? ['char_golge'] : ['char_poyraz', 'char_lodos'],
        location: { zone: 'bridge', landmarksInFrame: ['15 Temmuz Şehitler Köprüsü'] },
        imagePrompt: `Scene ${i + 1}: POYRAZ and LODOS on the bridge.`,
        videoPrompt: video ? 'Camera pushes in as they clash; outfits stay stable.' : null,
        motionIfStill: video ? null : MOTIONS[motion++],
        speedRamp: null,
        onScreenText: i === 0 ? 'AVRUPA mı ASYA mı?' : null,
        narration: i === 0 ? 'Boğaz’da bu akşam tek kişi kalacak!' : null,
        sfx: ['bass_hit_808'],
        musicCue: i === 4 ? 'drop #1' : null,
      };
    }),
    audio: { bpm: 140, musicStyle: 'telifsiz taiko trap', drops: [9, 18], voiceStyle: 'bağıran sunucu', mixNotes: 'drop öncesi 0.3 sn sessizlik' },
    nextEpisodeSuggestions: [{ title: 'Rövanş', description: 'Kız Kulesi’nde gece yarısı.' }],
  };
}

const errorCodes = result => result.errors.map(e => e.code);

// ---------------------------------------------------------------------------
// Schema

test('plan schema stays inside the structured-output subset Claude CLI accepts', () => {
  const forbidden = ['$schema', 'maxItems', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'pattern', 'oneOf', 'format', '$ref', 'if', 'then', 'not'];
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach((child, i) => walk(child, `${path}[${i}]`));
    for (const key of forbidden) assert.ok(!(key in node) || path.endsWith('.properties'), `${path} uses unsupported "${key}"`);
    if ('type' in node && !path.endsWith('.properties')) assert.equal(typeof node.type, 'string', `${path}: type arrays are not used; nullable fields use anyOf`);
    if ('minItems' in node) assert.ok([0, 1].includes(node.minItems), `${path}: minItems must be 0 or 1`);
    if (node.type === 'object') {
      assert.equal(node.additionalProperties, false, `${path}: additionalProperties must be false`);
      assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort(), `${path}: every property must be required`);
    }
    for (const [key, child] of Object.entries(node)) walk(child, `${path}.${key}`);
  };
  walk(buildPlanSchema(format, { lang: 'tr' }), 'plan');
  walk(buildCritiqueSchema(), 'critique');
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(buildPlanSchema(format))));
});

test('plan schema covers the required fields and reads enums from the format card', () => {
  const schema = buildPlanSchema(format, { lang: 'en' });
  for (const key of ['series', 'episode', 'formatId', 'durationSec', 'aspectRatio', 'characters', 'scenes', 'audio']) assert.ok(schema.required.includes(key), key);
  const scene = schema.properties.scenes.items.properties;
  for (const key of ['id', 'beat', 'durationSec', 'kind', 'shot', 'imagePrompt', 'videoPrompt', 'onScreenText', 'narration', 'sfx', 'musicCue', 'characterIds']) assert.ok(key in scene, key);
  assert.deepEqual(scene.kind.enum, ['still', 'video']);
  assert.deepEqual(scene.sfx.items.enum, format.card.sfxPalette);
  assert.deepEqual(scene.location.properties.zone.enum, format.zones);
  assert.deepEqual(schema.properties.language.enum, ['en']);
  assert.deepEqual(schema.properties.formatId.enum, ['bogaz-duellosu']);
  assert.ok('lockedLook' in schema.properties.characters.items.properties);
  assert.equal(resolveFormat('bogaz-duellosu'), format);
  assert.equal(resolveFormat('yok'), null);
});

test('a valid plan passes with no errors and correct stats', () => {
  const result = validatePlan(validPlan(), format, { lang: 'tr' });
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  assert.deepEqual(result.stats, { totalSec: 30, sceneCount: 12, videoScenes: 3 });
});

test('schema errors carry paths and both languages', () => {
  const plan = validPlan();
  plan.extra = true;
  delete plan.hookText;
  plan.scenes[2].kind = 'animated';
  plan.scenes[3].sfx = ['popular_song'];
  const result = validatePlan(plan, format);
  assert.equal(result.ok, false);
  const paths = result.errors.map(e => `${e.code}:${e.path}`);
  assert.ok(paths.includes('unknown_field:extra'));
  assert.ok(paths.includes('required:hookText'));
  assert.ok(paths.includes('enum:scenes[2].kind'));
  assert.ok(paths.includes('enum:scenes[3].sfx[0]'));
  assert.match(result.errors[0].tr, /izin verilmeyen alan|eksik|şunlardan/);
  assert.ok(result.errors.every(e => e.en && e.tr));
  assert.equal(validatePlan(null, format).ok, false);
  assert.equal(validatePlan([], format).ok, false);
});

test('durations must sum to the target within the tolerance', () => {
  const plan = validPlan();
  plan.scenes[0].durationSec = 2.4; // 30.4: inside ±0.5
  assert.equal(validatePlan(plan, format).ok, true);
  plan.scenes[0].durationSec = 3; // 31.0
  const result = validatePlan(plan, format);
  assert.deepEqual(errorCodes(result), ['duration_sum']);
  assert.match(result.errors[0].tr, /toplamı 31 sn; hedef 30 ± 0.5/);
  plan.scenes[0].durationSec = 0.5;
  assert.ok(errorCodes(validatePlan(plan, format)).includes('scene_duration'));
});

test('small duration drift is rescaled in code; large drift is left for repair', () => {
  const plan = validPlan();
  plan.scenes.forEach(s => { s.durationSec *= 1.1; }); // 33 s
  const { plan: fixed, fixes } = normalizePlan(plan, format);
  assert.equal(Math.round(fixed.scenes.reduce((t, s) => t + s.durationSec, 0) * 10) / 10, 30);
  assert.ok(fixed.scenes.every(s => Math.round(s.durationSec * 10) === s.durationSec * 10));
  assert.ok(fixes.some(f => /rescaled from 33 s/.test(f.en)));
  assert.equal(validatePlan(fixed, format).ok, true);
  assert.equal(plan.scenes[0].durationSec, 2.2, 'input is not mutated');

  const far = validPlan();
  far.scenes.forEach(s => { s.durationSec *= 1.5; }); // 45 s
  const left = normalizePlan(far, format);
  assert.equal(left.fixes.length, 0);
  assert.ok(errorCodes(validatePlan(left.plan, format)).includes('duration_sum'));
});

test('still/video consistency, character ids, video count and narration fit', () => {
  let plan = validPlan();
  plan.scenes[0].videoPrompt = null;
  plan.scenes[1].motionIfStill = null;
  plan.scenes[2].characterIds = ['char_unknown'];
  plan.scenes[3].narration = 'bir iki üç dört beş altı yedi sekiz dokuz on';
  const codes = errorCodes(validatePlan(plan, format));
  assert.ok(codes.includes('video_prompt'));
  assert.ok(codes.includes('still_motion'));
  assert.ok(codes.includes('unknown_character'));
  assert.ok(codes.includes('narration_fit'));

  const normalized = normalizePlan(plan, format).plan;
  assert.ok(format.motionIfStill.includes(normalized.scenes[1].motionIfStill));
  assert.notEqual(normalized.scenes[1].motionIfStill, normalized.scenes[0].motionIfStill);

  plan = validPlan();
  plan.scenes.forEach(s => { if (s.kind === 'still') { s.kind = 'video'; s.videoPrompt = 'Move.'; s.motionIfStill = null; } });
  assert.ok(errorCodes(validatePlan(plan, format)).includes('video_count'));
  assert.ok(errorCodes(validatePlan(validPlan(), format, { videoScenes: { max: 2 } })).includes('video_count'));
  assert.equal(validatePlan(validPlan(), format, { videoScenes: { min: 0, max: 3 } }).ok, true);
});

test('cost estimate placeholder counts work without prices', () => {
  const cost = estimateCost(validPlan(), format);
  assert.deepEqual(cost, { stillImages: 12, characterSheets: 3, videoClips: 3, videoSecondsPlanned: 7.5, videoSecondsBilled: 15, currency: 'USD', estimatedUsd: null, note: cost.note });
  assert.equal(validatePlan({ ...validPlan(), costEstimate: cost }, format).ok, true);
  assert.equal(validatePlan({ ...validPlan(), costEstimate: { ...cost, videoClips: 'üç' } }, format).ok, false);
});

test('composed prompts add style and locked anchors in code', () => {
  const plan = validPlan();
  const image = composeSceneImagePrompt(plan, plan.scenes[1], format);
  assert.ok(image.startsWith(format.stylePrompt));
  assert.match(image, /POYRAZ \(POYRAZ hair; POYRAZ eyes; POYRAZ coat\)/);
  assert.match(composeSceneVideoPrompt(plan, plan.scenes[0]), /first frame.*LODOS's LODOS hair/s);
  assert.equal(composeSceneVideoPrompt(plan, plan.scenes[1]), null);
  assert.ok(composeCharacterSheetPrompt(plan.characters[0], format).includes(plan.characters[0].lockedLook));
});

// ---------------------------------------------------------------------------
// Prompts

test('prompts are rendered from format data, with TR/EN output language', () => {
  const rules = format.rules;
  const tr = buildPlanPrompt({ format, rules, topic: 'İki rüzgâr', lang: 'tr' });
  assert.match(tr.system, /Output language: Turkish/);
  assert.match(tr.user, /Kız Kulesi/);
  assert.match(tr.user, /<topic>\nİki rüzgâr\n<\/topic>/);
  assert.match(tr.user, /aim for 3/);
  const en = buildPlanPrompt({ format, rules, topic: 'Two winds', lang: 'en' });
  assert.match(en.system, /Output language: English/);

  const other = { ...format, title: 'Galata Showdown', setting: { ...format.setting, sides: [{ role: 'fighter_a', label: 'Karaköy', zone: 'european_shore', landmarks: ['Galata Kulesi'] }] } };
  const changed = buildPlanPrompt({ format: other, rules, topic: 'x', lang: 'tr' });
  assert.match(changed.system, /Galata Showdown/);
  assert.match(changed.user, /Galata Kulesi/);

  const critic = buildCriticPrompt({ format, rules, lang: 'tr', plan: validPlan() });
  assert.doesNotMatch(critic.user, /<topic>/, 'critic does not see the brief');
  assert.match(critic.user, /Checklist/);
  const repair = buildRepairPrompt({ format, rules, lang: 'tr', plan: validPlan(), errors: [{ en: 'scenes: durations sum to 45 s' }] });
  assert.match(repair.user, /durations sum to 45 s/);
  const revise = buildRevisePrompt({ format, rules, lang: 'en', plan: validPlan(), critique: { findings: [{ sceneId: 's02', severity: 'major', rule: 'r', problem: 'p', suggestion: 'fix s02' }] } });
  assert.match(revise.user, /fix s02/);
});

// ---------------------------------------------------------------------------
// Engine with fake providers

const approve = { verdict: 'approve', score: 8, summary: 'İyi.', findings: [] };
const revise = { verdict: 'revise', score: 5, summary: 'Hook zayıf.', findings: [{ sceneId: 's01', severity: 'major', rule: 'hook', problem: 'Hook belirsiz.', suggestion: 'Daha net yaz.' }] };

/** Fake runner: returns queued outputs in order and records each request. */
function fake(outputs) {
  const calls = [];
  const run = async request => {
    calls.push(request);
    if (!outputs.length) throw new Error('fake runner: no output queued');
    const next = outputs.shift();
    if (next instanceof Error) throw next;
    return typeof next === 'string' ? { text: next, usage: { input_tokens: 10, output_tokens: 5 } } : { text: JSON.stringify(next), usage: { input_tokens: 10, output_tokens: 5 } };
  };
  run.calls = calls;
  return run;
}
const clock = () => { let t = Date.UTC(2026, 9, 31, 12); return { now: () => (t += 1000) }; };
const base = { format: 'bogaz-duellosu', topic: 'Poyraz ile Lodos köprüde karşılaşır.' };

test('default provider is Claude with the critic on; Gemini stays unused', async () => {
  const runClaude = fake([validPlan(), approve]), runGemini = fake([]);
  const result = await generatePlan(base, { runClaude, runGemini, clock: clock() });
  assert.equal(result.provider, 'claude');
  assert.equal(result.criticProvider, 'claude');
  assert.deepEqual(runClaude.calls.map(c => c.step), ['plan', 'critic']);
  assert.equal(runGemini.calls.length, 0);
  assert.equal(runClaude.calls[0].effort, STEP_EFFORT.plan);
  assert.equal(runClaude.calls[0].schema.title, 'ContentFactoryEpisodePlan');
  assert.equal(runClaude.calls[1].schema.title, 'ContentFactoryPlanCritique');
  assert.equal(result.validation.ok, true);
  assert.equal(result.critique.verdict, 'approve');
  assert.equal(result.critique.revised, false);
  assert.equal(result.plan.costEstimate.videoClips, 3);
  assert.deepEqual({ calls: result.usage.calls, inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens }, { calls: 2, inputTokens: 20, outputTokens: 10 });
  assert.match(result.createdAt, /^2026-10-31T12:00:\d\d\.000Z$/, 'timestamps come from the injected clock');
});

test('provider selection: Gemini for the plan, separate critic provider, bad names rejected', async () => {
  const runClaude = fake([approve]), runGemini = fake([validPlan()]);
  const result = await generatePlan({ ...base, provider: 'gemini', critic: { provider: 'claude' } }, { runClaude, runGemini, clock: clock() });
  assert.equal(result.provider, 'gemini');
  assert.deepEqual(result.steps.map(s => `${s.step}:${s.provider}`), ['plan:gemini', 'critic:claude']);

  await assert.rejects(generatePlan({ ...base, provider: 'openai' }, { runClaude }), err => err instanceof PlanError && err.code === 'unknown_provider' && /Bilinmeyen sağlayıcı: "openai"/.test(err.message));
  await assert.rejects(generatePlan({ ...base, provider: 'gemini' }, { runClaude }), err => err.code === 'provider_unavailable' && /Gemini 3.8 Flash bağlantısı hazır değil/.test(err.message));
  await assert.rejects(generatePlan({ ...base, format: 'yok' }, { runClaude }), err => err.code === 'unknown_format');
  await assert.rejects(generatePlan({ ...base, topic: '  ' }, { runClaude }), err => err.code === 'empty_topic' && /Konu boş olamaz/.test(err.message));
  await assert.rejects(generatePlan({ ...base, lang: 'de' }, { runClaude }), err => err.code === 'unknown_language');
  await assert.rejects(generatePlan({ ...base, topic: '', lang: 'en' }, { runClaude }), err => err.message === 'Topic must not be empty. Describe the episode in a sentence or two.');
});

test('critic off: one call, no critique', async () => {
  const runClaude = fake([validPlan()]);
  const result = await generatePlan({ ...base, critic: false }, { runClaude, clock: clock() });
  assert.equal(runClaude.calls.length, 1);
  assert.equal(result.critique, null);
  assert.equal(result.criticProvider, null);
  assert.equal(result.validation.ok, true);
});

test('invalid draft is repaired once with the validation errors, then reviewed', async () => {
  const broken = validPlan();
  broken.scenes.forEach(s => { s.durationSec *= 1.5; });
  broken.scenes[2].characterIds = ['char_nobody'];
  const runClaude = fake([broken, validPlan(), approve]);
  const result = await generatePlan(base, { runClaude, clock: clock() });
  assert.deepEqual(runClaude.calls.map(c => c.step), ['plan', 'repair', 'critic']);
  assert.match(runClaude.calls[1].user, /durations sum to 45 s/);
  assert.match(runClaude.calls[1].user, /"char_nobody" is not in characters\[\]/);
  assert.equal(result.validation.ok, true);
});

test('still invalid after repair: plan returned with errors, critic skipped, no loop', async () => {
  const broken = validPlan();
  broken.scenes.forEach(s => { s.durationSec *= 1.5; });
  const runClaude = fake([broken, broken]);
  const result = await generatePlan(base, { runClaude, clock: clock() });
  assert.equal(runClaude.calls.length, 2);
  assert.equal(result.validation.ok, false);
  assert.ok(errorCodes(result.validation).includes('duration_sum'));
  assert.equal(result.critique, null);
  assert.ok(result.steps.some(s => s.step === 'critic' && s.status === 'skipped' && s.reason === 'invalid_plan'));
  assert.ok(result.warnings.some(w => w.code === 'critic_skipped_invalid'));
  assert.equal(result.plan.costEstimate.videoClips, 3, 'a well-shaped plan still gets counts for the review screen');
});

test('non-JSON output is repaired; two non-JSON outputs fail with a clear message', async () => {
  const runClaude = fake(['Üzgünüm, işte plan:', '```json\n' + JSON.stringify(validPlan()) + '\n```', approve]);
  const result = await generatePlan(base, { runClaude, clock: clock() });
  assert.match(runClaude.calls[1].user, /not valid JSON/);
  assert.match(runClaude.calls[1].user, /Üzgünüm/);
  assert.equal(result.validation.ok, true);

  await assert.rejects(generatePlan(base, { runClaude: fake(['nope', 'still nope']), clock: clock() }),
    err => err.code === 'bad_json' && /geçerli JSON döndürmedi/.test(err.message));
});

test('critic "revise" triggers exactly one revise round', async () => {
  const better = validPlan();
  better.hookText = 'KÖPRÜ İKİYE BÖLÜNDÜ!';
  const runClaude = fake([validPlan(), revise, better]);
  const result = await generatePlan(base, { runClaude, clock: clock() });
  assert.deepEqual(runClaude.calls.map(c => c.step), ['plan', 'critic', 'revise']);
  assert.match(runClaude.calls[2].user, /Daha net yaz/);
  assert.equal(result.plan.hookText, 'KÖPRÜ İKİYE BÖLÜNDÜ!');
  assert.equal(result.critique.revised, true);
});

test('an invalid revision is discarded and the reviewed plan is kept', async () => {
  const worse = validPlan();
  worse.scenes.forEach(s => { s.durationSec *= 2; });
  const runClaude = fake([validPlan(), revise, worse]);
  const result = await generatePlan(base, { runClaude, clock: clock() });
  assert.equal(runClaude.calls.length, 3, 'no second revise or repair');
  assert.equal(result.plan.hookText, 'AVRUPA mı ASYA mı?');
  assert.equal(result.validation.ok, true);
  assert.equal(result.critique.revised, false);
  assert.ok(result.critique.revisionErrors.length);
  assert.ok(result.warnings.some(w => w.code === 'revise_invalid'));
});

test('call budget caps provider calls and records skipped steps', async () => {
  const runClaude = fake([validPlan(), revise]);
  const result = await generatePlan({ ...base, maxProviderCalls: 2 }, { runClaude, clock: clock() });
  assert.equal(runClaude.calls.length, 2);
  assert.equal(result.critique.revisionSkipped, 'call_budget');
  assert.ok(result.steps.some(s => s.step === 'revise' && s.status === 'skipped'));
});

test('critic failure keeps the valid plan; plan failure is a clear TR error', async () => {
  const runClaude = fake([validPlan(), new Error('Claude abonelik kullanım limitine ulaşıldı.')]);
  const result = await generatePlan(base, { runClaude, clock: clock() });
  assert.equal(result.validation.ok, true);
  assert.equal(result.critique, null);
  assert.ok(result.warnings.some(w => w.code === 'critic_failed' && /eleştiri adımında hata verdi: Claude abonelik/.test(w.tr)));

  await assert.rejects(generatePlan(base, { runClaude: fake([new Error('timeout')]), clock: clock() }),
    err => err.code === 'provider_failed' && err.message === 'Claude (abonelik), plan adımında hata verdi: timeout' && err.messages.en === 'Claude (abonelik) failed during planning: timeout');
  await assert.rejects(generatePlan({ ...base, signal: AbortSignal.abort() }, { runClaude: fake([]) }), err => err.code === 'aborted');
});

test('critic output that breaks its schema is dropped with a warning', async () => {
  const runClaude = fake([validPlan(), { verdict: 'maybe' }]);
  const result = await generatePlan(base, { runClaude, clock: clock() });
  assert.equal(result.critique, null);
  assert.ok(result.warnings.some(w => w.code === 'critic_invalid'));
});

test('locked series characters are restored if the model changes them', async () => {
  const locked = [validPlan().characters[0]];
  const drifted = validPlan();
  drifted.characters[0] = { ...drifted.characters[0], lockedLook: 'A different person.', identityAnchors: ['x', 'y', 'z'] };
  const runClaude = fake([drifted]);
  const result = await generatePlan({ ...base, critic: false, characters: locked }, { runClaude, clock: clock() });
  assert.deepEqual(result.plan.characters[0], locked[0]);
  assert.ok(result.fixes.some(f => /locked look of char_poyraz/.test(f.en)));
  assert.match(runClaude.calls[0].user, /Locked cast/);
});

test('English runs ask for English output and report English validation text', async () => {
  const plan = { ...validPlan(), language: 'en' };
  const runClaude = fake([plan, approve]);
  const result = await generatePlan({ ...base, lang: 'en' }, { runClaude, clock: clock() });
  assert.match(runClaude.calls[0].system, /Output language: English/);
  assert.deepEqual(runClaude.calls[0].schema.properties.language.enum, ['en']);
  assert.equal(result.plan.language, 'en');
});

test('JSON and usage helpers', () => {
  assert.deepEqual(parseModelJson({ structured: { a: 1 } }).value, { a: 1 });
  assert.deepEqual(parseModelJson({ text: 'Sure: {"a":2} done' }).value, { a: 2 });
  assert.equal(parseModelJson({ text: '[1,2]' }).ok, false);
  assert.deepEqual(normalizeUsage({ input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 7 }), { inputTokens: 105, outputTokens: 7 });
  assert.deepEqual(normalizeUsage({ promptTokenCount: 9, candidatesTokenCount: 3, thoughtsTokenCount: 4 }), { inputTokens: 9, outputTokens: 7 });
  assert.deepEqual(normalizeUsage(null), { inputTokens: 0, outputTokens: 0 });
});

// ---------------------------------------------------------------------------
// Production runners with fake transports (no CLI spawn, no network)

test('Claude runner reuses claudeCli args: Opus 5.5, effort, schema, stdin prompt', async () => {
  let seen;
  const runClaude = createClaudeRunner({
    locator: { refresh: async () => ({ available: true, path: '/fake/claude' }) },
    run: async options => { seen = options; return { text: '{"ok":true}', usage: { input_tokens: 1, output_tokens: 2 }, durationMs: 3 }; },
  });
  const schema = buildPlanSchema(format);
  const output = await runClaude({ system: 'SYS', user: 'USER PROMPT', schema, effort: 'high' });
  assert.equal(output.text, '{"ok":true}');
  assert.equal(seen.cliPath, '/fake/claude');
  assert.equal(seen.args[seen.args.indexOf('--model') + 1], 'claude-opus-5-5');
  assert.equal(seen.args[seen.args.indexOf('--effort') + 1], 'high');
  assert.deepEqual(JSON.parse(seen.args[seen.args.indexOf('--json-schema') + 1]), schema);
  assert.ok(!seen.args.includes('USER PROMPT'), 'prompt goes through stdin, not argv');
  assert.match(seen.input, /USER PROMPT/);
  assert.ok(seen.timeoutMs >= 480_000);
  const missing = createClaudeRunner({ locator: { refresh: async () => ({ available: false, error: 'Claude CLI bulunamadı.' }) }, run: async () => assert.fail('must not run') });
  await assert.rejects(missing({ system: 's', user: 'u', schema, effort: 'high' }), /Claude CLI bulunamadı/);
});

test('Gemini runner calls the existing gemini-generate handler without touching the key', async () => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-secret-key';
  try {
    let seen;
    const handler = async (req, res) => { seen = req; return res.status(200).json({ text: '{"ok":1}', usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2 } }); };
    const runGemini = createGeminiRunner({ handler, request: { headers: { authorization: 'Bearer local', cookie: 'c=1' } } });
    const schema = buildCritiqueSchema();
    const output = await runGemini({ system: 'SYS', user: 'USER', schema, effort: 'medium' });
    assert.equal(output.text, '{"ok":1}');
    assert.equal(seen.body.model, 'gemini-3.8-flash');
    assert.equal(seen.body.config.systemInstruction, 'SYS');
    assert.equal(seen.body.config.responseMimeType, 'application/json');
    assert.deepEqual(seen.body.config.responseJsonSchema, schema);
    assert.equal(seen.body.config.thinkingConfig.thinkingLevel, 'MEDIUM');
    assert.deepEqual(Object.keys(seen.headers).sort(), ['authorization', 'content-type']);
    assert.ok(!JSON.stringify(seen).includes('test-secret-key'));

    const noKey = createGeminiRunner({ handler: async (req, res) => res.status(500).json({ error: 'GEMINI_API_KEY not configured on server' }), request: {} });
    await assert.rejects(noKey({ system: 's', user: 'u', schema, effort: 'high' }), /Keychain'de yok/);
    const limited = createGeminiRunner({ handler: async (req, res) => res.status(429).json({ error: 'quota' }), request: {} });
    await assert.rejects(limited({ system: 's', user: 'u', schema, effort: 'high' }), /kota/);
  } finally {
    if (previous === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = previous;
  }
});

test('Gemini runner: cancel closes the in-flight handler call and stops waiting; errors carry TR and EN', async () => {
  let closed = false;
  const handler = (req, res) => new Promise(() => { res.on('close', () => { closed = true; }); });
  const runGemini = createGeminiRunner({ handler, request: {} });
  const abort = new AbortController();
  const pending = runGemini({ system: 's', user: 'u', schema: buildCritiqueSchema(), effort: 'high', signal: abort.signal });
  await new Promise(resolve => setImmediate(resolve));
  abort.abort();
  await assert.rejects(pending, error => error.code === 'aborted');
  assert.equal(closed, true, 'the handler saw a client close and can abort its provider request');

  const noKey = createGeminiRunner({ handler: async (req, res) => res.status(500).json({ error: 'GEMINI_API_KEY not configured on server' }), request: {} });
  await assert.rejects(noKey({ system: 's', user: 'u', schema: buildCritiqueSchema(), effort: 'high' }), error => /Keychain'de yok/.test(error.messages.tr) && /not in the Keychain/.test(error.messages.en));
});

test('engine + runners end to end with fake transports, including validation', async () => {
  const runClaude = createClaudeRunner({
    locator: { refresh: async () => ({ available: true, path: '/fake/claude' }) },
    run: async ({ args }) => {
      const schema = JSON.parse(args[args.indexOf('--json-schema') + 1]);
      const body = schema.title === 'ContentFactoryPlanCritique' ? approve : validPlan();
      assert.deepEqual(validateSchema(body, schema), []);
      return { text: JSON.stringify(body), usage: null };
    },
  });
  const result = await generatePlan(base, { runClaude, clock: clock() });
  assert.equal(result.validation.ok, true);
  assert.equal(result.critique.verdict, 'approve');
});

// ---------------------------------------------------------------------------
// Critic-only entry

test('critiquePlan makes exactly one critic call and never revises', async () => {
  const runClaude = fake([revise]), runGemini = fake([]);
  const saved = { ...validPlan(), costEstimate: estimateCost(validPlan(), format) };
  const result = await critiquePlan({ format: 'bogaz-duellosu', plan: saved }, { runClaude, runGemini, clock: clock() });
  assert.deepEqual(runClaude.calls.map(c => `${c.step}:${c.effort}`), ['critic:medium']);
  assert.equal(runGemini.calls.length, 0);
  assert.equal(runClaude.calls[0].schema.title, 'ContentFactoryPlanCritique');
  assert.doesNotMatch(runClaude.calls[0].user, /costEstimate/, 'critic sees the model-written plan only');
  assert.doesNotMatch(runClaude.calls[0].user, /<topic>/);
  assert.equal(result.critique.verdict, 'revise');
  assert.equal(result.critique.revised, false);
  assert.deepEqual(result.steps.map(s => s.step), ['critic']);
  assert.deepEqual({ calls: result.usage.calls, inputTokens: result.usage.inputTokens }, { calls: 1, inputTokens: 10 });
});

test('critiquePlan: provider choice, invalid plans and malformed critiques', async () => {
  const runGemini = fake([approve]);
  const viaGemini = await critiquePlan({ format: 'bogaz-duellosu', plan: { ...validPlan(), language: 'en' }, provider: 'gemini', lang: 'en' }, { runGemini, clock: clock() });
  assert.equal(viaGemini.provider, 'gemini');
  assert.match(runGemini.calls[0].system, /in English/);

  const broken = validPlan(); broken.scenes[0].durationSec = 9;
  const never = fake([]);
  await assert.rejects(critiquePlan({ format: 'bogaz-duellosu', plan: broken }, { runClaude: never }),
    err => err.code === 'invalid_plan' && /Plan doğrulamadan geçmiyor/.test(err.message) && err.details.length > 0);
  assert.equal(never.calls.length, 0, 'no call is spent on an invalid plan');
  await assert.rejects(critiquePlan({ format: 'bogaz-duellosu', plan: validPlan() }, { runClaude: fake([{ verdict: 'maybe' }]) }),
    err => err.code === 'bad_critique' && /beklenen biçimde döndürmedi/.test(err.message));
  await assert.rejects(critiquePlan({ format: 'bogaz-duellosu', plan: validPlan(), provider: 'x' }, {}), err => err.code === 'unknown_provider');
});

test('a stashed motion prompt never reaches the model and survives a revision of a still scene', async () => {
  const current = validPlan();
  const still = current.scenes.find(scene => scene.kind === 'still');
  still.videoPromptStash = 'STASHED motion line.';
  const critic = fake([approve]);
  const reviewed = await critiquePlan({ format: 'bogaz-duellosu', plan: current }, { runClaude: critic, clock: clock() });
  assert.equal(reviewed.critique.verdict, 'approve');
  assert.doesNotMatch(critic.calls[0].user, /STASHED|videoPromptStash/);
  const runClaude = fake([validPlan()]);
  const result = await reviseWithInstruction({ format: 'bogaz-duellosu', plan: current, instruction: 'Daha hızlı.', critic: false }, { runClaude, clock: clock() });
  assert.doesNotMatch(runClaude.calls[0].user, /STASHED|videoPromptStash/);
  assert.equal(result.validation.ok, true);
  assert.equal(result.plan.scenes.find(scene => scene.id === still.id).videoPromptStash, 'STASHED motion line.');
});

// ---------------------------------------------------------------------------
// "Ne değişsin?": revision of an existing plan with the user's note

test('reviseWithInstruction: one revise call with the note and the current plan, ids kept, critic only when on', async () => {
  const current = { ...validPlan(), costEstimate: estimateCost(validPlan(), format) };
  const answer = validPlan(); answer.scenes[2].narration = 'Poyraz kazanır.';
  const runClaude = fake([answer]);
  const result = await reviseWithInstruction({ format: 'bogaz-duellosu', plan: current, instruction: '  3. sahnede Poyraz kazansın  ', critic: false }, { runClaude, clock: clock() });
  assert.deepEqual(runClaude.calls.map(c => `${c.step}:${c.effort}`), [`revise:${STEP_EFFORT.revise}`]);
  assert.equal(runClaude.calls[0].schema.title, 'ContentFactoryEpisodePlan');
  assert.match(runClaude.calls[0].user, /<request>\n3\. sahnede Poyraz kazansın\n<\/request>/, 'the trimmed note is sent');
  assert.match(runClaude.calls[0].user, /"id": "s12"/, 'the current plan is sent');
  assert.doesNotMatch(runClaude.calls[0].user, /costEstimate/);
  assert.doesNotMatch(runClaude.calls[0].user, /<topic>/, 'no fresh draft from the topic');
  assert.equal(result.plan.scenes[2].narration, 'Poyraz kazanır.');
  assert.deepEqual(result.plan.scenes.map(s => s.id), current.scenes.map(s => s.id));
  assert.ok(result.plan.costEstimate, 'cost estimate is recomputed');
  assert.equal(result.critique, null);
  assert.equal(result.validation.ok, true);
  assert.equal(result.instruction, '3. sahnede Poyraz kazansın');

  const withCritic = fake([validPlan(), approve]);
  const reviewed = await reviseWithInstruction({ format: 'bogaz-duellosu', plan: validPlan(), instruction: 'Kapanış daha sert olsun.' }, { runClaude: withCritic, clock: clock() });
  assert.deepEqual(withCritic.calls.map(c => c.step), ['revise', 'critic']);
  assert.equal(reviewed.critique.verdict, 'approve');
  assert.equal(reviewed.critique.revised, false);
  assert.equal(reviewed.usage.calls, 2);

  const budget = fake([validPlan()]);
  const capped = await reviseWithInstruction({ format: 'bogaz-duellosu', plan: validPlan(), instruction: 'x', maxProviderCalls: 1 }, { runClaude: budget, clock: clock() });
  assert.deepEqual(budget.calls.map(c => c.step), ['revise'], 'the call budget skips the critic');
  assert.equal(capped.steps.at(-1).status, 'skipped');
});

test('reviseWithInstruction: locked cast stays, invalid or unparseable revisions throw, notes are checked first', async () => {
  const locked = { ...validPlan().characters[0], lockedLook: 'Series look for POYRAZ.' };
  const drift = validPlan(); drift.characters[0].lockedLook = 'Something else.';
  const runClaude = fake([drift]);
  const result = await reviseWithInstruction({ format: 'bogaz-duellosu', plan: validPlan(), instruction: 'Daha hızlı.', characters: [locked], critic: false }, { runClaude, clock: clock() });
  assert.equal(result.plan.characters[0].lockedLook, 'Series look for POYRAZ.');
  assert.match(runClaude.calls[0].user, /Locked cast/);

  const broken = validPlan(); broken.scenes[0].durationSec = 9;
  await assert.rejects(reviseWithInstruction({ format: 'bogaz-duellosu', plan: validPlan(), instruction: 'x', critic: false }, { runClaude: fake([broken]), clock: clock() }),
    err => err.code === 'revise_invalid' && /önceki plan korundu/.test(err.message) && err.details.length > 0);
  await assert.rejects(reviseWithInstruction({ format: 'bogaz-duellosu', plan: validPlan(), instruction: 'x', critic: false }, { runClaude: fake(['not json']), clock: clock() }),
    err => err.code === 'bad_json');
  const never = fake([]);
  await assert.rejects(reviseWithInstruction({ format: 'bogaz-duellosu', plan: validPlan(), instruction: '   ' }, { runClaude: never }), err => err.code === 'empty_instruction');
  await assert.rejects(reviseWithInstruction({ format: 'bogaz-duellosu', plan: validPlan(), instruction: 'a'.repeat(INSTRUCTION_MAX_CHARS + 1), lang: 'en' }, { runClaude: never }),
    err => err.code === 'instruction_too_long' && /too long/.test(err.message));
  assert.equal(never.calls.length, 0, 'no call is spent on a bad note');
});

test('buildInstructionRevisePrompt and planCallSizes.revise', () => {
  const rules = format.rules;
  const prompt = buildInstructionRevisePrompt({ format, rules, lang: 'en', plan: validPlan(), instruction: 'Make the ending harsher.' });
  assert.match(prompt.system, /user's request/);
  assert.match(prompt.system, /English/);
  assert.match(prompt.user, /## Requested change\n<request>\nMake the ending harsher\.\n<\/request>/);
  const sizes = planCallSizes({ format: 'bogaz-duellosu', plan: validPlan(), instruction: 'x'.repeat(5000) });
  const short = planCallSizes({ format: 'bogaz-duellosu', plan: validPlan(), instruction: '' });
  assert.equal(sizes.revise - short.revise, INSTRUCTION_MAX_CHARS, 'the quoted note is capped like the request');
});

// ---------------------------------------------------------------------------
// Gemini runner against the desktop auth boundary (fake handler, real requireUser)

test('Gemini runner carries the native session marker that desktop requireUser checks', async () => {
  setWorkspace({ user: { id: 'local-user' } });
  try {
    let seenUser;
    // Same auth call the bundled gemini-generate handler makes in desktop mode.
    const handler = async (req, res) => {
      const user = await requireUser(req, res);
      if (!user) return;
      seenUser = user;
      return res.status(200).json({ text: '{"ok":true}', usageMetadata: null });
    };
    const request = { headers: { cookie: 'banana_x=y' }, [LOCAL_AUTH]: true };
    const ok = await createGeminiRunner({ handler, request })({ system: 's', user: 'u', schema: buildCritiqueSchema(), effort: 'medium' });
    assert.equal(ok.text, '{"ok":true}');
    assert.deepEqual(seenUser, { id: 'local-user' });

    // A request that never passed the bootstrap-cookie check is refused, even with a bearer header.
    const outsider = createGeminiRunner({ handler, request: { headers: { authorization: 'Bearer forged' } } });
    await assert.rejects(outsider({ system: 's', user: 'u', schema: buildCritiqueSchema(), effort: 'medium' }),
      /oturum doğrulamasından geçmedi.*Open this workspace in Banana Studio/);
    const truthy = createGeminiRunner({ handler, request: { headers: {}, [LOCAL_AUTH]: 'yes' } });
    await assert.rejects(truthy({ system: 's', user: 'u', schema: buildCritiqueSchema(), effort: 'medium' }), /oturum doğrulamasından geçmedi/);
  } finally {
    setWorkspace(undefined);
  }
});

test('normalizePlan: character and scene ids the production cannot key are rewritten, with every reference', async () => {
  const { planItems } = await import('../desktop/server/contentFactory/generate/model.mjs');
  const { validPlan: fixture } = await import('./fixtures/content-factory-plan.mjs');
  const raw = fixture();
  const old = raw.characters[0].id;
  raw.characters[0].id = 'char_çınar';
  raw.characters[1].id = 'char çınar!';
  for (const scene of raw.scenes) scene.characterIds = scene.characterIds.map(id => (id === old ? 'char_çınar' : id === fixture().characters[1].id ? 'char çınar!' : id));
  raw.scenes[2].id = 'sahne 3';
  const { plan, fixes } = normalizePlan(raw, format, { lang: 'tr' });
  assert.equal(plan.characters[0].id, 'char_cinar');
  assert.equal(plan.characters[1].id, 'char_cinar_2', 'unique after folding');
  assert.equal(plan.scenes[2].id, 'sahne_3');
  assert.ok(plan.scenes.some(s => s.characterIds.includes('char_cinar')));
  assert.ok(!plan.scenes.some(s => s.characterIds.some(id => !/^[A-Za-z0-9_-]+$/.test(id))));
  assert.ok(fixes.some(f => f.path === 'characters[0].id'));
  // Every character gets a sheet and is a dependency of its stills; every scene gets a still.
  const items = planItems(plan);
  assert.ok(items.some(i => i.id === 'char:char_cinar'));
  assert.ok(items.find(i => i.id === 'still:s01').deps.includes(`char:${plan.scenes[0].characterIds[0]}`));
  assert.equal(items.filter(i => i.kind === 'still').length, plan.scenes.length);
  // A plan edited to an unsafe id is invalid.
  const edited = structuredClone(plan); edited.scenes[0].id = 'ş 1';
  assert.ok(validatePlan(edited, format, { lang: 'tr' }).errors.some(e => e.code === 'unsafe_id'));
});
