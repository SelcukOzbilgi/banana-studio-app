import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLACEHOLDER_PRICES, elapsedSeconds, estimatePlanCost, findingsForScene, markAddedWords, pickStillMotion, planPreviewScenes, planWideFindings,
  parkedVideoScenes, progressStages, reviewErrors, sceneIssues, setCharacterLook, setScenePrompt, setSceneKind, starterVideoPrompt, topicWithHook, videoCountInfo, wiroFixedPrice,
} from '../src/lib/contentFactory/planReview.ts';
import { MESSAGES } from '../src/lib/contentFactory/i18n.ts';
import { SCENE_STRIP_KEY, readStripCollapsed, writeStripCollapsed } from '../src/lib/contentFactory/sceneStrip.ts';
import format from '../desktop/server/contentFactory/plan/formats/bogaz-duellosu.mjs';
import { validatePlan } from '../desktop/server/contentFactory/plan/schema.mjs';
import { validPlan } from './fixtures/content-factory-plan.mjs';

// Fork: pure helpers behind the Content Factory plan review screen.

const MOTIONS = format.motionIfStill;
const RANGE = format.rules.videoScenes;

test('still ↔ video toggle keeps the plan valid for the store, and remembers prompts', () => {
  const plan = validPlan();
  const still = plan.scenes[1];
  const video = setSceneKind(plan, still.id, 'video', { motions: MOTIONS });
  const scene = video.scenes[1];
  assert.equal(scene.kind, 'video');
  assert.equal(scene.motionIfStill, null);
  assert.equal(scene.videoPrompt, starterVideoPrompt(still));
  assert.notEqual(video, plan, 'returns a new plan');
  assert.equal(plan.scenes[1].kind, 'still', 'never mutates the input');
  // The shape stays valid; four videos is still inside the format range.
  assert.equal(validatePlan(video, format, { lang: 'tr' }).ok, true);

  const back = setSceneKind(video, still.id, 'still', { motions: MOTIONS, rememberedMotion: still.motionIfStill });
  assert.equal(back.scenes[1].motionIfStill, still.motionIfStill);
  assert.equal(back.scenes[1].videoPrompt, null);
  assert.equal(back.scenes[1].videoPromptStash, starterVideoPrompt(still), 'the motion prompt is kept in the plan');
  const remembered = setSceneKind({ ...back, scenes: back.scenes.map((sc, i) => (i === 1 ? { ...sc, videoPromptStash: null } : sc)) }, still.id, 'video', { motions: MOTIONS, rememberedVideoPrompt: 'My motion.' });
  assert.equal(remembered.scenes[1].videoPrompt, 'My motion.', 'without a stash the remembered prompt is used');
  assert.equal(setSceneKind(plan, 'nope', 'video', { motions: MOTIONS }), plan);
  assert.equal(setSceneKind(plan, still.id, 'still', { motions: MOTIONS }), plan, 'same kind is a no-op');
});

test('switching a video scene to still keeps its motion prompt in the plan; back to video restores it', () => {
  const plan = validPlan();
  const video = plan.scenes.find(scene => scene.kind === 'video');
  const custom = setScenePrompt(plan, video.id, 'videoPrompt', 'Poyraz spins, cable sways; faces stable.');
  const still = setSceneKind(custom, video.id, 'still', { motions: MOTIONS });
  const parked = still.scenes.find(scene => scene.id === video.id);
  assert.equal(parked.kind, 'still');
  assert.equal(parked.videoPrompt, null, 'a still has no active video prompt');
  assert.equal(parked.videoPromptStash, 'Poyraz spins, cable sways; faces stable.');
  assert.deepEqual(parkedVideoScenes(still).map(scene => scene.id), [video.id]);
  // The stored field passes the server checks (stripped before the schema, ignored by the rules).
  const checked = validatePlan(still, format, { lang: 'tr' });
  assert.equal(checked.ok, true);
  assert.ok(!checked.warnings.some(w => w.code === 'video_prompt_on_still'));
  // A save/reload round trip (JSON) keeps it; back to video restores it and drops the stash.
  const back = setSceneKind(JSON.parse(JSON.stringify(still)), video.id, 'video', { motions: MOTIONS });
  const restored = back.scenes.find(scene => scene.id === video.id);
  assert.equal(restored.videoPrompt, 'Poyraz spins, cable sways; faces stable.');
  assert.equal(restored.motionIfStill, null);
  assert.equal('videoPromptStash' in restored, false);
  assert.deepEqual(parkedVideoScenes(back), []);
  assert.equal(validatePlan(back, format, { lang: 'tr' }).ok, true);
  // A still → still edit cycle never loses the stash; a wrong type is still a schema error.
  const again = setSceneKind(setSceneKind(still, video.id, 'video', { motions: MOTIONS }), video.id, 'still', { motions: MOTIONS });
  assert.equal(again.scenes.find(scene => scene.id === video.id).videoPromptStash, 'Poyraz spins, cable sways; faces stable.');
  const bad = structuredClone(still); bad.scenes.find(scene => scene.id === video.id).videoPromptStash = 5;
  assert.ok(validatePlan(bad, format, { lang: 'tr' }).errors.some(e => e.code === 'type' || e.code === 'unknown_field'));
});

test('a new still picks a motion that differs from the previous scene', () => {
  const plan = validPlan();
  plan.scenes[2].motionIfStill = 'ken-burns-in';
  assert.equal(pickStillMotion(plan, 3, ['ken-burns-in', 'parallax']), 'parallax');
  assert.equal(pickStillMotion(plan, 3, ['ken-burns-in', 'parallax'], 'ken-burns-in'), 'ken-burns-in', 'a remembered motion wins');
  assert.equal(pickStillMotion(plan, 0, ['shake']), 'shake');
});

test('prompt and look edits touch only their field', () => {
  const plan = validPlan();
  const edited = setScenePrompt(plan, 's01', 'imagePrompt', 'New image.');
  assert.equal(edited.scenes[0].imagePrompt, 'New image.');
  assert.equal(edited.scenes[1], plan.scenes[1], 'other scenes keep identity');
  assert.equal(setScenePrompt(plan, 's02', 'videoPrompt', 'x'), plan, 'a still has no video prompt to edit');
  assert.equal(setScenePrompt(plan, 's01', 'imagePrompt', plan.scenes[0].imagePrompt), plan);
  const look = setCharacterLook(plan, 'char_lodos', 'Red scarf.');
  assert.equal(look.characters[1].lockedLook, 'Red scarf.');
  assert.equal(look.characters[0], plan.characters[0]);
  assert.equal(setCharacterLook(plan, 'ghost', 'x'), plan);
});

test('video count is information: slideshow, suggested, below, info', () => {
  const plan = validPlan();
  assert.deepEqual(videoCountInfo(plan, RANGE), { count: 3, tone: 'suggested' });
  const none = { scenes: plan.scenes.map(s => ({ ...s, kind: 'still' })) };
  assert.deepEqual(videoCountInfo(none, RANGE), { count: 0, tone: 'slideshow' });
  const many = { scenes: plan.scenes.map(s => ({ ...s, kind: 'video' })) };
  assert.deepEqual(videoCountInfo(many, RANGE), { count: 12, tone: 'info' });
  assert.equal(videoCountInfo({ scenes: [plan.scenes[0]] }, { min: 2, max: 4 }).tone, 'below');
});

test('review errors hide the video-count rule and group issues per scene', () => {
  const plan = validPlan();
  for (const scene of plan.scenes) { scene.kind = 'video'; scene.videoPrompt = 'Move.'; scene.motionIfStill = null; }
  plan.scenes[2].imagePrompt = ' ';
  const validation = validatePlan(plan, format, { lang: 'tr' });
  assert.ok(validation.errors.some(e => e.code === 'video_count'));
  assert.ok(!reviewErrors(validation).some(e => e.code === 'video_count'));
  assert.deepEqual(sceneIssues(validation, 2).map(i => i.code), ['empty']);
  assert.deepEqual(sceneIssues(validation, 1), []);
  assert.deepEqual(reviewErrors(null), []);
});

test('cost estimate: known Wiro price, placeholders with ≈, budget cap and bar', () => {
  const plan = validPlan(); // 12 scenes, 3 characters, 3 video scenes
  const placeholder = estimatePlanCost(plan, { imageUsd: null, videoClipUsd: null }, 10);
  assert.equal(placeholder.stillImages, 12);
  assert.equal(placeholder.characterSheets, 3);
  assert.equal(placeholder.videoClips, 3);
  assert.equal(placeholder.imageUsd, Math.round(15 * PLACEHOLDER_PRICES.imageUsd * 10000) / 10000);
  assert.equal(placeholder.videoUsd, 3.75);
  assert.equal(placeholder.approximate, true);
  assert.equal(placeholder.overBudget, false);
  assert.ok(placeholder.bar.image > 0 && placeholder.bar.video > 0 && placeholder.bar.image + placeholder.bar.video <= 1);

  const known = estimatePlanCost(plan, { imageUsd: 0.04, videoClipUsd: 0.5 }, null);
  assert.equal(known.totalUsd, 0.6 + 1.5);
  assert.equal(known.approximate, false);
  assert.equal(known.bar, null);

  const stills = { ...plan, scenes: plan.scenes.map(s => ({ ...s, kind: 'still' })) };
  assert.equal(estimatePlanCost(stills, { imageUsd: 0.04, videoClipUsd: null }, 10).approximate, false, 'no clips → no unknown clip price');
  const allVideo = { ...plan, scenes: plan.scenes.map(s => ({ ...s, kind: 'video' })) };
  assert.equal(estimatePlanCost(allVideo, { imageUsd: null, videoClipUsd: null }, 10).overBudget, true);
});

test('Wiro fixed price: per-request rows only, matched inputs first', () => {
  assert.equal(wiroFixedPrice([{ price: 0.06, method: 'cpr', inputs: {} }]), 0.06);
  assert.equal(wiroFixedPrice([{ price: 0.000002, method: 'cpt', inputs: {} }]), null, 'token-billed is unknown up front');
  assert.equal(wiroFixedPrice([{ price: 0.05, method: 'cpr', inputs: { resolution: '1K' } }, { price: 0.1, method: 'cpr', inputs: { resolution: '2K' } }], { resolution: '1K' }), 0.05);
  assert.equal(wiroFixedPrice([{ price: 0.05, method: 'cpr', inputs: { resolution: '2K' } }, { price: 0.1, method: 'cpr', inputs: { resolution: '4K' } }], { resolution: '1K' }), null);
  assert.equal(wiroFixedPrice(null), null);
});

test('critic findings: per scene and plan-wide, most severe first', () => {
  const critique = { findings: [
    { sceneId: 's02', severity: 'minor', rule: 'a', problem: 'p', suggestion: 's' },
    { sceneId: 's02', severity: 'blocker', rule: 'b', problem: 'p', suggestion: 's' },
    { sceneId: null, severity: 'major', rule: 'c', problem: 'p', suggestion: 's' },
    { sceneId: 's99', severity: 'minor', rule: 'd', problem: 'p', suggestion: 's' },
  ] };
  assert.deepEqual(findingsForScene(critique, 's02').map(f => f.rule), ['b', 'a']);
  assert.deepEqual(planWideFindings(critique, ['s01', 's02']).map(f => f.rule), ['c', 'd'], 'unknown scene ids are shown plan-wide');
  assert.deepEqual(findingsForScene(null, 's01'), []);
});

test('progress stages follow the run', () => {
  const base = { mode: 'plan', critic: true, steps: [] };
  assert.deepEqual(progressStages({ ...base, status: 'running', stage: null }).map(s => [s.id, s.state]), [['plan', 'todo'], ['critic', 'todo']]);
  const drafting = progressStages({ ...base, status: 'running', stage: 'plan', steps: [{ step: 'plan', provider: 'claude', status: 'running', durationMs: null }] });
  assert.deepEqual(drafting.map(s => s.state), ['active', 'todo']);
  const repaired = progressStages({ ...base, status: 'running', stage: 'critic', steps: [
    { step: 'plan', provider: 'claude', status: 'ok', durationMs: 1000 }, { step: 'repair', provider: 'claude', status: 'ok', durationMs: 500 },
    { step: 'critic', provider: 'claude', status: 'running', durationMs: null }] });
  assert.deepEqual(repaired.map(s => [s.id, s.state]), [['plan', 'done'], ['repair', 'done'], ['critic', 'active']]);
  const done = progressStages({ ...base, status: 'done', stage: null, steps: [{ step: 'plan', provider: 'claude', status: 'ok', durationMs: 1 }] });
  assert.deepEqual(done.map(s => s.state), ['done', 'skipped'], 'a critic skipped by the engine shows as not needed');
  const failed = progressStages({ ...base, status: 'cancelled', stage: null, steps: [{ step: 'plan', provider: 'claude', status: 'cancelled', durationMs: 4 }] });
  assert.deepEqual(failed.map(s => s.state), ['failed', 'todo']);
  assert.deepEqual(progressStages({ mode: 'critique', critic: true, status: 'running', stage: 'critic', steps: [] }).map(s => s.id), ['critic']);
  assert.deepEqual(progressStages({ ...base, critic: false, status: 'running', stage: 'plan', steps: [] }).map(s => s.id), ['plan']);
  assert.equal(elapsedSeconds({ startedAt: 1000, finishedAt: null }, 4600), 4);
  assert.equal(elapsedSeconds({ startedAt: 1000, finishedAt: 3000 }, 99999), 2);
});

test('Enhance helpers: added words are marked; a hook chip adds one hook line', () => {
  const parts = markAddedWords('Poyraz vs Lodos köprüde', 'Poyraz ile Lodos gün batımında köprüde çarpışır');
  assert.equal(parts.map(p => p.text).join(''), 'Poyraz ile Lodos gün batımında köprüde çarpışır');
  assert.deepEqual(parts.filter(p => p.added).map(p => p.text.trim()), ['ile', 'gün batımında', 'çarpışır']);
  assert.deepEqual(markAddedWords('A', ''), []);
  const once = topicWithHook('Konu metni', 'Boğaz kimin?', 'Hook');
  assert.equal(once, 'Konu metni\nHook: "Boğaz kimin?"');
  assert.equal(topicWithHook(once, 'AVRUPA mı ASYA mı?', 'Hook'), 'Konu metni\nHook: "AVRUPA mı ASYA mı?"', 'a second pick replaces the first');
});

test('plan preview scenes follow the plan timing', () => {
  const scenes = planPreviewScenes(validPlan());
  assert.equal(scenes.length, 12);
  assert.equal(scenes[0].start, 0);
  assert.equal(scenes.at(-1).end, 30);
  assert.equal(scenes[0].video, true);
  assert.equal(scenes[0].overlay, 'AVRUPA mı ASYA mı?');
  for (let i = 1; i < scenes.length; i++) assert.equal(scenes[i].start, scenes[i - 1].end);
});

test('new plan strings exist in both languages', () => {
  for (const key of ['review.video.slideshow', 'progress.stage.revise', 'costMeter.approx', 'enhance.noRisk', 'plan.needsFormat'])
    assert.ok(MESSAGES.tr[key] && MESSAGES.en[key], key);
});

test('progressStages: a "Ne değişsin?" revision shows revise, then the critic when it is on', () => {
  const run = { mode: 'revise', status: 'running', stage: 'revise', critic: true, steps: [{ step: 'revise', provider: 'claude', status: 'running', durationMs: null }] };
  assert.deepEqual(progressStages(run).map(s => [s.id, s.state]), [['revise', 'active'], ['critic', 'todo']]);
  assert.deepEqual(progressStages({ ...run, critic: false, status: 'done', stage: null, steps: [{ step: 'revise', provider: 'claude', status: 'ok', durationMs: 900 }] }).map(s => [s.id, s.state]), [['revise', 'done']]);
  for (const key of ['plan.revise.label', 'plan.revise.placeholder', 'plan.revise.action', 'progress.titleRevise', 'preview.stripCollapsed']) {
    assert.ok(MESSAGES.tr[key] && MESSAGES.en[key], key);
  }
});

test('scene strip collapse is remembered in storage and survives a broken storage', () => {
  const data = new Map();
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); } };
  assert.equal(readStripCollapsed(storage), false, 'expanded by default');
  writeStripCollapsed(true, storage);
  assert.equal(data.get(SCENE_STRIP_KEY), '1');
  assert.equal(readStripCollapsed(storage), true);
  writeStripCollapsed(false, storage);
  assert.equal(readStripCollapsed(storage), false);
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
  assert.equal(readStripCollapsed(broken), false);
  assert.doesNotThrow(() => writeStripCollapsed(true, broken));
  assert.equal(readStripCollapsed(null), false);
});
