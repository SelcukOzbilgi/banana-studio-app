import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalWorkspace } from '../desktop/server/store.mjs';
import { LOCAL_AUTH, setWorkspace } from '../desktop/server/context.mjs';
import { createContentFactoryRoutes } from '../desktop/server/contentFactory/routes.mjs';
import { createGenerationCore } from '../desktop/server/contentFactory/generate/core.mjs';
import { createProductionRoutes } from '../desktop/server/contentFactory/generate/routes.mjs';
import { PROJECTS } from '../desktop/server/contentFactory/generate/store.mjs';
import { libraryPrefix } from '../desktop/server/contentFactory/av/store.mjs';
import { createMontageService } from '../desktop/server/contentFactory/montage/service.mjs';
import { gradientPng } from '../desktop/server/contentFactory/previewDraft.mjs';
import { productionActivity, reachedStep, recordProgress } from '../src/lib/contentFactory/steps.ts';
import { approveCritique, validPlan } from './fixtures/content-factory-plan.mjs';

// Fork: headless smoke run of the whole Content Factory flow, step 1 to 7,
// through the real route handlers with fake runners, fake image/video
// adapters, a fake HyperFrames runtime and render. No Wiro, no Gemini, no
// Apify, no claude CLI, no network; everything lives in a temp folder.

let dir, store;
test.beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-cf-flow-')); store = new LocalWorkspace(dir); setWorkspace(store); });
test.afterEach(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const PNG = gradientPng({ width: 4, height: 4, top: '#112233', bottom: '#000000' });
const read = id => store.get(PROJECTS, id);
const rpc = (name, args = {}) => { const result = store.execute({ rpc: name, args }, false); assert.equal(result.error, null, `${name}: ${result.error?.message}`); return result.data; };
const media = (key, bytes) => { fs.mkdirSync(path.dirname(store.mediaPath(key)), { recursive: true }); fs.writeFileSync(store.mediaPath(key), bytes); return key; };

/** Calls one route handler the way the local server does. */
async function call(handler, method, payload) {
  let status = 200, body = null;
  const res = {
    headers: {}, writableEnded: false, destroyed: false,
    setHeader() { return res; }, on() { return res; }, off() { return res; }, end() { return res; },
    status(code) { status = code; return res; }, json(value) { body = value; res.writableEnded = true; return res; },
  };
  await handler({ method, headers: {}, [LOCAL_AUTH]: true, query: method === 'GET' ? payload : {}, body: method === 'POST' ? payload : undefined }, res);
  return { status, body };
}

/** Fake image/video provider: accepts every job; `finishAll` lands a file for each one sent. */
function fakeProvider(kind) {
  const sent = [], results = new Map();
  return {
    sent,
    finishAll() {
      for (const job of sent) {
        if (results.has(job.generationId)) continue;
        const key = media(`cf-flow/${job.generationId}.${kind === 'video' ? 'mp4' : 'png'}`, kind === 'video' ? Buffer.from('fake mp4') : PNG);
        results.set(job.generationId, { status: 'done', asset: { generationId: job.generationId, storagePath: key, mediaType: kind }, actualUsd: kind === 'video' ? 1.1 : 0.05 });
      }
    },
    adapter: {
      async submit(job) { sent.push(job); return { status: 'accepted' }; },
      async poll(job) { return results.get(job.generationId) ?? { status: 'running' }; },
      async cancel() { return { cancelled: false }; },
    },
  };
}

test('smoke: setup → plan → frames → video → audio → montage → done with fake adapters only', async () => {
  // 1 · Kurulum: a draft with the preset style, cart payment and a $10 cap.
  const draft = rpc('create_content_factory_project', { p_draft: { topic: 'Poyraz vs Lodos, köprüde gün batımı düellosu', formatId: 'bogaz-duellosu', paymentMode: 'cart', budgetCapUsd: 10 } });
  assert.equal(draft.step, 'setup');
  const id = draft.id;

  // 2 · Plan: Claude (fake runner) writes the plan, the critic approves it.
  const claudeCalls = [];
  const runClaude = async req => { claudeCalls.push(req.step); return { text: JSON.stringify(req.step === 'critic' ? approveCritique() : validPlan()), usage: { input_tokens: 10, output_tokens: 20 } }; };
  const factory = createContentFactoryRoutes({ workspace: store, runners: () => ({ runClaude, runGemini: async () => { throw new Error('Gemini must not be called'); } }), log: () => {} });
  const started = await call(factory.routes['content-factory-plan'], 'POST', { projectId: id, lang: 'tr' });
  assert.equal(started.status, 202, JSON.stringify(started.body));
  await factory.settled(id);
  let project = read(id);
  assert.ok(project.planState?.plan?.scenes?.length, 'the plan is saved');
  assert.equal(project.step, 'plan');
  assert.ok(claudeCalls.length >= 1);
  const plan = project.planState.plan;
  const videoScenes = plan.scenes.filter(scene => scene.kind === 'video');

  // 3 · Kareler: nothing is sent before the approval; the whole cart is one approval (Sepet).
  const image = fakeProvider('image'), video = fakeProvider('video');
  const core = createGenerationCore({ workspace: store, adapters: { image: image.adapter, video: video.adapter }, prices: () => ({ imageUsd: null, videoClipUsd: null }), pollMs: 0, log: () => {} });
  const production = createProductionRoutes({ core, workspace: store }).routes['content-factory-production'];
  let answer = await call(production, 'GET', { projectId: id });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const cart = answer.body.production.cart;
  assert.equal(cart.lines.filter(line => line.kind === 'video').length, videoScenes.length, 'clips are in the cart');
  await core.tick();
  assert.equal(image.sent.length + video.sent.length, 0, 'no paid call without an approval');
  answer = await call(production, 'POST', { action: 'approve', projectId: id, lines: cart.lines.map(({ itemId, n }) => ({ itemId, n })), totalUsd: cart.totalUsd });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));

  const lockAll = async kind => {
    const view = (await call(production, 'GET', { projectId: id })).body.production;
    for (const item of view.items.filter(item => item.kind === kind)) {
      const locked = await call(production, 'POST', { action: 'lock', projectId: id, itemId: item.id, locked: true });
      assert.equal(locked.status, 200, `${item.id}: ${JSON.stringify(locked.body)}`);
    }
  };
  const drain = async () => { for (let i = 0; i < 12; i += 1) { await core.tick(); image.finishAll(); video.finishAll(); } await core.tick(); };

  await drain();
  const characters = plan.characters.length;
  assert.equal(image.sent.length, characters, 'stills wait for locked character sheets');
  await lockAll('character');
  await drain();
  assert.equal(image.sent.length, characters + plan.scenes.length, 'every scene still is made once');
  assert.equal(video.sent.length, 0, 'clips wait for approved stills');
  project = read(id);
  assert.equal(project.step, 'frames');
  assert.equal(reachedStep(recordProgress(project)), 'video', 'every still → the rail moves to Video');

  // 4 · Video: approving the stills lets the approved clips start from them.
  await lockAll('still');
  await drain();
  assert.equal(video.sent.length, videoScenes.length, 'one clip per video scene, sent once');
  assert.ok(video.sent.every(job => job.durationSec >= 5), 'clips keep the model minimum');
  project = read(id);
  assert.equal(reachedStep(recordProgress(project)), 'audio', 'every clip → the rail moves to Ses');
  assert.deepEqual(productionActivity(project.production), { running: 0, waiting: 0, failed: 0, blocked: 0, focus: null });
  const view = (await call(production, 'GET', { projectId: id })).body.production;
  assert.ok(view.budget.spentUsd > 0 && view.budget.spentUsd <= 10, 'spent stays under the cap');

  // 5 · Ses: free; a library file for the music bed and a trim for the first clip.
  const mixRoute = factory.routes['content-factory-mix'];
  const bed = media(`${libraryPrefix(store)}bed.mp3`, Buffer.from('ID3fake'));
  answer = await call(mixRoute, 'POST', { projectId: id, change: { op: 'source', trackId: 'music', storagePath: bed } });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  answer = await call(mixRoute, 'POST', { projectId: id, change: { op: 'clip', sceneId: videoScenes[0].id, inSec: 0.5, outSec: null } });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));

  // 6 · Montaj: a light edit, then a final render (fake runtime and renderer).
  const runtimeScript = path.join(dir, 'hyperframe.runtime.iife.js');
  fs.writeFileSync(runtimeScript, '/* fake runtime */');
  const renders = [];
  const svc = createMontageService({
    workspace: store, dataDir: path.join(dir, 'data'), exportRoot: path.join(dir, 'exports'), log: () => {},
    runtime: { layout: { runtimeScriptPath: runtimeScript }, status: async () => ({ ready: true, missing: [] }) },
    previews: { register: runId => `/content-factory/preview/${runId}/index.html`, unregister: () => true },
    openImpl: async () => {}, studioCommand: () => ({ command: '/usr/bin/open', args: [], appInstalled: false, appPath: null, downloadUrl: 'https://hyperframes.studio/studio/download' }),
    renderImpl: async options => { renders.push(options); fs.writeFileSync(options.outputPath, Buffer.from('rendered mp4')); return { outputPath: options.outputPath, elapsedMs: 1, bytes: 12, warnings: [] }; },
  });
  const montageRoute = svc.routes['content-factory-montage'];
  let montage = (await call(montageRoute, 'GET', { projectId: id })).body.montage;
  assert.deepEqual(montage.missingMedia, [], 'every scene has its still or clip');
  assert.equal(montage.finalBlocker, null);
  assert.equal(montage.audioTracks.music, 1, 'the Ses music bed is in the montage');
  const clipScene = montage.scenes.find(scene => scene.sceneId === videoScenes[0].id);
  assert.equal(clipScene.kind, 'video');
  assert.equal(clipScene.trimStartSec, 0.5, 'the Video step trim reaches the montage');
  answer = await call(montageRoute, 'POST', { action: 'save', projectId: id, revision: montage.revision, edits: { ...montage.edits, subtitles: false } });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(read(id).step, 'montage');
  answer = await call(montageRoute, 'POST', { action: 'render', projectId: id, quality: 'final' });
  assert.equal(answer.status, 202, JSON.stringify(answer.body));
  await svc.renderSettled(id);
  const assets = fs.readdirSync(path.join(renders[0].projectDir, 'assets'), { recursive: true }).map(String);
  assert.ok(assets.includes(path.join('audio', 'music.mp3')), 'the rendered composition carries the music bed');
  assert.equal(assets.filter(name => name.endsWith('.mp4')).length, videoScenes.length, 'the rendered composition plays the clips');
  const composition = JSON.parse(fs.readFileSync(path.join(renders[0].projectDir, 'cf-composition.json'), 'utf8'));
  assert.ok(JSON.stringify(composition).includes('music'), 'the music track is on the timeline');

  // 7 · Bitti: the final render goes to the gallery episode folder.
  montage = (await call(montageRoute, 'GET', { projectId: id })).body.montage;
  answer = await call(montageRoute, 'POST', { action: 'finish', projectId: id, renderId: montage.renders[0].id });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  project = read(id);
  assert.equal(project.step, 'done');
  const summary = rpc('list_content_factory_projects').find(row => row.id === id);
  assert.equal(summary.step, 'done', 'the works list and launcher see the finished episode');
  assert.deepEqual(summary.activity, { running: 0, waiting: 0, failed: 0, blocked: 0, focus: null });
  const videos = (store.execute({ table: 'generations', op: 'select', columns: '*' }, true).data ?? []).filter(row => row.type === 'video' && row.storage_path === answer.body.final.storagePath);
  assert.equal(videos.length, 1, 'one gallery row for the finished episode');
});
