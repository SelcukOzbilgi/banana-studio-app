import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalWorkspace } from '../desktop/server/store.mjs';
import { LOCAL_AUTH, setWorkspace } from '../desktop/server/context.mjs';
import { createGenerationCore } from '../desktop/server/contentFactory/generate/core.mjs';
import { AUDIO_JOBS, UNCONFIRMED_GIVE_UP_MS, createAudioAdapter } from '../desktop/server/contentFactory/generate/adapters.mjs';
import { STATUS, budgetView, buildQuote, emptyProduction, normalizeProduction, planItems } from '../desktop/server/contentFactory/generate/model.mjs';
import { FACTORY_AUDIO, PROJECTS, factoryUnitPrices } from '../desktop/server/contentFactory/generate/store.mjs';
import { audioRun, musicPrompt, sfxSeconds, TTS_VOICES } from '../desktop/server/contentFactory/av/audio.mjs';
import { audioTracks } from '../desktop/server/contentFactory/av/mix.mjs';
import { generatedAudioKeys, libraryPrefix, mixFileResolver, mutateMix } from '../desktop/server/contentFactory/av/store.mjs';
import { createMixRoutes } from '../desktop/server/contentFactory/av/routes.mjs';
import { audioBlocker, audioKey, audioToGenerate } from '../src/lib/contentFactory/production.ts';
import { soundProgress } from '../src/lib/contentFactory/mix.ts';
import { validPlan } from './fixtures/content-factory-plan.mjs';

// Fork: Content Factory sound generation on Wiro (TTS, music, SFX). Every Wiro
// answer below is a fake; nothing is sent anywhere and nothing is paid.

let dir, store, clock;
test.beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-cf-audio-')); store = new LocalWorkspace(dir); setWorkspace(store); clock = { t: 1_000_000, now() { return this.t; } }; });
test.afterEach(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const MP3 = Buffer.from('ID3fake-mp3-bytes');
const AUDIO_PRICES = { imageUsd: null, videoClipUsd: null, audio: { ttsUsdPerChar: 0.00008, musicUsd: 0.04, sfxMaxUsd: 0.06 } };

function newProject({ cap = 10, payment = 'cart', outputLang = null } = {}) {
  const created = store.execute({ rpc: 'create_content_factory_project', args: { p_draft: { topic: 'Poyraz vs Lodos', formatId: 'bogaz-duellosu', paymentMode: payment } } }, false);
  assert.equal(created.error, null, created.error?.message);
  const project = created.data;
  store.put(PROJECTS, project.id, { ...project, budgetCapUsd: cap, outputLang, step: 'audio', planState: { formatId: 'bogaz-duellosu', lang: 'tr', plan: validPlan(), planRevision: 1, generation: 1 } });
  return project.id;
}
const read = id => store.get(PROJECTS, id);
const attempts = (id, itemId) => read(id).production?.items?.[itemId]?.attempts ?? [];
const usage = () => store.execute({ table: 'usage_logs', op: 'select', columns: '*' }, true).data ?? [];

/** Fake Wiro: Run answers from `run`, Task/Detail from `tasks` (already parsed); a missing task is a failed status check. */
function fakeWiro() {
  const calls = { run: [], detail: [], fetch: [] };
  const tasks = new Map();
  let run = () => ({ result: true, taskid: `task${calls.run.length}` });
  const client = {
    async post(pathName, body) {
      if (pathName === '/Task/Detail') { calls.detail.push(body.taskid); const task = tasks.get(body.taskid); if (!task) throw new Error('503'); return task; }
      calls.run.push({ path: pathName, body });
      return run(pathName, body);
    },
    parseTask: detail => detail,
    isRateLimit: error => error?.rateLimited === true,
    isRejected: error => error?.rejected === true,
    isOutputUrl: url => url.startsWith('https://cdn1.wiro.ai/'),
    async fetch(url) { calls.fetch.push(url); return new Response(MP3, { headers: { 'content-type': 'audio/mpeg' } }); },
  };
  const succeed = (taskId, extra = {}) => tasks.set(taskId, { state: 'succeeded', status: 'task_postprocess_end', outputs: [{ url: `https://cdn1.wiro.ai/${taskId}.mp3`, contentType: 'audio/mpeg', size: MP3.length }], costUsd: null, ...extra });
  return { calls, tasks, client, succeed, setRun(fn) { run = fn; } };
}
const audioAdapter = (wiro, extra = {}) => createAudioAdapter({ workspace: store, wiro: wiro.client, configured: () => true, now: () => clock.now(), ...extra });
const core = (adapters, extra = {}) => createGenerationCore({ workspace: store, adapters, prices: () => AUDIO_PRICES, pollMs: 0, clock, ...extra });
const approveItems = (c, id, itemIds, extra = {}) => {
  const quote = c.quote(id, { items: itemIds, phases: [] });
  return { quote, approval: c.approve(id, { lines: quote.lines.map(({ itemId, n }) => ({ itemId, n })), totalUsd: quote.totalUsd, ...extra }) };
};

test('audio items, prices and requests: per-character TTS, a 30 s music request, SFX at its unverified upper bound', () => {
  const plan = validPlan();
  const audio = planItems(plan).filter(item => item.kind === 'audio');
  const narration = audio.find(item => item.id === 'audio:vo-s01');
  assert.equal(narration.role, 'narration');
  assert.equal(narration.prompt, 'Boğaz’da bu akşam tek kişi kalacak!');
  assert.equal(narration.chars, narration.prompt.length);
  assert.equal(audio.filter(item => item.role === 'sfx').length, 12);
  assert.equal(audio.find(item => item.id === 'audio:sfx-s02-1').seconds, 3, '2.5 s scene → 3 s cue (rounded up)');
  assert.ok(audio.every(item => /^audio:[A-Za-z0-9_-]{1,80}$/.test(item.id)));
  assert.match(audio.find(item => item.id === 'audio:music').prompt, /^telifsiz taiko trap\. 140 BPM\. .*Instrumental only, no vocals\.$/);

  const quote = buildQuote({ plan, production: emptyProduction(), prices: AUDIO_PRICES, paymentMode: 'cart', capUsd: 10, available: { audio: true }, request: { phases: ['audio'] } });
  const line = id => quote.lines.find(l => l.itemId === id);
  // 35 characters × $0.00008 = $0.0028 (rounded up to $0.0001, never under-quoted).
  assert.equal(narration.chars, 35);
  assert.equal(line('audio:vo-s01').estimateUsd, 0.0028);
  assert.equal(line('audio:vo-s01').verified, true);
  assert.equal(line('audio:music').estimateUsd, 0.04);
  assert.equal(line('audio:sfx-s01-1').estimateUsd, 0.06);
  assert.equal(line('audio:sfx-s01-1').verified, false, 'SFX price rule is unpublished: upper bound, ≈');
  assert.equal(quote.approximate, true);
  assert.equal(quote.totalUsd, Math.round((line('audio:vo-s01').estimateUsd + 0.04 + 12 * 0.06) * 10000) / 10000);
  // Long narration: every character is billed.
  const long = validPlan(); long.scenes[0].narration = 'a'.repeat(1234);
  assert.equal(buildQuote({ plan: long, production: emptyProduction(), prices: AUDIO_PRICES, available: { audio: true }, request: { items: ['audio:vo-s01'], phases: [] } }).lines[0].estimateUsd, 0.0988);

  assert.deepEqual([sfxSeconds(0.2), sfxSeconds(2), sfxSeconds(2.01), sfxSeconds(45), sfxSeconds(null)], [1, 2, 3, 30, 1]);
  assert.equal(audioRun('sfx', { prompt: 'boom', seconds: 99 }, FACTORY_AUDIO).fields.duration, '30');
  assert.deepEqual(audioRun('sfx', { prompt: 'boom', seconds: 0 }, FACTORY_AUDIO), { slug: 'elevenlabs/sound-effects-v3', fields: { prompt: 'boom', duration: '1', outputFormat: 'mp3_44100_128', loop: 'false' } });
  assert.deepEqual(audioRun('narration', { prompt: 'Merhaba [excited]', voice: 'sarah', languageCode: 'tr' }, FACTORY_AUDIO),
    { slug: 'elevenlabs/eleven-v4', fields: { prompt: 'Merhaba [excited]', voice: 'sarah', outputFormat: 'mp3_44100_128', languageCode: 'tr', stability: '0.5' } });
  assert.equal(audioRun('narration', { prompt: 'x', voice: 'nobody' }, FACTORY_AUDIO).fields.voice, 'brian');
  assert.deepEqual(audioRun('music', { prompt: musicPrompt(plan) }, FACTORY_AUDIO).slug, 'google/lyria-3');
  assert.equal(TTS_VOICES.length, 21);
  // Prices live next to the factory unit prices.
  assert.deepEqual(factoryUnitPrices(store).audio, AUDIO_PRICES.audio);
});

test('missing Wiro keys: audio is listed with the add-key reason, never quoted or sent', async () => {
  const id = newProject();
  const wiro = fakeWiro();
  const c = core({ audio: audioAdapter(wiro, { configured: () => false }) });
  const quote = c.quote(id, { phases: ['audio'] });
  assert.equal(quote.lines.length, 0);
  assert.equal(quote.unavailable[0].code, 'no_wiro');
  assert.match(quote.unavailable[0].tr, /Wiro anahtarını ekle/);
  assert.throws(() => c.approve(id, { lines: [{ itemId: 'audio:music', n: 1 }], totalUsd: 0.04 }), e => e.code === 'unavailable');
  await c.tick();
  assert.equal(wiro.calls.run.length, 0);
  assert.equal(c.view(id).available.audio, false);
});

test('submit is idempotent: one Run per attempt across ticks, a lost answer and a restart', async () => {
  const id = newProject({ outputLang: 'en' });
  const wiro = fakeWiro();
  const c = core({ audio: audioAdapter(wiro) });
  mutateMix(store, id, { op: 'voice', voice: 'sarah' });
  // A client prompt never replaces the priced narration text.
  const quote = c.quote(id, { items: ['audio:vo-s01'], phases: [] });
  c.approve(id, { lines: [{ itemId: 'audio:vo-s01', n: 1, prompt: 'x'.repeat(5000) }], totalUsd: quote.totalUsd });
  assert.equal(attempts(id, 'audio:vo-s01')[0].basePrompt, 'Boğaz’da bu akşam tek kişi kalacak!');
  assert.equal(attempts(id, 'audio:vo-s01')[0].voice, 'sarah', 'voice snapshot at approval');
  mutateMix(store, id, { op: 'voice', voice: 'adam' });
  await c.tick(); await c.tick(); await c.tick();
  assert.equal(wiro.calls.run.length, 1);
  assert.equal(wiro.calls.run[0].path, '/Run/elevenlabs/eleven-v4');
  assert.deepEqual(wiro.calls.run[0].body, { prompt: 'Boğaz’da bu akşam tek kişi kalacak!', voice: 'sarah', outputFormat: 'mp3_44100_128', languageCode: 'en', stability: '0.5' });
  assert.equal(attempts(id, 'audio:vo-s01')[0].status, STATUS.RUNNING);
  // A second app build (new adapter and core on the same workspace) never sends it again.
  const again = audioAdapter(wiro);
  const generationId = attempts(id, 'audio:vo-s01')[0].generationId;
  assert.equal((await again.submit({ generationId, slug: 'elevenlabs/eleven-v4', fields: { prompt: 'x' } })).status, 'accepted');
  const c2 = core({ audio: again });
  c2.recover(); await c2.tick();
  assert.equal(wiro.calls.run.length, 1);

  // A Run whose answer never came back (5xx / network) is "unknown": observed, never resent, then given up as maybe charged.
  const id2 = newProject();
  wiro.setRun(() => { throw new Error('socket hang up'); });
  approveItems(c, id2, ['audio:music']);
  await c.tick();
  assert.equal(wiro.calls.run.length, 2);
  assert.equal(attempts(id2, 'audio:music')[0].status, STATUS.UNKNOWN);
  await c.tick(); await c.tick();
  assert.equal(wiro.calls.run.length, 2, 'never sent twice');
  assert.equal(budgetView(normalizeProduction(read(id2).production), 10).inFlightUsd, 0.04, 'unknown counts as in flight');
  clock.t += UNCONFIRMED_GIVE_UP_MS + 1;
  await c.tick();
  const given = attempts(id2, 'audio:music')[0];
  assert.equal(given.status, STATUS.FAILED);
  assert.equal(given.charged, null);
  assert.equal(given.error.code, 'unconfirmed_timeout');
  assert.equal(budgetView(normalizeProduction(read(id2).production), 10).spentUsd, 0.04, 'maybe charged counts as spent');
  assert.equal(wiro.calls.run.length, 2);
  // Retry never sends by itself: a new attempt needs its own approval.
  assert.equal(c.retry(id2, 'audio:music').status, 'needs_approval');
});

test('429 on submit: no task was created, the same attempt waits and is sent again once', async () => {
  const id = newProject();
  const wiro = fakeWiro();
  let busy = true;
  wiro.setRun(() => { if (busy) throw Object.assign(new Error('Too many requests'), { rateLimited: true, rejected: true }); return { result: true, taskid: 'task-after-wait' }; });
  const c = core({ audio: audioAdapter(wiro) });
  approveItems(c, id, ['audio:sfx-s01-1']);
  await c.tick();
  let attempt = attempts(id, 'audio:sfx-s01-1')[0];
  assert.equal(attempt.status, STATUS.QUEUED);
  assert.equal(attempt.waitReason, 'provider_busy');
  assert.equal(attempt.submittedAt, null);
  assert.equal(store.get(AUDIO_JOBS, attempt.generationId), null, 'no record: nothing is waiting on Wiro');
  await c.tick();
  assert.equal(wiro.calls.run.length, 1, 'waits until retryAt');
  busy = false;
  clock.t += 61_000;
  await c.tick();
  attempt = attempts(id, 'audio:sfx-s01-1')[0];
  assert.equal(attempt.status, STATUS.RUNNING);
  assert.equal(wiro.calls.run.length, 2);
  assert.equal(wiro.calls.run[1].body.duration, '2');
  assert.equal(store.get(AUDIO_JOBS, attempt.generationId).taskId, 'task-after-wait');
  // A definite refusal (4xx) fails without a charge.
  wiro.setRun(() => { throw Object.assign(new Error('Wiro rejected the request (400): bad voice.'), { rejected: true }); });
  approveItems(c, id, ['audio:music']);
  await c.tick();
  assert.equal(attempts(id, 'audio:music')[0].status, STATUS.FAILED);
  assert.equal(attempts(id, 'audio:music')[0].charged, false);
});

test('poll states: running, failed (not charged), cancelled, finished without a file (maybe charged); usage row once', async () => {
  const id = newProject();
  const wiro = fakeWiro();
  const c = core({ audio: audioAdapter(wiro) });
  approveItems(c, id, ['audio:vo-s01', 'audio:music', 'audio:sfx-s01-1', 'audio:sfx-s02-1']);
  await c.tick();
  assert.equal(wiro.calls.run.length, 3, 'three audio sends at once (lane limit)');
  const task = itemId => store.get(AUDIO_JOBS, attempts(id, itemId)[0].generationId).taskId;
  // A failed status check (5xx) is not an outcome: still running, and the fourth waits for a free lane.
  await c.tick();
  assert.equal(wiro.calls.run.length, 3);
  // Plan order: the narration and both cues go first, the music bed waits.
  assert.ok(['vo-s01', 'sfx-s01-1', 'sfx-s02-1'].every(ref => attempts(id, `audio:${ref}`)[0].status === STATUS.RUNNING));
  assert.equal(attempts(id, 'audio:music')[0].status, STATUS.QUEUED);
  wiro.tasks.set(task('audio:vo-s01'), { state: 'running', status: 'task_start', outputs: [], costUsd: null });
  wiro.tasks.set(task('audio:sfx-s01-1'), { state: 'failed', status: 'task_postprocess_end', outputs: [], costUsd: null, error: 'model error' });
  wiro.tasks.set(task('audio:sfx-s02-1'), { state: 'cancelled', status: 'task_cancel', outputs: [], costUsd: null });
  await c.tick(); // outcomes recorded; the lanes free up on the next pass
  await c.tick();
  assert.equal(wiro.calls.run.length, 4, 'a lane freed: the music bed is sent');
  assert.equal(wiro.calls.run[3].path, '/Run/google/lyria-3');
  assert.match(wiro.calls.run[3].body.prompt, /Instrumental only, no vocals\.$/);
  wiro.tasks.set(task('audio:music'), { state: 'succeeded', status: 'task_postprocess_end', outputs: [{ url: 'https://evil.example/x.mp3', contentType: 'audio/mpeg', size: 1 }], costUsd: 0.04 });
  await c.tick();
  assert.equal(attempts(id, 'audio:vo-s01')[0].status, STATUS.RUNNING);
  assert.deepEqual([attempts(id, 'audio:sfx-s01-1')[0].status, attempts(id, 'audio:sfx-s01-1')[0].charged], [STATUS.FAILED, false]);
  assert.match(attempts(id, 'audio:sfx-s01-1')[0].error.message, /does not bill failed tasks/);
  assert.deepEqual([attempts(id, 'audio:sfx-s02-1')[0].status, attempts(id, 'audio:sfx-s02-1')[0].charged], [STATUS.FAILED, false]);
  assert.deepEqual([attempts(id, 'audio:music')[0].status, attempts(id, 'audio:music')[0].charged], [STATUS.FAILED, null], 'finished without a usable file: maybe charged');
  assert.equal(wiro.calls.fetch.length, 0, 'only the Wiro CDN is fetched');
  const money = budgetView(normalizeProduction(read(id).production), 10);
  assert.equal(money.spentUsd, 0.04, 'the maybe-charged music counts as spent at its estimate; refused cues count nothing');

  // Success: the file lands in workspace media, the real cost is kept, exactly one usage row.
  wiro.succeed(task('audio:vo-s01'), { costUsd: 0.0028 });
  await c.tick();
  const done = attempts(id, 'audio:vo-s01')[0];
  assert.equal(done.status, STATUS.DONE);
  assert.equal(done.charged, true);
  assert.equal(done.actualUsd, 0.0028);
  assert.equal(done.asset.mediaType, 'audio');
  assert.match(done.asset.storagePath, new RegExp(`^${store.user.id}/content-factory/audio-generated/cf_[0-9a-f]{40}\\.mp3$`));
  assert.deepEqual(fs.readFileSync(store.mediaPath(done.asset.storagePath)), MP3);
  await c.tick(); await audioAdapter(wiro).poll({ generationId: done.generationId }); await audioAdapter(wiro).poll({ generationId: done.generationId });
  const rows = usage();
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].action, rows[0].model, rows[0].estimated_cost, rows[0].image_count], ['generate', 'elevenlabs/eleven-v4', 0.0028, 0]);
  assert.match(rows[0].prompt, /^Content Factory · narration: Boğaz/);
  assert.equal(c.cancel(id, 'audio:vo-s01') instanceof Promise, true);
  assert.deepEqual(await c.cancel(id, 'audio:vo-s01'), { cancelled: false, reason: 'nothing' });
});

test('budget cap: pending and in-flight audio count; over the cap needs an explicit approval', async () => {
  const id = newProject({ cap: 0.5 });
  const wiro = fakeWiro();
  const c = core({ audio: audioAdapter(wiro) }, { limits: { audio: 10 } });
  const cues = [1, 2, 3, 4, 5, 6, 7, 8].map(n => `audio:sfx-s${String(n).padStart(2, '0')}-1`);
  approveItems(c, id, cues); // 8 × $0.06 = $0.48 under a $0.50 cap
  const next = c.quote(id, { items: ['audio:music'], phases: [] });
  assert.equal(next.budget.pendingUsd, 0.48);
  assert.equal(next.budget.exceeds, true, '$0.48 approved + $0.04 crosses $0.50');
  assert.throws(() => c.approve(id, { lines: [{ itemId: 'audio:music', n: 1 }], totalUsd: 0.04 }), e => e.code === 'over_budget' && e.status === 402);
  await c.tick();
  assert.equal(c.quote(id, { items: ['audio:music'], phases: [] }).budget.inFlightUsd, 0.48);
  assert.throws(() => c.approve(id, { lines: [{ itemId: 'audio:music', n: 1 }], totalUsd: 0.04 }), e => e.code === 'over_budget');
  assert.equal(wiro.calls.run.length, 8);
  // Approved over the cap on purpose: it goes.
  c.approve(id, { lines: [{ itemId: 'audio:music', n: 1 }], totalUsd: 0.04, allowOverCap: true });
  await c.tick();
  assert.equal(wiro.calls.run.length, 9);
  // A cap lowered after approval pauses the send instead.
  const id2 = newProject({ cap: 1 });
  approveItems(c, id2, ['audio:music']);
  store.put(PROJECTS, id2, { ...read(id2), budgetCapUsd: 0.5 });
  const record = read(id2);
  record.production.sideCosts = [{ kind: 'gemini_plan', usd: 0.49, approx: false, at: 1, label: 'x' }];
  store.put(PROJECTS, id2, record);
  await c.tick();
  assert.equal(attempts(id2, 'audio:music')[0].status, STATUS.PAUSED);
  assert.equal(wiro.calls.run.length, 9);
});

test('a generated sound plays on its track: mix view, timeline audio, library override and back; delete refused while it runs', async () => {
  const id = newProject();
  const wiro = fakeWiro();
  const c = core({ audio: audioAdapter(wiro) });
  // A library file picked before generating.
  const libKey = `${libraryPrefix(store)}own-voice.mp3`;
  fs.mkdirSync(path.dirname(store.mediaPath(libKey)), { recursive: true }); fs.writeFileSync(store.mediaPath(libKey), MP3);
  mutateMix(store, id, { op: 'source', trackId: 'vo-s01', storagePath: libKey, name: 'own-voice.mp3' });
  approveItems(c, id, ['audio:vo-s01']);
  await c.tick();
  // Sent and running: the episode cannot be deleted.
  const refused = store.execute({ rpc: 'delete_content_factory_project', args: { p_id: id } }, false);
  assert.equal(refused.error?.code, 'CF_BUSY');
  const revision = read(id).mix.revision;
  wiro.succeed(store.get(AUDIO_JOBS, attempts(id, 'audio:vo-s01')[0].generationId).taskId);
  await c.tick();
  const asset = attempts(id, 'audio:vo-s01')[0].asset;
  // The new paid result takes over the track (the earlier pick steps aside).
  assert.equal(read(id).mix.tracks['vo-s01'].source, null);
  assert.equal(read(id).mix.revision, revision + 1);
  assert.deepEqual(generatedAudioKeys(store, read(id)), { 'vo-s01': asset.storagePath });
  const scenes = { s01: { startSec: 0, durationSec: 2 } };
  const fileOf = mixFileResolver(store);
  let sound = audioTracks(read(id).planState.plan, read(id).mix, { scenes, totalSec: 30, fileOf, generated: generatedAudioKeys(store, read(id)) });
  assert.equal(sound.tracks.find(t => t.id === 'vo-s01').src, store.mediaPath(asset.storagePath));
  // Mix view: the generated sound, its URL and the voice list; the rail counts it as ready.
  const routes = createMixRoutes({ workspace: store }).routes;
  let body = null;
  const res = { setHeader() {}, status() { return res; }, json(value) { body = value; return res; } };
  await routes['content-factory-mix']({ method: 'GET', headers: {}, [LOCAL_AUTH]: true, query: { projectId: id } }, res);
  const track = body.mix.tracks.find(t => t.id === 'vo-s01');
  assert.equal(track.generated.n, 1);
  assert.match(track.generated.url, /audio-generated/);
  assert.equal(track.itemId, 'audio:vo-s01');
  assert.equal(soundProgress(body.mix).ready, 1);
  // Picking a library file again overrides it; clearing the pick goes back to the generated sound.
  mutateMix(store, id, { op: 'source', trackId: 'vo-s01', storagePath: libKey, name: 'own-voice.mp3' });
  sound = audioTracks(read(id).planState.plan, read(id).mix, { scenes, totalSec: 30, fileOf, generated: generatedAudioKeys(store, read(id)) });
  assert.equal(sound.tracks.find(t => t.id === 'vo-s01').src, store.mediaPath(libKey));
  mutateMix(store, id, { op: 'clearSource', trackId: 'vo-s01' });
  sound = audioTracks(read(id).planState.plan, read(id).mix, { scenes, totalSec: 30, fileOf, generated: generatedAudioKeys(store, read(id)) });
  assert.equal(sound.tracks.find(t => t.id === 'vo-s01').src, store.mediaPath(asset.storagePath));
  assert.throws(() => mutateMix(store, id, { op: 'voice', voice: 'nobody' }), e => e.code === 'invalid_voice');
  // Finished: delete is allowed again.
  assert.equal(store.execute({ rpc: 'delete_content_factory_project', args: { p_id: id } }, false).error, null);
});

test('Sepet and Adım adım: audio goes through the cart like the other phases; client helpers', async () => {
  const id = newProject();
  const wiro = fakeWiro();
  const c = core({ audio: audioAdapter(wiro) });
  // Sepet: the default cart covers every phase with a path, audio included.
  const cart = c.quote(id);
  assert.ok(cart.lines.some(l => l.phase === 'audio'));
  assert.equal(cart.lines.filter(l => l.phase === 'audio').length, 14);
  // Adım adım: the audio step is its own approval.
  const step = newProject({ payment: 'stepwise' });
  const stepQuote = c.quote(step);
  assert.equal(stepQuote.phase, 'audio', 'without image/video paths the first step with work is audio');
  const one = c.quote(step, { items: ['audio:music'], phases: [] });
  c.approve(step, { lines: [{ itemId: 'audio:music', n: 1 }], totalUsd: one.totalUsd });
  await c.tick();
  assert.equal(wiro.calls.run.length, 1);

  const view = { ...c.view(id), wiroConfigured: true };
  const music = view.items.find(item => item.id === 'audio:music');
  assert.deepEqual(music.quote, { usd: 0.04, verified: true });
  assert.equal(view.items.find(item => item.id === 'audio:sfx-s01-1').quote.verified, false);
  assert.equal(view.unitPrices.audio.models.narration, 'elevenlabs/eleven-v4');
  const all = audioToGenerate(view);
  assert.equal(all.items.length, 14);
  assert.equal(all.approximate, true);
  assert.equal(audioBlocker(view, true), null);
  assert.equal(audioBlocker({ ...view, wiroConfigured: false }, true), 'no_wiro');
  assert.equal(audioBlocker(view, false), 'no_plan');
  assert.match(audioKey(view), /^vo-s01:-\|/);
});
