import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { planToTimeline, BEAT_LABEL_PREFIX } from '../desktop/server/contentFactory/planTimeline.mjs';
import { composePreviewDraft, gradientPng, placeholderColors } from '../desktop/server/contentFactory/previewDraft.mjs';
import { validateTimeline } from '../desktop/server/contentFactory/hyperframes/timeline.mjs';
import { createPreviewRegistry } from '../desktop/server/contentFactory/hyperframes/preview.mjs';
import { LocalWorkspace } from '../desktop/server/store.mjs';
import { LOCAL_AUTH, setWorkspace } from '../desktop/server/context.mjs';
import { createContentFactoryRoutes } from '../desktop/server/contentFactory/routes.mjs';
import { savePlanResult } from '../desktop/server/contentFactory/planStore.mjs';
import { validPlan } from './fixtures/content-factory-plan.mjs';

// Fork: plan → HyperFrames timeline mapper and the draft preview action.
// Temp folders and fake runtime files only; no provider, image or network call.

const stills = plan => Object.fromEntries(plan.scenes.map(s => [s.id, { still: `/tmp/cf/${s.id}.png` }]));

test('maps scenes back to back with motion, captions and subtitles', () => {
  const plan = validPlan();
  const { timeline, warnings } = planToTimeline(plan, { media: stills(plan) });
  const result = validateTimeline(timeline);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(timeline.aspect, '9:16');
  assert.equal(timeline.durationSec, 30);
  assert.equal(timeline.scenes.length, 12);
  assert.deepEqual(timeline.scenes.slice(0, 3).map(s => s.startSec), [0, 2, 4.5]);
  assert.ok(timeline.scenes.every(s => s.kind === 'still'));
  assert.equal(timeline.scenes[1].motion, 'ken-burns-in');
  assert.equal(timeline.scenes[2].motion, 'zoom-punch');
  assert.equal(timeline.scenes[0].caption.text, 'AVRUPA mı ASYA mı?');
  assert.equal(timeline.scenes[0].caption.accentColor, '#2FE6D8');
  assert.deepEqual(timeline.scenes[0].caption.accentWords, ['AVRUPA', 'ASYA']);
  assert.equal(timeline.scenes[0].subtitle.text, 'Boğaz’da bu akşam tek kişi kalacak!');
  assert.equal(timeline.lang, 'tr');
  // The three video scenes have no clip yet.
  assert.deepEqual(warnings.filter(w => w.code === 'video_as_still').map(w => w.sceneId), ['s01', 's05', 's09']);
});

test('uses the clip for video scenes when one is given', () => {
  const plan = validPlan();
  const media = stills(plan); media.s05 = { still: '/tmp/cf/s05.png', video: '/tmp/cf/s05.mp4' };
  const { timeline } = planToTimeline(plan, { media });
  const scene = timeline.scenes[4];
  assert.equal(scene.kind, 'video'); assert.equal(scene.src, '/tmp/cf/s05.mp4'); assert.equal(scene.motion, 'none');
  assert.equal(validateTimeline(timeline).ok, true);
});

test('speed ramps are left out and reported as warnings', () => {
  const plan = validPlan();
  plan.scenes[4].speedRamp = '50% at 0.6s → 125% at 1.2s';
  plan.scenes[3].speedRamp = '200%';
  const media = stills(plan); media.s05 = { video: '/tmp/cf/s05.mp4' };
  const { timeline, warnings } = planToTimeline(plan, { media });
  const ramps = warnings.filter(w => w.code === 'speed_ramp_skipped');
  assert.deepEqual(ramps.map(w => w.sceneId), ['s04', 's05']);
  assert.match(ramps[1].en, /inside the video clip/);
  assert.match(ramps[1].tr, /hız rampası/);
  assert.equal(timeline.scenes[4].playbackRate, undefined);
});

test('hook text falls back to the first scene for 2 s; unknown motion falls back with a warning', () => {
  const plan = validPlan();
  plan.scenes[0].onScreenText = null;
  plan.scenes[1].motionIfStill = 'spin-360';
  const { timeline, warnings } = planToTimeline(plan, { media: stills(plan) });
  assert.equal(timeline.scenes[0].caption.text, plan.hookText);
  assert.equal(timeline.scenes[0].caption.durationSec, 2);
  assert.equal(timeline.scenes[1].motion, 'ken-burns-in');
  assert.ok(warnings.some(w => w.code === 'unknown_motion' && w.sceneId === 's02'));
  assert.equal(validateTimeline(timeline).ok, true);
});

test('audio: files become tracks, missing sfx and music notes become cues', () => {
  const plan = validPlan();
  plan.scenes[3].sfx = ['white_flash_whoosh'];
  const { timeline, cues } = planToTimeline(plan, {
    media: stills(plan),
    audio: { narration: { s01: '/tmp/cf/vo-s01.mp3' }, sfx: { bass_hit_808: '/tmp/cf/bass.wav' }, music: '/tmp/cf/music.mp3' },
  });
  const result = validateTimeline(timeline);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const vo = timeline.audio.find(a => a.role === 'narration');
  assert.deepEqual([vo.startSec, vo.durationSec], [0, 2]);
  assert.equal(timeline.audio.filter(a => a.role === 'sfx').length, 11);
  assert.equal(timeline.audio.find(a => a.role === 'music').duck, true);
  assert.equal(timeline.scenes[3].transition, 'flash');
  assert.deepEqual(cues.filter(c => c.kind === 'sfx').map(c => c.name), ['white_flash_whoosh']);
  assert.deepEqual(cues.filter(c => c.kind === 'music').map(c => [c.sceneId, c.startSec, c.name]), [['s05', 9, 'drop #1'], ['s05', 9, 'drop'], ['s09', 18, 'drop']]);
});

test('beat labels, bad ids and duration mismatch', () => {
  const plan = validPlan();
  plan.scenes[2].id = 'S 03!'; plan.scenes[3].id = 's02';
  plan.scenes[11].durationSec = 6.5;
  const media = stills(plan);
  const { timeline, warnings } = planToTimeline(plan, { media, beatLabels: true });
  assert.equal(timeline.scenes[2].id, 's03');
  assert.equal(timeline.scenes[3].id, 's04');
  assert.equal(timeline.texts.length, 12);
  assert.equal(timeline.texts[0].id, `${BEAT_LABEL_PREFIX}s01`);
  assert.equal(timeline.texts[0].text, 'S01 · vuruş 1');
  assert.ok(warnings.some(w => w.code === 'duration_mismatch'));
  assert.equal(validateTimeline(timeline).ok, true);
  assert.throws(() => planToTimeline({ scenes: [] }), /no scenes/);
});

test('gradientPng writes a valid PNG', () => {
  const png = gradientPng({ width: 4, height: 6, top: '#2fe6d8', bottom: '#000000' });
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), 4); assert.equal(png.readUInt32BE(20), 6);
  const idatLen = png.readUInt32BE(33);
  const raw = zlib.inflateSync(png.subarray(41, 41 + idatLen));
  assert.equal(raw.length, (4 * 3 + 1) * 6);
  assert.deepEqual([...raw.subarray(1, 4)], [0x2f, 0xe6, 0xd8]); // first row = top colour (band is at 0.5)
  assert.equal(placeholderColors(validPlan(), validPlan().scenes[0], 0).bottom, '#0b0d14');
});

function tempDirs() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-cf-preview-'));
  const runtime = path.join(dir, 'runtime', 'hyperframe.runtime.iife.js');
  fs.mkdirSync(path.dirname(runtime), { recursive: true });
  fs.writeFileSync(runtime, '/* fake runtime */');
  return { dir, runtime };
}

test('composePreviewDraft writes placeholders, composes and registers the run', () => {
  const { dir, runtime } = tempDirs();
  try {
    const previews = createPreviewRegistry({ token: () => 'tok0123456789abcdef' });
    const project = { id: 'proj_1', planState: { plan: validPlan(), planRevision: 3 } };
    const result = composePreviewDraft({ project, dataDir: dir, runtimeScriptPath: runtime, previews });
    assert.equal(result.url, '/content-factory/preview/draft-proj_1-tok0123456789abcdef/index.html');
    assert.equal(result.sceneCount, 12); assert.equal(result.durationSec, 30);
    assert.ok(!result.warnings.some(w => w.code === 'no_media' || w.code === 'video_as_still'));
    const index = previews.resolve('/content-factory/preview/draft-proj_1-tok0123456789abcdef/index.html');
    const html = fs.readFileSync(index, 'utf8');
    assert.match(html, /S01 · vuruş 1/);
    assert.match(html, /vendor\/hyperframe\.runtime\.iife\.js/);
    assert.ok(previews.resolve('/content-factory/preview/draft-proj_1-tok0123456789abcdef/vendor/hyperframe.runtime.iife.js'));
    const frames = fs.readdirSync(path.join(dir, 'content-factory', 'previews', 'proj_1', 'frames'));
    assert.equal(frames.length, 12);
    // Recomposing replaces the draft in place.
    composePreviewDraft({ project, dataDir: dir, runtimeScriptPath: runtime, previews });
    assert.throws(() => composePreviewDraft({ project, dataDir: dir, runtimeScriptPath: path.join(dir, 'missing', 'hyperframe.runtime.iife.js'), previews }), e => e.code === 'runtime_missing');
    assert.throws(() => composePreviewDraft({ project: { id: 'p', planState: {} }, dataDir: dir, runtimeScriptPath: runtime, previews }), e => e.code === 'no_plan');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('POST /api/content-factory-preview returns the preview URL', async () => {
  const { dir, runtime } = tempDirs();
  const store = new LocalWorkspace(path.join(dir, 'store'));
  setWorkspace(store);
  try {
    const created = store.execute({ rpc: 'create_content_factory_project', args: { p_draft: { topic: 'Poyraz vs Lodos', formatId: 'bogaz-duellosu' } } }, false).data;
    const previews = createPreviewRegistry({ token: () => 'tok0123456789abcdef' });
    let runtimePath = null;
    const { routes } = createContentFactoryRoutes({ workspace: store, runners: () => ({}), log: () => {}, clock: { now: () => 42 }, preview: { previews, dataDir: dir, runtimeScriptPath: () => runtimePath } });
    const call = async body => {
      const res = { statusCode: 200, headers: {}, setHeader(k, v) { res.headers[k] = v; }, status(c) { res.statusCode = c; return res; }, json(b) { res.body = b; return res; } };
      await routes['content-factory-preview']({ method: 'POST', body, headers: {}, [LOCAL_AUTH]: true }, res);
      return res;
    };
    assert.equal((await call({ projectId: created.id })).body.code, 'no_plan');
    savePlanResult(store, created.id, { formatId: 'bogaz-duellosu', lang: 'tr', plan: validPlan(), critique: null, validation: { issues: [] }, usage: [], steps: [], warnings: [], provider: 'claude', createdAt: new Date(0).toISOString() });
    const missing = await call({ projectId: created.id });
    assert.equal(missing.statusCode, 409); assert.equal(missing.body.code, 'runtime_missing'); assert.match(missing.body.error, /HyperFrames/);
    runtimePath = runtime;
    const ok = await call({ projectId: created.id });
    assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.preview.url, `/content-factory/preview/${`draft-${created.id}`.slice(0, 64)}-tok0123456789abcdef/index.html?v=42`);
    assert.ok(previews.resolve(ok.body.preview.url.split('?')[0]));
    assert.equal((await call({ projectId: 'nope' })).statusCode, 404);
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
