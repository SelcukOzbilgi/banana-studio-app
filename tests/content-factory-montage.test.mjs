import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { LocalWorkspace } from '../desktop/server/store.mjs';
import { LOCAL_AUTH, setWorkspace } from '../desktop/server/context.mjs';
import { PROJECTS } from '../desktop/server/contentFactory/generate/store.mjs';
import { gradientPng } from '../desktop/server/contentFactory/previewDraft.mjs';
import { MOTION_NAMES, TRANSITION_NAMES, TEXT_POSITION_NAMES } from '../desktop/server/contentFactory/hyperframes/presets.mjs';
import { validateTimeline } from '../desktop/server/contentFactory/hyperframes/timeline.mjs';
import { CHROME_HEADLESS_SHELL_VERSION } from '../desktop/server/contentFactory/hyperframes/render.mjs';
import { buildMontageTimeline, clipSeconds, describeMontage } from '../desktop/server/contentFactory/montage/timeline.mjs';
import { createMontageService, estimateGeminiCritiqueUsd, parseCritique } from '../desktop/server/contentFactory/montage/service.mjs';
import { normalizeMontage, saveEdits } from '../desktop/server/contentFactory/montage/store.mjs';
import {
  MONTAGE_MOTIONS, MONTAGE_TRANSITIONS, TEXT_POSITIONS, emptyMontageEdits, moveScene, orderedSceneIds, sanitizeMontageEdits, setSceneEdit,
} from '../src/lib/contentFactory/montage.ts';
import { validPlan } from './fixtures/content-factory-plan.mjs';

// Fork: Content Factory step 6 Montaj and step 7 Bitti. Fake renderer, fake
// runners, fake `open`; no provider call, no app data. One optional real render
// of a placeholder timeline runs only when Chrome and ffmpeg already exist.

let dir, store;
test.beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'banana-cf-montage-'))); store = new LocalWorkspace(path.join(dir, 'data')); setWorkspace(store); });
test.afterEach(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const PNG = gradientPng({ width: 8, height: 8, top: '#223344', bottom: '#000000' });
const SCENES = validPlan().scenes.map(s => s.id);

function newProject({ stills = [], clips = [], lockedSheets = [] } = {}) {
  const created = store.execute({ rpc: 'create_content_factory_project', args: { p_draft: { topic: 'Poyraz vs Lodos', formatId: 'bogaz-duellosu' } } }, false);
  assert.equal(created.error, null, created.error?.message);
  const project = created.data;
  const items = {};
  const done = (kind, ref, ext, bytes) => {
    const key = `cf-test/${kind}-${ref}.${ext}`;
    fs.mkdirSync(path.dirname(store.mediaPath(key)), { recursive: true });
    fs.writeFileSync(store.mediaPath(key), bytes);
    const prefix = kind === 'character' ? 'char' : kind;
    items[`${prefix}:${ref}`] = { id: `${prefix}:${ref}`, kind, ref, locked: true, selected: 1, attempts: [{ n: 1, status: 'done', approvalId: 'a1', estimateUsd: kind === 'video' ? 1.25 : 0.063, actualUsd: kind === 'video' ? 1.1 : 0.05, charged: true, planGeneration: 1, asset: { generationId: `g-${ref}`, storagePath: key, mediaType: kind === 'video' ? 'video' : 'image' } }] };
  };
  for (const id of stills) done('still', id, 'png', PNG);
  for (const id of clips) done('video', id, 'mp4', Buffer.from('fake mp4'));
  for (const id of lockedSheets) done('character', id, 'png', PNG);
  store.put(PROJECTS, project.id, { ...project, step: 'frames', planState: { formatId: 'bogaz-duellosu', lang: 'tr', plan: validPlan(), planRevision: 1, generation: 1, run: { provider: 'claude' } }, production: { version: 1, revision: 1, items, approvals: [], folder: null } });
  return project.id;
}
const read = id => store.get(PROJECTS, id);

function fakeRuntime({ ready = true } = {}) {
  const script = path.join(dir, 'hyperframe.runtime.iife.js');
  fs.writeFileSync(script, '/* fake hyperframes runtime */');
  return {
    layout: { cliPath: path.join(dir, 'cli.mjs'), home: path.join(dir, 'home'), runtimeScriptPath: script },
    status: async () => ready
      ? { ready: true, missing: [], chrome: { path: '/bin/sh' }, ffmpeg: { path: '/bin/sh' }, ffprobe: { path: '/bin/sh' } }
      : { ready: false, missing: ['chrome'], chrome: { path: null }, ffmpeg: { path: null }, ffprobe: { path: null } },
  };
}
/** Fake renderProject: records the call, reports progress, writes a tiny MP4; `hold` waits for abort. */
function fakeRender({ hold = false, fail = null } = {}) {
  const calls = [];
  const impl = async options => {
    calls.push(options);
    options.onProgress?.({ stage: 'capture', pct: 40 });
    if (hold) await new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('Render cancelled.'), { code: 'cancelled' })), { once: true }));
    if (fail) throw Object.assign(new Error('boom'), { code: fail });
    fs.writeFileSync(options.outputPath, Buffer.from('rendered mp4'));
    return { outputPath: options.outputPath, elapsedMs: 5, bytes: 12, warnings: [] };
  };
  return { calls, impl };
}
const fakeStudio = ({ installed = true } = {}) => (projectDir) => ({ command: '/usr/bin/open', args: ['-b', 'dev.hyperframes.desktop', projectDir], appInstalled: installed, appPath: installed ? '/Applications/HyperFrames.app' : null, downloadUrl: 'https://hyperframes.studio/studio/download' });

function service(extra = {}) {
  const opened = [];
  const registered = [];
  const svc = createMontageService({
    workspace: store, dataDir: path.join(dir, 'data'), runtime: fakeRuntime(), exportRoot: path.join(dir, 'exports'),
    previews: { register: (runId, folder) => { registered.push({ runId, folder }); return `/content-factory/preview/${runId}-x/index.html`; }, unregister: () => true },
    openImpl: async (command, args) => { opened.push([command, ...args]); },
    studioCommand: fakeStudio(), log: () => {}, ...extra,
  });
  return { svc, opened, registered };
}
async function call(svc, method, payload) {
  let status = 200, body = null;
  const req = method === 'GET' ? { method, headers: {}, query: payload, [LOCAL_AUTH]: true } : { method, headers: {}, body: payload, query: {}, [LOCAL_AUTH]: true };
  const res = { setHeader() { return res; }, status(code) { status = code; return res; }, json(value) { body = value; return res; }, end() { return res; } };
  await svc.routes['content-factory-montage'](req, res);
  return { status, body };
}

test('shared edit rules: lists match the presets, numbers are clamped, unknown keys and scenes refused', () => {
  assert.deepEqual([...MONTAGE_MOTIONS], [...MOTION_NAMES]);
  assert.deepEqual([...MONTAGE_TRANSITIONS], [...TRANSITION_NAMES]);
  assert.deepEqual([...TEXT_POSITIONS], [...TEXT_POSITION_NAMES]);
  const ok = sanitizeMontageEdits({ order: ['s02', 's01'], scenes: { s01: { durationSec: 99, motion: 'shake', caption: { text: '  HEY \n you ', position: 'top' }, subtitle: { text: '', position: 'bottom' } } }, volumes: { music: 5 } }, SCENES);
  assert.equal(ok.ok, true);
  assert.equal(ok.edits.scenes.s01.durationSec, 15);
  assert.deepEqual(ok.edits.scenes.s01.caption, { text: 'HEY you', position: 'top' });
  assert.equal(ok.edits.scenes.s01.subtitle, null, 'an emptied text is a removed text');
  assert.equal(ok.edits.volumes.music, 2);
  assert.equal(sanitizeMontageEdits({ scenes: { s99: { durationSec: 2 } } }, SCENES).ok, false);
  assert.equal(sanitizeMontageEdits({ scenes: { s01: { src: '/etc/passwd' } } }, SCENES).ok, false);
  assert.equal(sanitizeMontageEdits({ order: ['s01', 's01'] }, SCENES).ok, false);
  assert.equal(sanitizeMontageEdits({ volumes: { clip: 1 } }, SCENES).ok, false);
  let edits = moveScene(emptyMontageEdits(), SCENES, 's03', -1);
  assert.deepEqual(orderedSceneIds(edits, SCENES).slice(0, 4), ['s01', 's03', 's02', 's04']);
  edits = setSceneEdit(edits, 's03', { motion: 'shake' });
  edits = setSceneEdit(edits, 's03', { motion: undefined });
  assert.equal(edits.scenes.s03, undefined, 'clearing the last field drops the scene edit');
});

test('montage timeline: order, trims, motion, transition, texts, volumes; valid for HyperFrames', () => {
  const plan = validPlan();
  const media = Object.fromEntries(plan.scenes.map(s => [s.id, { still: `/m/${s.id}.png` }]));
  media.s01.video = '/m/s01-clip.mp4';
  let edits = emptyMontageEdits();
  edits = moveScene(edits, SCENES, 's02', -1);
  edits = setSceneEdit(edits, 's01', { durationSec: 3, trimStartSec: 3.5 });
  edits = setSceneEdit(edits, 's03', { motion: 'parallax', transition: 'flash', caption: { text: 'YENİ YAZI', position: 'center' } });
  edits = setSceneEdit(edits, 's01', { motion: 'parallax' });
  edits = { ...edits, subtitles: false, volumes: { narration: 1, music: 0.5, sfx: 0 } };
  const built = buildMontageTimeline(plan, edits, { media, audio: { music: '/m/music.mp3' } });
  const [first, second, third] = built.timeline.scenes;
  assert.equal(first.id, 's02');
  assert.equal(second.id, 's01');
  assert.equal(second.kind, 'video');
  assert.equal(second.startSec, 2.5, 'start times are laid back to back after the reorder');
  // The clip is clipSeconds(2) = 5 s long (the clip request's 5 s minimum): trim 3.5 leaves 1.5 s.
  assert.equal(clipSeconds(2), 5);
  assert.equal(second.mediaStartSec, 3.5);
  assert.equal(second.durationSec, 1.5);
  assert.ok(built.warnings.some(w => w.code === 'trim_clamped' && w.sceneId === 's01'));
  assert.ok(built.warnings.some(w => w.code === 'motion_kind' && w.sceneId === 's01'), 'parallax is still-only');
  assert.equal(second.motion, 'none');
  assert.equal(third.id, 's03');
  assert.equal(third.motion, 'parallax');
  assert.equal(third.transition, 'flash');
  assert.deepEqual({ text: third.caption.text, position: third.caption.position }, { text: 'YENİ YAZI', position: 'center' });
  assert.ok(built.timeline.scenes.every(s => !s.subtitle), 'subtitles switched off');
  assert.equal(built.timeline.audio.find(a => a.role === 'music').gain, 0.5);
  assert.equal(built.timeline.durationSec, Math.round(built.timeline.scenes.reduce((t, s) => t + s.durationSec, 0) * 1000) / 1000);
  const checked = validateTimeline(built.timeline);
  assert.equal(checked.ok, true, JSON.stringify(checked.errors));
  assert.match(describeMontage(plan, built, 'tr'), /s02 0–2\.5s/);
});

test('montage timeline: the Video step trim, the approved clip length and the Ses tracks carry over', () => {
  const plan = validPlan();
  const media = Object.fromEntries(plan.scenes.map(s => [s.id, { still: `/m/${s.id}.png` }]));
  media.s01 = { ...media.s01, video: '/m/s01-clip.mp4', clipSec: 8 };
  const mix = {
    version: 1, revision: 3, clips: { s01: { inSec: 1, outSec: 5 } },
    tracks: {
      'vo-s01': { source: { storagePath: 'u/content-factory/audio-library/vo.mp3', name: 'vo.mp3' } },
      'sfx-s02-1': { source: { storagePath: 'u/content-factory/audio-library/hit.wav', name: 'hit.wav' } },
      music: { source: { storagePath: 'u/content-factory/audio-library/bed.m4a', name: 'bed.m4a' }, gain: 0.6 },
    },
  };
  const audioFiles = {
    'u/content-factory/audio-library/vo.mp3': '/m/audio-vo.mp3',
    'u/content-factory/audio-library/hit.wav': '/m/audio-hit.wav',
    'u/content-factory/audio-library/bed.m4a': '/m/audio-bed.m4a',
  };
  let edits = emptyMontageEdits();
  edits = { ...edits, volumes: { ...edits.volumes, music: 0.4 } };
  const built = buildMontageTimeline(plan, edits, { media, mix, audioFiles });
  const clip = built.timeline.scenes.find(s => s.id === 's01');
  assert.equal(clip.mediaStartSec, 1, 'the Video step trim is the default trim');
  assert.equal(clip.playbackRate, 2, '[1, 5] fills the 2 s scene at 2x');
  assert.equal(built.scenes.find(s => s.sceneId === 's01').clipSec, 8, 'the approved clip length wins over the estimate');
  const roles = Object.fromEntries(built.timeline.audio.map(track => [track.id, track]));
  assert.equal(roles['vo-s01'].src, '/m/audio-vo.mp3');
  assert.equal(roles['sfx-s02-1'].startSec, built.timeline.scenes.find(s => s.id === 's02').startSec);
  assert.equal(roles.music.gain, 0.3, 'music 0.6 from Ses x slider 0.4 / default 0.8');
  assert.deepEqual(built.audioTracks, { narration: 1, music: 1, sfx: 1 });
  assert.ok(!built.cues.some(cue => cue.kind === 'sfx' && cue.sceneId === 's02'), 'a voiced cue is not listed as a cue');
  // A montage trim of its own replaces the Video step trim.
  const own = buildMontageTimeline(plan, setSceneEdit(emptyMontageEdits(), 's01', { trimStartSec: 0.5 }), { media, mix, audioFiles });
  const ownClip = own.timeline.scenes.find(s => s.id === 's01');
  assert.equal(ownClip.mediaStartSec, 0.5);
  assert.equal(ownClip.playbackRate, undefined);
  const checked = validateTimeline(built.timeline);
  assert.equal(checked.ok, true, JSON.stringify(checked.errors));
});

test('view, save with revision, preview with placeholders, final render blocked by missing frames', async () => {
  const id = newProject({ stills: SCENES.slice(0, 10) });
  const { svc, registered } = service();
  let answer = await call(svc, 'GET', { projectId: id });
  assert.equal(answer.status, 200);
  const view = answer.body.montage;
  assert.equal(view.scenes.length, 12);
  assert.deepEqual(view.missingMedia, ['s11', 's12']);
  assert.equal(view.finalBlocker, 'missing_media');
  assert.ok(view.scenes[0].thumbUrl);
  assert.equal(view.scenes[11].hasMedia, false);

  const edits = setSceneEdit(view.edits, 's02', { durationSec: 4 });
  answer = await call(svc, 'POST', { action: 'save', projectId: id, edits, revision: view.revision });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.montage.scenes[1].durationSec, 4);
  assert.equal(read(id).step, 'montage');
  // A save on an old revision is refused.
  answer = await call(svc, 'POST', { action: 'save', projectId: id, edits, revision: view.revision });
  assert.equal(answer.status, 409);
  assert.equal(answer.body.code, 'conflict');
  assert.throws(() => saveEdits(store, id, { scenes: { s01: { nope: 1 } } }, 1), /invalid/);

  answer = await call(svc, 'POST', { action: 'preview', projectId: id });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.preview.placeholders, 2);
  const html = fs.readFileSync(path.join(registered[0].folder, 'index.html'), 'utf8');
  assert.match(html, /S11 · vuruş 11/, 'placeholder scenes carry their beat label');

  answer = await call(svc, 'POST', { action: 'render', projectId: id, quality: 'final' });
  assert.equal(answer.status, 409);
  assert.equal(answer.body.code, 'missing_media');
  assert.deepEqual(answer.body.detail, ['s11', 's12']);
});

test('render: final quality high with no GPU, progress, record kept; cancel stops; runtime missing refused', async () => {
  const id = newProject({ stills: SCENES });
  const render = fakeRender();
  const { svc } = service({ renderImpl: render.impl });
  let answer = await call(svc, 'POST', { action: 'render', projectId: id, quality: 'final' });
  assert.equal(answer.status, 202, JSON.stringify(answer.body));
  await svc.renderSettled(id);
  const options = render.calls[0];
  assert.equal(options.quality, 'high');
  assert.equal(options.gpu, false);
  assert.equal(options.width, 1080); assert.equal(options.height, 1920);
  assert.ok(fs.existsSync(path.join(options.projectDir, 'index.html')));
  answer = await call(svc, 'GET', { projectId: id });
  assert.equal(answer.body.montage.job.state, 'done');
  assert.equal(answer.body.montage.renders[0].quality, 'final');
  assert.equal(answer.body.montage.renders[0].placeholders, 0);

  const held = fakeRender({ hold: true });
  const second = service({ renderImpl: held.impl });
  answer = await call(second.svc, 'POST', { action: 'render', projectId: id, quality: 'draft' });
  assert.equal(answer.status, 202);
  assert.equal(held.calls[0].quality, 'draft');
  answer = await call(second.svc, 'POST', { action: 'render', projectId: id, quality: 'draft' });
  assert.equal(answer.body.code, 'rendering');
  answer = await call(second.svc, 'POST', { action: 'cancel', projectId: id });
  assert.equal(answer.body.cancelled, true);
  await second.svc.renderSettled(id);
  answer = await call(second.svc, 'GET', { projectId: id });
  assert.equal(answer.body.montage.job.state, 'cancelled');
  assert.equal(answer.body.montage.renders.length, 1, 'a cancelled render records nothing');

  const missing = createMontageService({ workspace: store, dataDir: path.join(dir, 'data'), runtime: fakeRuntime({ ready: false }), renderImpl: render.impl, studioCommand: fakeStudio(), log: () => {} });
  answer = await call(missing, 'POST', { action: 'render', projectId: id, quality: 'draft' });
  assert.equal(answer.status, 409);
  assert.equal(answer.body.code, 'runtime_missing');
  assert.equal(render.calls.length, 1);
});

test('studio: composes once, opens with open -b, notices edits and renders the edited copy', async () => {
  const id = newProject({ stills: SCENES });
  const render = fakeRender();
  const { svc, opened } = service({ renderImpl: render.impl });
  let answer = await call(svc, 'POST', { action: 'studio', projectId: id });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(opened[0][0], '/usr/bin/open');
  assert.equal(opened[0][1], '-b');
  const studioDir = opened[0][3];
  assert.equal(answer.body.montage.studio.edited, false);
  fs.appendFileSync(path.join(studioDir, 'index.html'), '\n<!-- retouched in Studio -->');
  answer = await call(svc, 'GET', { projectId: id });
  assert.equal(answer.body.montage.studio.edited, true);
  await call(svc, 'POST', { action: 'studio', projectId: id });
  assert.match(fs.readFileSync(path.join(studioDir, 'index.html'), 'utf8'), /retouched/, 'reopening keeps the retouch');
  answer = await call(svc, 'POST', { action: 'render', projectId: id, quality: 'final', source: 'studio' });
  assert.equal(answer.status, 202);
  await svc.renderSettled(id);
  assert.equal(render.calls[0].projectDir, studioDir);
  const notInstalled = service({ studioCommand: fakeStudio({ installed: false }) });
  answer = await call(notInstalled.svc, 'POST', { action: 'studio', projectId: id });
  assert.equal(answer.body.code, 'studio_missing');
  assert.equal(answer.body.detail.downloadUrl, 'https://hyperframes.studio/studio/download');
  assert.equal(notInstalled.opened.length, 0);
});

test('critic: Claude runs on the button, Gemini only with the shown estimate; usage logged', async () => {
  const id = newProject({ stills: SCENES });
  const calls = [];
  const answerText = JSON.stringify({ summary: 'Tempo iyi.', findings: [{ sceneId: 's06', severity: 'medium', note: 'Kısa.', suggestion: '0,3 sn uzat.' }, { sceneId: 'zz', severity: 'odd', note: 'Genel.', suggestion: '—' }] });
  const runners = () => ({
    runClaude: async request => { calls.push(['claude', request]); return { text: answerText, usage: null }; },
    runGemini: async request => { calls.push(['gemini', request]); return { text: answerText, usage: { promptTokenCount: 1000, candidatesTokenCount: 500 } }; },
  });
  const { svc } = service({ runners, env: { GEMINI_API_KEY: 'set' } });
  let answer = await call(svc, 'POST', { action: 'critique', projectId: id, provider: 'claude' });
  assert.equal(answer.status, 202);
  await svc.critiqueSettled(id);
  answer = await call(svc, 'GET', { projectId: id });
  const critique = answer.body.montage.critique;
  assert.equal(critique.provider, 'claude');
  assert.equal(critique.costUsd, 0);
  assert.equal(critique.findings[0].sceneId, 's06');
  assert.equal(critique.findings[1].sceneId, null);
  assert.equal(critique.findings[1].severity, 'low');
  assert.match(calls[0][1].user, /s01 0–2s/);

  const estimate = answer.body.montage.critic.geminiEstimateUsd;
  assert.ok(estimate >= 0.01);
  answer = await call(svc, 'POST', { action: 'critique', projectId: id, provider: 'gemini' });
  assert.equal(answer.status, 409);
  assert.equal(answer.body.code, 'confirm_cost');
  assert.equal(answer.body.detail.estimateUsd, estimate);
  assert.equal(calls.length, 1, 'no Gemini call without the confirmed estimate');
  answer = await call(svc, 'POST', { action: 'critique', projectId: id, provider: 'gemini', confirmUsd: estimate });
  assert.equal(answer.status, 202);
  await svc.critiqueSettled(id);
  assert.equal(calls[1][0], 'gemini');
  const logs = store.all('usage_logs');
  assert.equal(logs.length, 2);
  assert.equal(logs.find(l => /claude/.test(l.model)).estimated_cost, 0);
  const paid = logs.find(l => /gemini/.test(l.model)).estimated_cost;
  assert.ok(paid > 0 && paid < estimate);
  assert.equal(calls[1][1].maxOutputTokens, 8192, 'the Gemini critic is capped at the output its estimate counts');
  // The paid critique is spent money of the episode: the next cap check and Bitti count it.
  assert.deepEqual(store.get(PROJECTS, id).production.sideCosts.map(e => [e.kind, e.usd]), [['gemini_montage_critic', Math.round(paid * 1e4) / 1e4]]);
  // A cap the episode's spend already fills: the paid critique is refused before any call.
  store.put(PROJECTS, id, { ...store.get(PROJECTS, id), budgetCapUsd: 0.01 });
  answer = await call(svc, 'POST', { action: 'critique', projectId: id, provider: 'gemini', confirmUsd: estimate });
  assert.equal(answer.status, 402);
  assert.equal(answer.body.code, 'over_budget');
  assert.equal(calls.length, 2, 'no Gemini call over the cap');
  // 1000 prompt tokens + the 8192-token output cap at the intro price, rounded up to a cent.
  assert.equal(estimateGeminiCritiqueUsd(4000, Date.UTC(2026, 9, 31)), Math.ceil((1000 * 0.75 + 8192 * 3.75) / 1e6 * 100) / 100);
  assert.equal(parseCritique('not json', SCENES), null);
});

test('Bitti: final MP4 into the gallery episode folder, summary, Finder; new episode carries locked sheets; duplicate; export', async () => {
  const id = newProject({ stills: SCENES, clips: ['s01'], lockedSheets: ['char_poyraz', 'char_lodos'] });
  const render = fakeRender();
  const { svc, opened } = service({ renderImpl: render.impl });
  await call(svc, 'POST', { action: 'render', projectId: id, quality: 'draft' });
  await svc.renderSettled(id);
  let view = (await call(svc, 'GET', { projectId: id })).body.montage;
  let answer = await call(svc, 'POST', { action: 'finish', projectId: id, renderId: view.renders[0].id });
  assert.equal(answer.body.code, 'not_final', 'a draft render never goes to the gallery');
  await call(svc, 'POST', { action: 'render', projectId: id, quality: 'final' });
  await svc.renderSettled(id);
  view = (await call(svc, 'GET', { projectId: id })).body.montage;
  answer = await call(svc, 'POST', { action: 'finish', projectId: id, renderId: view.renders[0].id });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const final = answer.body.final;
  const row = store.get('generations', final.galleryId);
  assert.equal(row.type, 'video');
  assert.equal(row.status, 'completed');
  assert.equal(row.folder_id, final.folder.episodeFolderId);
  assert.ok(fs.existsSync(store.mediaPath(row.storage_path)));
  assert.equal(store.get('folders', final.folder.episodeFolderId).parent_id, final.folder.seriesFolderId);
  assert.equal(read(id).step, 'done');
  assert.equal(final.sceneCount, 12);
  assert.equal(final.stillCount, 12);
  assert.equal(final.clipCount, 1);
  assert.equal(final.actualUsd, Math.round((12 * 0.05 + 2 * 0.05 + 1.1) * 10000) / 10000);
  assert.equal(final.estimateUsd, Math.round((15 * 0.063 + 3 * 1.25) * 10000) / 10000);
  assert.equal(final.estimateApprox, true);
  assert.match(final.providers.render, /HyperFrames 0\.8\.221/);
  assert.match(final.providers.plan, /Claude/);
  // Saving twice keeps one gallery row.
  await call(svc, 'POST', { action: 'finish', projectId: id, renderId: view.renders[0].id });
  assert.equal(store.all('generations').filter(g => g.metadata?.kind === 'montage').length, 1);

  answer = await call(svc, 'POST', { action: 'reveal', projectId: id });
  assert.equal(answer.status, 200);
  assert.deepEqual(opened.at(-1).slice(0, 2), ['/usr/bin/open', '-R']);

  answer = await call(svc, 'POST', { action: 'new_episode', projectId: id, topic: '' });
  assert.equal(answer.body.code, 'empty_topic');
  answer = await call(svc, 'POST', { action: 'new_episode', projectId: id, topic: 'Rövanş' });
  assert.equal(answer.status, 201, JSON.stringify(answer.body));
  const next = read(answer.body.project.id);
  assert.equal(next.seriesId, read(id).seriesId);
  assert.equal(next.episodeNumber, 2);
  assert.deepEqual(Object.keys(next.production.items).sort(), ['char:char_lodos', 'char:char_poyraz']);
  const carried = next.production.items['char:char_poyraz'];
  assert.equal(carried.locked, true);
  assert.equal(carried.attempts[0].actualUsd, 0, 'a carried sheet costs nothing again');
  assert.equal(carried.attempts[0].carriedFrom.projectId, id);

  answer = await call(svc, 'POST', { action: 'duplicate', projectId: id });
  assert.equal(answer.status, 201);
  const copy = read(answer.body.project.id);
  assert.equal(copy.episodeNumber, 3);
  assert.equal(copy.topic, 'Poyraz vs Lodos');
  assert.ok(copy.planState.plan);
  assert.equal(Object.keys(copy.production.items).filter(k => k.startsWith('still:')).length, 12);
  assert.equal(copy.montage.final, null);

  answer = await call(svc, 'POST', { action: 'export', projectId: id });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const out = answer.body.export.path;
  assert.ok(out.startsWith(path.join(dir, 'exports')));
  for (const file of ['plan.json', 'montage.json', 'video.mp4', 'hyperframes/index.html', 'media']) assert.ok(fs.existsSync(path.join(out, file)), file);
  assert.deepEqual(opened.at(-1), ['/usr/bin/open', '-R', out]);
});

test('deleting an episode removes its montage folder', async () => {
  const id = newProject({ stills: SCENES });
  const { svc } = service();
  await call(svc, 'GET', { projectId: id });
  const base = path.join(dir, 'data', 'content-factory', 'montage', id);
  assert.ok(fs.existsSync(base));
  store.execute({ rpc: 'delete_content_factory_project', args: { p_id: id } }, false);
  assert.equal(fs.existsSync(base), false);
});

// One real, free, offline render of a placeholder montage with the pinned CLI.
// Runs only when the HyperFrames Chrome and ffmpeg are already on this Mac;
// nothing is downloaded, HOME is a temp folder, and the Chrome is only read.
const require = createRequire(import.meta.url);
const cliDir = (() => { try { return path.dirname(require.resolve('hyperframes/package.json')); } catch { return null; } })();
const chrome = path.join(os.homedir(), '.cache', 'hyperframes', 'chrome', 'chrome-headless-shell', `mac_arm-${CHROME_HEADLESS_SHELL_VERSION}`, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell');
const ffmpeg = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(file => fs.existsSync(file));
const realRender = process.platform === 'darwin' && process.arch === 'arm64' && cliDir && fs.existsSync(chrome) && ffmpeg;

test('real local render of a placeholder montage (skipped without Chrome/ffmpeg)', { skip: realRender ? false : 'HyperFrames Chrome or ffmpeg not present', timeout: 240_000 }, async () => {
  const id = newProject();
  const plan = validPlan();
  // Three short scenes keep it quick.
  store.put(PROJECTS, id, { ...read(id), planState: { ...read(id).planState, plan: { ...plan, durationSec: 3, scenes: plan.scenes.slice(0, 3).map(s => ({ ...s, durationSec: 1 })) } } });
  const home = path.join(dir, 'home'); fs.mkdirSync(home);
  const runtime = {
    layout: { cliPath: path.join(cliDir, 'bin', 'hyperframes.mjs'), home, runtimeScriptPath: path.join(cliDir, 'dist', 'hyperframe.runtime.iife.js') },
    status: async () => ({ ready: true, missing: [], chrome: { path: chrome }, ffmpeg: { path: ffmpeg }, ffprobe: { path: path.join(path.dirname(ffmpeg), 'ffprobe') } }),
  };
  const svc = createMontageService({ workspace: store, dataDir: path.join(dir, 'data'), runtime, studioCommand: fakeStudio(), log: () => {} });
  const answer = await call(svc, 'POST', { action: 'render', projectId: id, quality: 'draft' });
  assert.equal(answer.status, 202, JSON.stringify(answer.body));
  await svc.renderSettled(id);
  const view = (await call(svc, 'GET', { projectId: id })).body.montage;
  assert.equal(view.job.state, 'done', JSON.stringify(view.job.error));
  const file = path.join(dir, 'data', 'content-factory', 'montage', id, 'renders', `${view.renders[0].id}.mp4`);
  assert.ok(fs.statSync(file).size > 1000);
});

test('render: two starts arriving together run one render; the second is refused', async () => {
  const id = newProject({ stills: SCENES });
  const render = fakeRender({ hold: true });
  const { svc } = service({ renderImpl: render.impl });
  // Both requests are in flight while the runtime status is still being read.
  const [a, b] = await Promise.allSettled([svc.startRender(id, { quality: 'draft' }), svc.startRender(id, { quality: 'final' })]);
  assert.deepEqual([a.status, b.status], ['fulfilled', 'rejected']);
  assert.equal(b.reason.code, 'rendering');
  assert.equal(render.calls.length, 1, 'one HyperFrames render');
  svc.cancelRender(id);
  await svc.renderSettled(id);
});

test('a rewritten plan keeps the montage edits of scenes it still has', () => {
  const id = newProject({ stills: SCENES });
  let edits = setSceneEdit(emptyMontageEdits(), 's02', { caption: { text: 'Kept', position: TEXT_POSITIONS[0] } });
  edits = setSceneEdit(edits, 's12', { durationSec: 2 });
  edits = { ...edits, order: ['s12', ...SCENES.filter(s => s !== 's12')] };
  saveEdits(store, id, edits, 0);
  // The new plan has 10 scenes: s11 and s12 are gone.
  const project = read(id);
  const plan = validPlan();
  plan.scenes = plan.scenes.slice(0, 10);
  store.put(PROJECTS, id, { ...project, planState: { ...project.planState, plan, generation: 2 } });
  const kept = normalizeMontage(read(id).montage, plan);
  assert.equal(kept.edits.scenes.s02.caption.text, 'Kept');
  assert.equal(kept.edits.scenes.s12, undefined);
  assert.ok(!kept.edits.order.includes('s12'));
  assert.equal(kept.edits.order.length, 10);
});

test('new episode: carried sheets belong to no plan of the new episode, so they are never "older plan"', async () => {
  const id = newProject({ lockedSheets: ['char_poyraz'] });
  const project = read(id);
  store.put(PROJECTS, id, { ...project, planState: { ...project.planState, generation: 3 } });
  const { svc } = service();
  const created = svc.newEpisode(id, 'Next topic');
  const attempt = created.production.items['char:char_poyraz'].attempts[0];
  assert.equal(attempt.planGeneration, null);
  assert.equal(attempt.carriedFrom.projectId, id);
});
