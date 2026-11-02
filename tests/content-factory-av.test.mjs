import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalWorkspace } from '../desktop/server/store.mjs';
import { LOCAL_AUTH, setWorkspace } from '../desktop/server/context.mjs';
import { createGenerationCore } from '../desktop/server/contentFactory/generate/core.mjs';
import { DESIGN_PRICES, STATUS, buildQuote, emptyProduction, planItems } from '../desktop/server/contentFactory/generate/model.mjs';
import { PROJECTS } from '../desktop/server/contentFactory/generate/store.mjs';
import { createVideoAdapter, UNCONFIRMED_GIVE_UP_MS } from '../desktop/server/contentFactory/generate/adapters.mjs';
import { clipAspect, clipRequest, clipSeconds, composeClipPrompt } from '../desktop/server/contentFactory/av/clips.mjs';
import { MixError, applyMixChange, audioTracks, clipTiming, emptyMix, mixSlots, trackSettings } from '../desktop/server/contentFactory/av/mix.mjs';
import { libraryPrefix, selectedClipFiles } from '../desktop/server/contentFactory/av/store.mjs';
import { createMixRoutes } from '../desktop/server/contentFactory/av/routes.mjs';
import { composePreviewDraft, gradientPng } from '../desktop/server/contentFactory/previewDraft.mjs';
import { MARKER_FILE } from '../desktop/server/contentFactory/hyperframes/compose.mjs';
import { createPreviewRegistry } from '../desktop/server/contentFactory/hyperframes/preview.mjs';
import * as clientMix from '../src/lib/contentFactory/mix.ts';
import { clipsKey, firstFrameState, videoBlocker } from '../src/lib/contentFactory/production.ts';
import { MESSAGES } from '../src/lib/contentFactory/i18n.ts';
import { freePlan, validPlan } from './fixtures/content-factory-plan.mjs';

// Fork: Content Factory Video (step 4) and Ses (step 5). Fake adapters and a
// fake Seedance route only: no Wiro, no network, temp folders for everything.

let dir, store;
test.beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-cf-av-')); store = new LocalWorkspace(dir); setWorkspace(store); });
test.afterEach(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const PNG = gradientPng({ width: 4, height: 4, top: '#112233', bottom: '#000000' });
const read = id => store.get(PROJECTS, id);

function newProject(plan = validPlan(), { cap = 50, payment = 'cart' } = {}) {
  const created = store.execute({ rpc: 'create_content_factory_project', args: { p_draft: { topic: 'Poyraz vs Lodos', formatId: 'bogaz-duellosu', paymentMode: payment } } }, false);
  assert.equal(created.error, null, created.error?.message);
  const project = created.data;
  store.put(PROJECTS, project.id, { ...project, budgetCapUsd: cap, step: 'frames', planState: { formatId: plan.formatId, lang: 'tr', plan, planRevision: 1, generation: 1 } });
  return project.id;
}
const media = (key, bytes) => { fs.mkdirSync(path.dirname(store.mediaPath(key)), { recursive: true }); fs.writeFileSync(store.mediaPath(key), bytes); return key; };
/** A finished, approved (locked) still for a scene, as Kareler leaves it. */
function approvedStill(id, sceneId) {
  const key = media(`cf-test/still-${sceneId}.png`, PNG);
  const project = read(id);
  const production = project.production ?? emptyProduction();
  production.items[`still:${sceneId}`] = { id: `still:${sceneId}`, kind: 'still', ref: sceneId, locked: true, selected: 1,
    attempts: [{ n: 1, status: STATUS.DONE, approvalId: 'x', estimateUsd: 0.063, generationId: `cf_still_${sceneId}`, planGeneration: 1, asset: { generationId: `cf_still_${sceneId}`, storagePath: key, mediaType: 'image' } }] };
  store.put(PROJECTS, id, { ...project, production });
}
function fakeVideo() {
  const calls = { submit: [], poll: [] };
  const results = new Map();
  return {
    calls, results,
    adapter: {
      async submit(job) { calls.submit.push(job); return { status: 'accepted' }; },
      async poll(job) { calls.poll.push(job); return results.get(job.generationId) ?? { status: 'running' }; },
      async cancel() { return { cancelled: false }; },
    },
  };
}
const core = adapters => createGenerationCore({ workspace: store, adapters, prices: () => ({ imageUsd: null, videoClipUsd: null }), pollMs: 0 });
const lines = quote => quote.lines.map(({ itemId, n }) => ({ itemId, n }));

test('clip requests stay inside the model limits and carry the locked looks', () => {
  assert.equal(clipSeconds(2.5), 5, 'a short scene still pays the 5 s minimum clip');
  assert.equal(clipSeconds(12.3), 13);
  assert.equal(clipSeconds(45), 30, 'Seedance 2.5 on Wiro makes at most 30 s');
  assert.equal(clipSeconds(20, { model: 'seedance-2.0' }), 15, 'Seedance 2.0 at most 15 s');
  assert.equal(clipSeconds(1, { billSec: 3 }), 4, 'never under the 4 s model minimum');
  assert.equal(clipAspect('9:16'), '9:16');
  assert.equal(clipAspect('4:5'), '3:4', 'nearest aspect the model has');
  assert.equal(clipAspect('5:7'), '9:16');
  const plan = validPlan();
  const prompt = composeClipPrompt(plan, plan.scenes[0], 'They clash.');
  assert.match(prompt, /^Start exactly from the provided first frame\. They clash\./);
  assert.match(prompt, /POYRAZ: Original anime fighter POYRAZ, distinctive outfit and weapon\./);
  assert.match(prompt, /LODOS: Original anime fighter LODOS/);
  assert.doesNotMatch(prompt, /\?\?\?/, 'only the characters in the scene');
  const request = clipRequest(plan, plan.scenes[0]);
  assert.deepEqual({ ...request, prompt: undefined }, { model: 'seedance-2.5', slug: 'bytedance/seedance-2-5', quality: '720p', mode: 'image_to_video', generateAudio: false, durationSec: 5, aspectRatio: '9:16', prompt: undefined });
});

test('clip price follows its seconds; the cart, approval and job use the approved length', async () => {
  const plan = freePlan({ seconds: 30, count: 2, videos: 1 });
  plan.scenes[0].durationSec = 12; plan.scenes[1].durationSec = 18;
  const item = planItems(plan).find(entry => entry.id === 'video:s01');
  assert.equal(item.seconds, 12);
  const quote = buildQuote({ plan, production: emptyProduction(), prices: {}, paymentMode: 'cart', available: { image: true, video: true }, request: { items: ['video:s01'], phases: [] } });
  assert.equal(quote.lines[0].estimateUsd, Math.round(DESIGN_PRICES.videoClipUsd * 12 / 5 * 10000) / 10000);
  assert.equal(quote.lines[0].seconds, 12);
  assert.equal(quote.lines[0].verified, false);

  const id = newProject(plan);
  approvedStill(id, 's01');
  const video = fakeVideo();
  const c = core({ video: video.adapter });
  const q = c.quote(id, { items: ['video:s01'], phases: [] });
  assert.equal(q.totalUsd, 3);
  c.approve(id, { lines: lines(q), totalUsd: q.totalUsd });
  assert.equal(read(id).production.items['video:s01'].attempts[0].seconds, 12);
  // The scene grows after approval: the paid length does not.
  const project = read(id);
  project.planState.plan.scenes[0].durationSec = 20;
  store.put(PROJECTS, id, project);
  await c.tick();
  assert.equal(video.calls.submit.length, 1);
  const job = video.calls.submit[0];
  assert.equal(job.durationSec, 12);
  assert.equal(job.aspectRatio, '9:16');
  assert.equal(job.firstFrame.storagePath, 'cf-test/still-s01.png', 'the approved still is the first frame');
  assert.match(job.prompt, /Locked character looks[\s\S]*ÇAY: Original cute ÇAY cup mascot/);
  const view = c.view(id);
  assert.equal(view.clips.s01.durationSec, 20, 'the inspector shows what a new request would be');
  assert.ok(view.items.find(i => i.id === 'video:s01').attempts[0].fullPrompt.includes('Locked character looks'));
});

test('a clip never starts without an approval, and waits for its approved still', async () => {
  const id = newProject();
  const video = fakeVideo();
  const c = core({ video: video.adapter });
  const q = c.quote(id, { items: ['video:s05'], phases: [] });
  assert.equal(q.lines.length, 1);
  await c.tick();
  assert.equal(video.calls.submit.length, 0, 'quoted is not approved');
  c.approve(id, { lines: lines(q), totalUsd: q.totalUsd });
  await c.tick();
  assert.equal(video.calls.submit.length, 0, 'no approved still yet');
  assert.equal(read(id).production.items['video:s05'].attempts[0].waitReason, 'needs_locked_still');
  approvedStill(id, 's05');
  await c.tick();
  assert.equal(video.calls.submit.length, 1);
  // Over the cap: the clip cart is refused without the extra tick box.
  const capped = newProject(validPlan(), { cap: 1 });
  const big = c.quote(capped, { phases: ['video'] });
  assert.equal(big.lines.length, 3);
  assert.throws(() => c.approve(capped, { lines: lines(big), totalUsd: big.totalUsd }), e => e.code === 'over_budget');
  assert.equal(read(capped).production, undefined);
});

test('video adapter: the Seedance request keeps the clip limits and is sent once per row', async () => {
  const bodies = [];
  const seedance = async (req, res) => {
    assert.equal(req[LOCAL_AUTH], true);
    bodies.push(req.body);
    const row = store.get('generations', req.body.generationId);
    if (row.task_id) return res.status(409).json({ error: 'already has a task' });
    store.put('generations', row.id, { ...row, task_id: 'bs_wiro_seedance-2.5_t1', status: 'processing' });
    return res.status(200).json({ taskId: 'bs_wiro_seedance-2.5_t1' });
  };
  const key = media('cf-test/frame.png', PNG);
  const adapter = createVideoAdapter({ workspace: store, seedance });
  const job = { generationId: 'cf_clip_1', prompt: 'p', aspectRatio: '3:4', durationSec: 13, firstFrame: { storagePath: key }, folderId: null, label: 'x' };
  assert.deepEqual(await adapter.submit(job), { status: 'accepted' });
  assert.deepEqual(await adapter.submit(job), { status: 'accepted' }, 'a row with a task is observed, not sent again');
  assert.equal(bodies[0].duration, 13);
  assert.equal(bodies[0].aspectRatio, '3:4');
  assert.equal(bodies[0].mode, 'image_to_video');
  assert.equal(bodies[0].generateAudio, false);
  assert.equal(bodies[0].videoModel, 'seedance-2.5');
  assert.match(bodies[0].imageUrls[0], /cf-test\/frame\.png$/);
  assert.equal((await adapter.submit({ ...job, generationId: 'cf_clip_2', aspectRatio: '7:3', durationSec: 99 })).status, 'accepted');
  assert.equal(bodies[2].aspectRatio, '9:16');
  assert.equal(bodies[2].duration, 30);
});

test('video adapter: a task the route could not save is saved here; a clip finished elsewhere is still logged once; an unconfirmed Run gives up', async () => {
  const usage = () => store.execute({ table: 'usage_logs', op: 'select', columns: '*' }, true).data ?? [];
  let clock = 1_000;
  // 200 with taskSaved:false: the row has no task id after the paid Run.
  const seedance = async (req, res) => {
    if (req.method === 'GET') return res.status(200).json({ status: 'RUNNING' });
    return res.status(200).json({ taskId: 'bs_wiro_seedance-2.5_t9', wiroTaskId: 't9', endpoint: 'bytedance/seedance', taskSaved: false });
  };
  const key = media('cf-test/frame2.png', PNG);
  const adapter = createVideoAdapter({ workspace: store, seedance, now: () => clock });
  const job = { generationId: 'cf_clip_9', prompt: 'p', aspectRatio: '9:16', durationSec: 5, firstFrame: { storagePath: key }, folderId: null, label: 'x' };
  assert.deepEqual(await adapter.submit(job), { status: 'accepted' });
  const row = store.get('generations', 'cf_clip_9');
  assert.equal(row.task_id, 'bs_wiro_seedance-2.5_t9');
  assert.equal(row.metadata.providerTaskId, 't9');
  assert.equal((await adapter.poll({ generationId: 'cf_clip_9', submittedAt: 0 })).status, 'running', 'polled through its saved task');

  // Completed by the gallery's own resume (no usage row there): the adapter writes the one usage row.
  store.put('generations', 'cf_clip_9', { ...store.get('generations', 'cf_clip_9'), status: 'completed', storage_path: 'u/wiro-video/t9.mp4', metadata: { ...row.metadata, generationCost: { usd: 1.25 } } });
  const done = await adapter.poll({ generationId: 'cf_clip_9', submittedAt: 0 });
  assert.equal(done.status, 'done');
  assert.equal(done.actualUsd, 1.25);
  assert.equal(usage().length, 1);
  assert.equal(usage()[0].estimated_cost, 1.25);
  await adapter.poll({ generationId: 'cf_clip_9', submittedAt: 0 });
  assert.equal(usage().length, 1, 'logged once');

  // No task id ever reached the row: unknown for a while, then failed with an unknown charge.
  store.put('generations', 'cf_clip_10', { id: 'cf_clip_10', user_id: store.user.id, type: 'video', status: 'pending', metadata: {} });
  assert.equal((await adapter.poll({ generationId: 'cf_clip_10', submittedAt: 1_000 })).status, 'unknown');
  clock = 1_000 + UNCONFIRMED_GIVE_UP_MS + 1;
  const gaveUp = await adapter.poll({ generationId: 'cf_clip_10', submittedAt: 1_000 });
  assert.deepEqual([gaveUp.status, gaveUp.charged, gaveUp.code], ['failed', null, 'unconfirmed_timeout']);
});

test('mix model: tracks from the plan, validated changes, clip timing and timeline audio', () => {
  const plan = validPlan();
  const slots = mixSlots(plan);
  assert.deepEqual(slots.filter(s => s.role === 'narration').map(s => [s.id, s.lang]), [['vo-s01', 'tr']]);
  assert.equal(slots.filter(s => s.role === 'sfx').length, 12);
  assert.equal(slots.at(-1).id, 'music');
  assert.equal(trackSettings(slots.at(-1), undefined).duck, true);
  assert.equal(trackSettings(slots[0], { duck: true }).duck, false, 'narration never ducks');

  const library = new Set(['u/content-factory/audio-library/vo.mp3', 'u/content-factory/audio-library/bed.wav', 'u/content-factory/audio-library/hit.m4a']);
  const ok = key => library.has(key);
  let mix = emptyMix();
  mix = applyMixChange(mix, plan, { op: 'source', trackId: 'vo-s01', storagePath: 'u/content-factory/audio-library/vo.mp3' }, { isLibraryFile: ok });
  mix = applyMixChange(mix, plan, { op: 'source', trackId: 'music', storagePath: 'u/content-factory/audio-library/bed.wav', name: 'Bed' }, { isLibraryFile: ok });
  mix = applyMixChange(mix, plan, { op: 'source', trackId: 'sfx-s02-1', storagePath: 'u/content-factory/audio-library/hit.m4a' }, { isLibraryFile: ok });
  mix = applyMixChange(mix, plan, { op: 'track', trackId: 'music', settings: { gain: 0.5, duckLevel: 0.2, offsetSec: 0.5 } });
  mix = applyMixChange(mix, plan, { op: 'track', trackId: 'sfx-s02-1', settings: { offsetSec: -0.25, gain: 1.4 } });
  mix = applyMixChange(mix, plan, { op: 'clip', sceneId: 's01', inSec: 1, outSec: 3 });
  assert.equal(mix.revision, 6);
  const refused = (change, code) => assert.throws(() => applyMixChange(mix, plan, change, { isLibraryFile: ok }), e => e instanceof MixError && e.code === code);
  refused({ op: 'source', trackId: 'music', storagePath: 'other/user/file.mp3' }, 'invalid_source');
  refused({ op: 'source', trackId: 'music', storagePath: 'u/content-factory/audio-library/x.flac' }, 'invalid_source');
  refused({ op: 'track', trackId: 'vo-s01', settings: { duck: true } }, 'invalid_setting');
  refused({ op: 'track', trackId: 'music', settings: { gain: 9 } }, 'invalid_setting');
  refused({ op: 'track', trackId: 'music', settings: { volume: 1 } }, 'invalid_setting');
  refused({ op: 'track', trackId: 'nope', settings: {} }, 'unknown_track');
  refused({ op: 'clip', sceneId: 's02', inSec: 0, outSec: 2 }, 'not_video_scene');
  refused({ op: 'clip', sceneId: 's01', inSec: 2, outSec: 1 }, 'invalid_trim');

  assert.deepEqual(clipTiming(mix.clips.s01, 2, 5), { mediaStartSec: 1, playbackRate: 1, outSec: 3 });
  assert.deepEqual(clipTiming({ inSec: 0, outSec: 4 }, 2, 5), { mediaStartSec: 0, playbackRate: 2, outSec: 4 });
  assert.equal(clipTiming({ inSec: 0, outSec: 5 }, 0.5, 5).playbackRate, 4, 'speed is capped');
  assert.deepEqual(clipTiming(null, 2), { mediaStartSec: 0, playbackRate: 1, outSec: 2 });

  const scenes = { s01: { startSec: 0, durationSec: 2 }, s02: { startSec: 2, durationSec: 2.5 } };
  const { tracks, missing } = audioTracks(plan, mix, { scenes, totalSec: 30, fileOf: key => `/abs/${key.split('/').at(-1)}` });
  const byId = Object.fromEntries(tracks.map(t => [t.id, t]));
  assert.deepEqual(byId['vo-s01'], { id: 'vo-s01', role: 'narration', src: '/abs/vo.mp3', startSec: 0, durationSec: 2, mediaStartSec: 0, gain: 1, fadeInSec: 0, fadeOutSec: 0, loop: false });
  assert.deepEqual(byId.music.duck, { level: 0.2 });
  assert.equal(byId.music.startSec, 0.5);
  assert.equal(byId.music.gain, 0.5);
  assert.equal(byId['sfx-s02-1'].startSec, 1.75);
  assert.ok(missing.includes('sfx-s01-1'), 'a cue without a file is reported, not played');
  // Without narration nothing can duck.
  const quiet = applyMixChange(mix, plan, { op: 'track', trackId: 'vo-s01', settings: { enabled: false } });
  assert.equal(audioTracks(plan, quiet, { scenes, totalSec: 30, fileOf: key => `/abs/${key}` }).tracks.find(t => t.id === 'music').duck, undefined);
});

test('mix route: library listing, a library file for a track, typed errors, nothing paid', async () => {
  const id = newProject();
  const routes = createMixRoutes({ workspace: store }).routes;
  const call = async (method, payload) => {
    let status = 200, body = null;
    const res = { setHeader() {}, status(code) { status = code; return res; }, json(value) { body = value; return res; } };
    await routes['content-factory-mix']({ method, headers: {}, [LOCAL_AUTH]: true, query: method === 'GET' ? payload : {}, body: method === 'POST' ? payload : undefined }, res);
    return { status, body };
  };
  let answer = await call('GET', { projectId: id });
  assert.equal(answer.status, 200);
  // No Wiro keys in tests: generation asks for the key; upload and library stay free.
  assert.equal(answer.body.mix.generation.available, false);
  assert.equal(answer.body.mix.generation.code, 'no_wiro');
  assert.match(answer.body.mix.generation.reason.tr, /Wiro anahtarını ekle/);
  assert.equal(answer.body.mix.voice, 'brian');
  assert.ok(answer.body.mix.voices.includes('sarah'));
  assert.equal(answer.body.mix.library.files.length, 0);
  assert.ok(fs.existsSync(answer.body.mix.library.folder), 'the library folder exists for Finder');
  const key = media(`${libraryPrefix(store)}bed.mp3`, Buffer.from('ID3fake'));
  media(`${libraryPrefix(store)}notes.txt`, Buffer.from('x'));
  answer = await call('GET', { projectId: id });
  assert.deepEqual(answer.body.mix.library.files.map(f => f.name), ['bed.mp3']);
  answer = await call('POST', { projectId: id, change: { op: 'source', trackId: 'music', storagePath: key } });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.mix.tracks.find(t => t.id === 'music').settings.source.name, 'bed.mp3');
  assert.equal(read(id).mix.tracks.music.source.storagePath, key);
  answer = await call('POST', { projectId: id, change: { op: 'source', trackId: 'music', storagePath: 'someone/else/bed.mp3' }, lang: 'en' });
  assert.equal(answer.status, 400);
  assert.equal(answer.body.code, 'invalid_source');
  assert.match(answer.body.messages.tr, /kütüphanede yok/);
  answer = await call('POST', { projectId: id, change: { op: 'track', trackId: 'music', settings: { gain: 1.2 } }, basedOnRevision: 0 });
  assert.equal(answer.status, 409, 'a stale revision is refused');
  assert.equal(answer.body.code, 'conflict');
  answer = await call('GET', { projectId: 'nope' });
  assert.equal(answer.status, 404);
  assert.equal(read(id).production, undefined, 'the sound step never touches the paid production');
});

test('animatic picks up the chosen clip with its trim and the mix tracks', () => {
  const runtime = path.join(dir, 'runtime', 'hyperframe.runtime.iife.js');
  fs.mkdirSync(path.dirname(runtime), { recursive: true });
  fs.writeFileSync(runtime, '/* fake runtime */');
  const id = newProject();
  const clipKey = media('cf-test/clip-s01.mp4', Buffer.from('fake mp4'));
  const project = read(id);
  project.production = { ...emptyProduction(), items: { 'video:s01': { id: 'video:s01', kind: 'video', ref: 's01', locked: false, selected: 1,
    attempts: [{ n: 1, status: STATUS.DONE, seconds: 5, estimateUsd: 1.25, generationId: 'cf_v1', asset: { generationId: 'cf_v1', storagePath: clipKey, mediaType: 'video' } }] } } };
  const voKey = media(`${libraryPrefix(store)}vo.mp3`, Buffer.from('ID3vo'));
  const bedKey = media(`${libraryPrefix(store)}bed.wav`, Buffer.from('RIFFbed'));
  let mix = emptyMix();
  const ok = () => true;
  mix = applyMixChange(mix, project.planState.plan, { op: 'source', trackId: 'vo-s01', storagePath: voKey }, { isLibraryFile: ok });
  mix = applyMixChange(mix, project.planState.plan, { op: 'source', trackId: 'music', storagePath: bedKey }, { isLibraryFile: ok });
  mix = applyMixChange(mix, project.planState.plan, { op: 'clip', sceneId: 's01', inSec: 1, outSec: 3 });
  project.mix = mix;
  store.put(PROJECTS, id, project);

  const clips = selectedClipFiles(store, read(id));
  assert.deepEqual(Object.keys(clips), ['s01']);
  assert.equal(clips.s01.seconds, 5);
  const previews = createPreviewRegistry({ token: () => 'tok0123456789abcdef' });
  const result = composePreviewDraft({ project: read(id), dataDir: dir, runtimeScriptPath: runtime, previews, clips, mix, audioFileOf: key => store.mediaPath(key) });
  assert.equal(result.clipCount, 1);
  assert.equal(result.audioCount, 2);
  const marker = JSON.parse(fs.readFileSync(path.join(dir, 'content-factory', 'previews', id, 'draft', MARKER_FILE), 'utf8'));
  const s01 = marker.timeline.scenes.find(s => s.id === 's01');
  assert.equal(s01.kind, 'video');
  assert.equal(s01.mediaStartSec, 1);
  assert.equal(s01.playbackRate, 1);
  assert.equal(marker.timeline.scenes.find(s => s.id === 's05').kind, 'still', 'a video scene without a clip keeps its still');
  const music = marker.timeline.audio.find(a => a.id === 'music');
  assert.equal(music.role, 'music');
  assert.equal(music.duck.level, 0.35);
  assert.equal(marker.timeline.audio.find(a => a.id === 'vo-s01').durationSec, 2);
  assert.ok(result.cues.some(cue => cue.kind === 'sfx'), 'cues without a file stay listed');
});

test('client helpers mirror the server: trims, file names, blockers and strings', () => {
  for (const [trim, scene, clip] of [[{ inSec: 1, outSec: 3 }, 2, 5], [{ inSec: 0, outSec: 4 }, 2, 5], [null, 2.5, null], [{ inSec: 0.5, outSec: 9 }, 2, 5]]) {
    assert.deepEqual(clientMix.clipTiming(trim, scene, clip), clipTiming(trim, scene, clip));
  }
  assert.equal(clientMix.trimProblem(2, 1, 5), 'order');
  assert.equal(clientMix.trimProblem(0, 6, 5), 'range');
  assert.equal(clientMix.trimProblem(0, null, 5), null);
  assert.match(clientMix.libraryFileName('Boğaz Anons #1.MP3', 1_700_000_000_000), /^Bogaz-Anons-1-[a-z0-9]+\.mp3$/);
  assert.equal(clientMix.libraryFileName('notes.txt', 1), null);
  assert.equal(clientMix.libraryFileName('song.flac', 1), null, 'only formats the local media server plays');
  assert.equal(clientMix.gainDb(1), '0.0 dB');

  const view = { available: { image: true, video: true, audio: false }, wiroConfigured: true, cart: { lines: [] }, items: [
    { id: 'still:s01', kind: 'still', ref: 's01', locked: false, selected: 1, attempts: [{ n: 1, status: 'done', asset: { generationId: 'g1', url: 'u1' } }] },
    { id: 'video:s01', kind: 'video', ref: 's01', locked: false, selected: null, attempts: [] },
  ] };
  assert.equal(videoBlocker(null, false, 0), 'no_plan');
  assert.equal(videoBlocker(view, true, 0), 'no_video_scenes');
  assert.equal(videoBlocker({ ...view, wiroConfigured: false }, true, 1), 'no_wiro');
  assert.equal(videoBlocker({ ...view, available: { ...view.available, video: false } }, true, 1), 'no_video_path');
  assert.equal(videoBlocker(view, true, 1), null, 'an empty clip can be approved');
  assert.deepEqual(firstFrameState(view, 's01'), { ready: false, n: 1, url: 'u1', reason: 'not_approved' });
  assert.equal(firstFrameState(view, 's09').reason, 'no_still');
  assert.equal(clipsKey(view), 's01:-');
  for (const key of Object.keys(MESSAGES.tr).filter(k => k.startsWith('video.') || k.startsWith('audio.'))) {
    assert.ok(MESSAGES.en[key]?.trim(), `EN string for ${key}`);
    assert.ok(MESSAGES.tr[key]?.trim(), `TR string for ${key}`);
  }
});

test('video adapter: a billed-looking failure and a deleted row are "maybe charged"; two builds log a clip once', async () => {
  const usage = () => store.execute({ table: 'usage_logs', op: 'select', columns: '*' }, true).data ?? [];
  let answer = { status: 'FAILED', error: 'Wiro could not generate this video (task t1): boom Wiro does not bill failed tasks.' };
  const seedance = async (req, res) => res.status(200).json(answer);
  const adapter = createVideoAdapter({ workspace: store, seedance });
  const row = id => store.put('generations', id, { id, user_id: store.user.id, type: 'video', status: 'processing', task_id: `bs_wiro_seedance-2.5_${id}`, prompt: 'p', metadata: {} });
  row('cf_f1');
  assert.equal((await adapter.poll({ generationId: 'cf_f1' })).charged, false, 'Wiro bills no failed task');
  answer = { status: 'FAILED', error: 'Wiro task t2 finished without a usable video. Check Wiro usage before generating again.' };
  row('cf_f2');
  assert.equal((await adapter.poll({ generationId: 'cf_f2' })).charged, null, 'a finished task without output may be billed');
  // The row was deleted in the gallery while the clip rendered.
  const gone = await adapter.poll({ generationId: 'cf_deleted' });
  assert.deepEqual([gone.status, gone.charged], ['missing', null]);

  // Two app builds reach SUCCEEDED for the same clip: one usage row.
  answer = { status: 'SUCCEEDED', actualCostUsd: 1.25 };
  row('cf_ok');
  const [a, b] = await Promise.all([adapter.poll({ generationId: 'cf_ok' }), createVideoAdapter({ workspace: store, seedance }).poll({ generationId: 'cf_ok' })]);
  assert.deepEqual([a.status, b.status], ['done', 'done']);
  assert.equal(usage().length, 1);
  assert.equal(store.get('generations', 'cf_ok').metadata.cfUsageLogged, true);
});

test('core: a deleted clip row after the Run counts as maybe charged, not free', async () => {
  const id = newProject();
  approvedStill(id, 's01');
  const video = fakeVideo();
  const core = createGenerationCore({ workspace: store, adapters: { video: video.adapter }, prices: () => ({ imageUsd: null, videoClipUsd: null }), pollMs: 0 });
  const quote = core.quote(id, { items: ['video:s01'] });
  core.approve(id, { lines: quote.lines.map(({ itemId, n }) => ({ itemId, n })), totalUsd: quote.totalUsd });
  await core.tick();
  const attempt = read(id).production.items['video:s01'].attempts[0];
  video.results.set(attempt.generationId, { status: 'missing', charged: null, error: 'deleted' });
  await core.tick();
  const failed = read(id).production.items['video:s01'].attempts[0];
  assert.deepEqual([failed.status, failed.charged], [STATUS.FAILED, null]);
  assert.equal(core.view(id).budget.spentUsd, Math.round((attempt.estimateUsd + 0.063) * 1e4) / 1e4, 'counted at its estimate (plus the approved still)');
});
