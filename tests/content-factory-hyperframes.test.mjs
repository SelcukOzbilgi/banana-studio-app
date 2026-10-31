import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mergeWindows, normalizeTimeline, TimelineError, validateTimeline } from '../desktop/server/contentFactory/hyperframes/timeline.mjs';
import { ComposeError, composeProject, duckingLane, MARKER_FILE, resolveKeyframes } from '../desktop/server/contentFactory/hyperframes/compose.mjs';
import { buildRenderArgs, checkProject, CHROME_HEADLESS_SHELL_VERSION, ensureRuntime, hyperframesEnv, HyperframesError, managedChromePath, parseProgressLine, renderProject, runtimeLayout, RUNTIME_SIZES, studioOpenCommand } from '../desktop/server/contentFactory/hyperframes/render.mjs';
import { MOTION_PRESETS, TRANSITIONS } from '../desktop/server/contentFactory/hyperframes/presets.mjs';

// ------------------------------------------------------------------ helpers

const tmp = prefix => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

function workspace() {
  const root = tmp('cf-hf-root-');
  const src = path.join(root, 'src'); fs.mkdirSync(src);
  for (const name of ['a.png', 'b.png', 'c.jpg']) fs.writeFileSync(path.join(src, name), PNG);
  fs.writeFileSync(path.join(src, 'clip.mp4'), 'mp4');
  fs.writeFileSync(path.join(src, 'music.mp3'), 'mp3');
  fs.writeFileSync(path.join(src, 'voice.wav'), 'wav');
  fs.writeFileSync(path.join(src, 'font.woff2'), 'woff2');
  return { root, src, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const baseTimeline = src => ({
  fps: 30, aspect: '9:16',
  scenes: [
    { id: 's01', kind: 'still', src: path.join(src, 'a.png'), startSec: 0, durationSec: 2, motion: 'zoom-punch', caption: { text: 'AVRUPA mı ASYA mı?', accentWords: ['AVRUPA'], accentColor: '#2FE6D8' } },
    { id: 's02', kind: 'video', src: path.join(src, 'clip.mp4'), startSec: 2, durationSec: 2.5, mediaStartSec: 0.5, transition: 'flash', subtitle: 'Boğaz’da <b>son</b> & "tek"' },
    { id: 's03', kind: 'still', src: path.join(src, 'b.png'), startSec: 4.5, durationSec: 1.5, motion: 'impact-flash', transition: 'whip' },
  ],
  audio: [
    { id: 'music', role: 'music', src: path.join(src, 'music.mp3'), startSec: 0, gain: 0.6, fadeOutSec: 0.5, loop: true, duck: { level: 0.3, attackSec: 0.1, releaseSec: 0.2 } },
    { id: 'voice', role: 'narration', src: path.join(src, 'voice.wav'), startSec: 2, durationSec: 2 },
  ],
});

// ------------------------------------------------------------------ timeline

test('timeline: a valid timeline is normalized with defaults', () => {
  const ws = workspace();
  try {
    const input = baseTimeline(ws.src);
    delete input.scenes[2].motion; delete input.scenes[2].transition;
    const result = validateTimeline(input);
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    const t = result.timeline;
    assert.equal(t.width, 1080); assert.equal(t.height, 1920); assert.equal(t.durationSec, 6);
    assert.equal(t.scenes[1].motion, 'none', 'video defaults to no motion');
    assert.equal(t.scenes[2].motion, 'ken-burns-in', 'still defaults to ken-burns-in');
    assert.equal(t.scenes[2].transition, 'cut');
    assert.equal(t.scenes[0].caption.style, 'hook'); assert.equal(t.scenes[0].caption.position, 'top');
    assert.equal(t.scenes[0].caption.accentColor, '#2fe6d8');
    assert.equal(t.scenes[1].subtitle.style, 'subtitle');
    assert.equal(t.audio[0].duck.level, 0.3);
    assert.deepEqual(result.warnings, []);
  } finally { ws.cleanup(); }
});

test('timeline: rejects bad ids, paths, kinds, overlaps and ranges with precise paths', () => {
  const ws = workspace();
  try {
    const bad = baseTimeline(ws.src);
    bad.scenes[0].id = '../evil';
    bad.scenes[1].src = 'relative/clip.mp4';
    bad.scenes[2].src = path.join(ws.src, 'a.gif');
    bad.scenes.push({ id: 's04', kind: 'still', src: path.join(ws.src, 'a.png'), startSec: 5, durationSec: 1, mediaStartSec: 1 });
    bad.scenes.push({ id: 's04', kind: 'video', src: path.join(ws.src, 'clip.mp4'), startSec: 7, durationSec: 1, motion: 'parallax' });
    bad.audio[0].gain = 5;
    bad.durationSec = 6;
    const { ok, errors } = validateTimeline(bad);
    assert.equal(ok, false);
    const paths = errors.map(e => e.path);
    for (const p of ['scenes[0].id', 'scenes[1].src', 'scenes[2].src', 'scenes[3].mediaStartSec', 'scenes[4].id', 'scenes[4].motion', 'audio[0].gain', 'durationSec']) assert.ok(paths.includes(p), `expected error at ${p}: ${JSON.stringify(errors)}`);
    assert.ok(errors.some(e => /overlaps scene/.test(e.message)), 's04 overlaps s03');
    assert.throws(() => normalizeTimeline(bad), TimelineError);
  } finally { ws.cleanup(); }
});

test('timeline: size, text and ducking rules', () => {
  const ws = workspace();
  try {
    const t = baseTimeline(ws.src);
    assert.equal(validateTimeline({ ...t, aspect: undefined, width: 1081, height: 1920 }).ok, false, 'odd width');
    assert.equal(validateTimeline({ ...t, aspect: '16:9', width: 1080, height: 1920 }).ok, false, 'aspect mismatch');
    assert.equal(validateTimeline({ ...t, aspect: undefined, width: 2160, height: 3840 }).ok, true, '4K portrait');
    const ctrl = baseTimeline(ws.src); ctrl.scenes[0].caption = 'a\u0007b';
    assert.equal(validateTimeline(ctrl).ok, false, 'control characters');
    const noDur = baseTimeline(ws.src); delete noDur.audio[1].durationSec;
    assert.ok(validateTimeline(noDur).errors.some(e => e.path === 'audio.voice.durationSec'), 'ducking needs narration duration');
    const selfDuck = baseTimeline(ws.src); selfDuck.audio[1].duck = true;
    assert.ok(validateTimeline(selfDuck).errors.some(e => e.path === 'audio[1].duck'));
    const gap = baseTimeline(ws.src); gap.scenes[2].startSec = 5;
    const r = validateTimeline(gap);
    assert.equal(r.ok, true); assert.ok(r.warnings.some(w => /gap/.test(w.message)));
    assert.equal(validateTimeline(null).ok, false);
    assert.equal(validateTimeline({ ...t, scenes: [] }).ok, false, 'needs scenes');
  } finally { ws.cleanup(); }
});

test('timeline: mergeWindows joins touching windows', () => {
  assert.deepEqual(mergeWindows([{ start: 3, end: 4 }, { start: 0, end: 1 }, { start: 1, end: 2 }]), [{ start: 0, end: 2 }, { start: 3, end: 4 }]);
  assert.deepEqual(mergeWindows([{ start: 0, end: 1 }, { start: 1.2, end: 2 }], 0.3), [{ start: 0, end: 2 }]);
});

// ------------------------------------------------------------------ presets / keyframes

test('presets: every keyframe resolves with only allowed properties', () => {
  for (const [name, preset] of Object.entries(MOTION_PRESETS)) {
    for (const layer of [preset.move, ...preset.overlays].filter(Boolean)) assert.ok(resolveKeyframes(layer.frames, 2, 30).length >= 2, name);
  }
  for (const [name, t] of Object.entries(TRANSITIONS)) {
    for (const layer of [t.wrap, t.overlay].filter(Boolean)) assert.ok(resolveKeyframes(layer.frames, t.durationSec, 30).length >= 2, name);
  }
  // f:6 at 30 fps over a 2 s scene is 10 %; first/last are held out to 0/100.
  const zp = resolveKeyframes(MOTION_PRESETS['zoom-punch'].move.frames, 2, 30).map(k => k.offset);
  assert.deepEqual(zp, [0, 10, 100]);
  assert.deepEqual(resolveKeyframes([{ s: 0.5, opacity: 1 }], 2, 30).map(k => k.offset), [0, 25, 100]);
  assert.throws(() => resolveKeyframes([{ p: 0, color: 'red' }], 1, 30), ComposeError);
  assert.throws(() => resolveKeyframes([{ p: 0, transform: 'none; } body { x' }], 1, 30), ComposeError);
});

test('ducking lane is clip-relative, starts at t=0 and merges close windows', () => {
  const points = duckingLane({ clipStartSec: 1, clipDurationSec: 10, windows: [{ start: 2, end: 3 }, { start: 3.2, end: 4 }, { start: 8, end: 9 }], level: 0.3, attackSec: 0.1, releaseSec: 0.2 });
  assert.deepEqual(points, [
    { t: 0, v: 1 }, { t: 0.9, v: 1 }, { t: 1, v: 0.3 }, { t: 3, v: 0.3 }, { t: 3.2, v: 1 },
    { t: 6.9, v: 1 }, { t: 7, v: 0.3 }, { t: 8, v: 0.3 }, { t: 8.2, v: 1 },
  ]);
  const early = duckingLane({ clipStartSec: 2, clipDurationSec: 4, windows: [{ start: 0, end: 3 }], level: 0.4, attackSec: 0.1, releaseSec: 0.2 });
  assert.deepEqual(early, [{ t: 0, v: 0.4 }, { t: 1, v: 0.4 }, { t: 1.2, v: 1 }]);
});

// ------------------------------------------------------------------ compose

test('compose: writes a HyperFrames project with CSS-only motion and safe text', () => {
  const ws = workspace();
  try {
    const font = { family: 'Duel Display', src: path.join(ws.src, 'font.woff2'), weight: 900 };
    const out = composeProject({ ...baseTimeline(ws.src), fonts: [font] }, { root: ws.root, projectDir: path.join(ws.root, 'runs', 'r1', 'hf'), now: () => new Date('2026-10-31T00:00:00Z') });
    const dir = out.projectDir;
    assert.equal(dir, path.join(ws.root, 'runs', 'r1', 'hf'));
    for (const f of ['index.html', 'hyperframes.json', 'meta.json', MARKER_FILE, 'assets/scenes/s01.png', 'assets/scenes/s02.mp4', 'assets/scenes/s03.png', 'assets/audio/music.mp3', 'assets/audio/voice.wav', 'assets/fonts/duel-display-900-normal.woff2']) {
      assert.ok(fs.existsSync(path.join(dir, f)), f);
    }
    const html = fs.readFileSync(out.indexPath, 'utf8');
    assert.match(html, /<div id="root" data-composition-id="main" data-start="0" data-duration="6" data-width="1080" data-height="1920" data-fps="30" data-no-timeline>/);
    assert.match(html, /<img id="scene-s01" class="clip cf-media" src="assets\/scenes\/s01\.png" alt="" data-start="0" data-duration="2"/);
    assert.match(html, /<video id="scene-s02" class="clip cf-media" src="assets\/scenes\/s02\.mp4" data-start="2" data-duration="2\.5" data-media-start="0\.5" data-track-index="0" muted playsinline/);
    assert.match(html, /@keyframes cf-s01-move \{\n\s+0% \{ transform: scale\(1\.24\); \}\n\s+10% \{ transform: scale\(1\.04\); \}/);
    // Untimed wrappers run on the root clock, so their delay is the scene start.
    assert.match(html, /#scene-s03-move \{ animation-name: cf-s03-move; animation-duration: 1\.5s; [^}]*animation-delay: 4\.5s;/);
    assert.match(html, /#scene-s03-trans \{ animation-name: cf-s03-trans; animation-duration: 0\.18s; [^}]*animation-delay: 4\.5s;/);
    // Timed overlays run on their own clock.
    assert.match(html, /<div id="scene-s02-tov" class="clip cf-overlay cf-flash-layer cf-ov-flash" data-start="2" data-duration="0\.15"/);
    assert.match(html, /#scene-s03-ov0 \{[^}]*animation-delay: 0s;/);
    assert.match(html, /<span class="cf-accent" style="color: #2fe6d8">AVRUPA<\/span> mı ASYA mı\?/);
    assert.ok(html.includes('Boğaz’da &lt;b&gt;son&lt;/b&gt; &amp; &quot;tek&quot;'), 'text is escaped');
    assert.doesNotMatch(html, /<b>son/);
    assert.match(html, /@font-face \{ font-family: 'Duel Display'; src: url\('assets\/fonts\/duel-display-900-normal\.woff2'\); font-weight: 900;/);
    assert.match(html, /font-family: 'Duel Display', sans-serif/);
    assert.match(html, /<audio id="audio-music" class="clip" src="assets\/audio\/music\.mp3" data-start="0" data-duration="6" data-media-start="0" data-volume="0\.6"[^>]* data-fade-out="0\.5" loop data-automation="\{&quot;version&quot;:1,&quot;lanes&quot;:\[\{&quot;target&quot;:&quot;volume&quot;,&quot;points&quot;:\[\{&quot;t&quot;:0,&quot;v&quot;:1\},\{&quot;t&quot;:1\.9,&quot;v&quot;:1\},\{&quot;t&quot;:2,&quot;v&quot;:0\.3\},\{&quot;t&quot;:4,&quot;v&quot;:0\.3\},\{&quot;t&quot;:4\.2,&quot;v&quot;:1\}\]\}\]\}"/);
    assert.match(html, /<audio id="audio-voice" class="clip" src="assets\/audio\/voice\.wav" data-start="2" data-duration="2"/);
    // Offline and CSP friendly: no remote URLs, no inline or GSAP script.
    assert.doesNotMatch(html, /https?:\/\//);
    assert.doesNotMatch(html, /<script/);
    assert.doesNotMatch(html, /gsap/i);
    const marker = JSON.parse(fs.readFileSync(path.join(dir, MARKER_FILE), 'utf8'));
    assert.equal(marker.timeline.scenes[0].src, 'assets/scenes/s01.png', 'marker stores project-relative paths');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')).createdAt, '2026-10-31T00:00:00.000Z');
    // Recomposing over our own folder works and drops stale generated assets.
    const smaller = baseTimeline(ws.src); smaller.scenes = smaller.scenes.slice(0, 1); smaller.audio = [];
    composeProject(smaller, { root: ws.root, projectDir: dir });
    assert.ok(!fs.existsSync(path.join(dir, 'assets/scenes/s02.mp4')));
    assert.ok(!fs.existsSync(path.join(dir, 'assets/fonts')));
  } finally { ws.cleanup(); }
});

test('compose: embeds the local runtime script when given and keeps the default font local', () => {
  const ws = workspace();
  try {
    const runtimeDir = path.join(ws.root, 'tools'); fs.mkdirSync(runtimeDir);
    const runtimeScriptPath = path.join(runtimeDir, 'hyperframe.runtime.iife.js'); fs.writeFileSync(runtimeScriptPath, '/* runtime */');
    const out = composeProject(baseTimeline(ws.src), { root: ws.root, projectDir: path.join(ws.root, 'p'), runtimeScriptPath });
    const html = fs.readFileSync(out.indexPath, 'utf8');
    assert.match(html, /<script src="vendor\/hyperframe\.runtime\.iife\.js"><\/script>/);
    assert.ok(fs.existsSync(path.join(out.projectDir, 'vendor/hyperframe.runtime.iife.js')));
    assert.match(html, /@font-face \{ font-family: 'CF Display'; src: local\('Impact'\)/);
    const wrongName = path.join(runtimeDir, 'evil.js'); fs.writeFileSync(wrongName, '');
    assert.throws(() => composeProject(baseTimeline(ws.src), { root: ws.root, projectDir: path.join(ws.root, 'q'), runtimeScriptPath: wrongName }), e => e.code === 'bad-runtime');
  } finally { ws.cleanup(); }
});

// ------------------------------------------------------------------ path safety

test('path safety: sources and project folder must stay inside the root', () => {
  const ws = workspace();
  const outside = tmp('cf-hf-outside-');
  try {
    fs.writeFileSync(path.join(outside, 'secret.png'), PNG);
    const projectDir = path.join(ws.root, 'out');
    const expectCode = (timeline, opts, code) => {
      assert.throws(() => composeProject(timeline, { root: ws.root, projectDir, ...opts }), e => e instanceof ComposeError && e.code === code, code);
      assert.ok(!fs.existsSync(projectDir), 'nothing is written on failure');
    };
    const withSrc = src => { const t = baseTimeline(ws.src); t.scenes[0].src = src; return t; };
    expectCode(withSrc(path.join(outside, 'secret.png')), {}, 'outside-root');
    expectCode(withSrc(`${ws.src}/../../${path.basename(outside)}/secret.png`), {}, 'outside-root');
    fs.symlinkSync(path.join(outside, 'secret.png'), path.join(ws.src, 'link.png'));
    expectCode(withSrc(path.join(ws.src, 'link.png')), {}, 'outside-root');
    expectCode(withSrc(path.join(ws.src, 'missing.png')), {}, 'missing-asset');
    fs.mkdirSync(path.join(ws.src, 'dir.png'));
    expectCode(withSrc(path.join(ws.src, 'dir.png')), {}, 'missing-asset');
    expectCode(baseTimeline(ws.src), { assetRoots: [outside] }, 'outside-root');
    const narrow = path.join(ws.root, 'narrow'); fs.mkdirSync(narrow);
    expectCode(baseTimeline(ws.src), { assetRoots: [narrow] }, 'outside-root');

    const t = baseTimeline(ws.src);
    assert.throws(() => composeProject(t, { root: ws.root, projectDir: path.join(outside, 'p') }), e => e.code === 'outside-root');
    assert.throws(() => composeProject(t, { root: ws.root, projectDir: ws.root }), e => e.code === 'outside-root');
    assert.throws(() => composeProject(t, { root: ws.root, projectDir: path.join(ws.root, '..', 'x') }), e => e.code === 'outside-root');
    assert.throws(() => composeProject(t, { root: ws.root, projectDir: 'relative/dir' }), e => e.code === 'bad-path');
    fs.symlinkSync(outside, path.join(ws.root, 'escape'));
    assert.throws(() => composeProject(t, { root: ws.root, projectDir: path.join(ws.root, 'escape', 'p') }), e => e.code === 'outside-root');
    assert.deepEqual(fs.readdirSync(outside), ['secret.png'], 'nothing written outside the root');

    // A foreign non-empty folder is never overwritten.
    const foreign = path.join(ws.root, 'foreign'); fs.mkdirSync(foreign); fs.writeFileSync(path.join(foreign, 'notes.txt'), 'keep');
    assert.throws(() => composeProject(t, { root: ws.root, projectDir: foreign }), e => e.code === 'not-ours');
    // A source inside the composition folder would be deleted by a recompose.
    const p = composeProject(t, { root: ws.root, projectDir: path.join(ws.root, 'p1') }).projectDir;
    const inside = baseTimeline(ws.src); inside.scenes[0].src = path.join(p, 'assets', 'scenes', 's01.png');
    assert.throws(() => composeProject(inside, { root: ws.root, projectDir: p }), e => e.code === 'source-in-project');
    assert.ok(fs.existsSync(path.join(p, 'assets', 'scenes', 's01.png')));
  } finally { ws.cleanup(); fs.rmSync(outside, { recursive: true, force: true }); }
});

// ------------------------------------------------------------------ render args / env

test('render args: high quality SDR mp4, and no --gpu at 4K', () => {
  const base = { projectDir: '/tmp/p', outputPath: '/tmp/o.mp4' };
  const { args, warnings } = buildRenderArgs(base);
  assert.deepEqual(args, ['render', '/tmp/p', '--output', '/tmp/o.mp4', '--format', 'mp4', '--quality', 'high', '--sdr', '--fps', '30']);
  assert.deepEqual(warnings, []);
  assert.ok(buildRenderArgs({ ...base, gpu: true }).args.includes('--gpu'), '1080p may use the GPU');
  for (const opts of [{ resolution: 'portrait-4k' }, { resolution: '4k' }, { width: 2160, height: 3840 }]) {
    const r = buildRenderArgs({ ...base, gpu: true, ...opts });
    assert.ok(!r.args.includes('--gpu'), JSON.stringify(opts));
    assert.match(r.warnings[0], /4K/);
  }
  assert.deepEqual(buildRenderArgs({ ...base, workers: 4, resolution: 'portrait', quality: 'draft' }).args.slice(6), ['--quality', 'draft', '--sdr', '--fps', '30', '--workers', '4', '--resolution', 'portrait']);
  assert.throws(() => buildRenderArgs({ ...base, quality: 'ultra' }), HyperframesError);
  assert.throws(() => buildRenderArgs({ ...base, resolution: '8k' }), HyperframesError);
  assert.throws(() => buildRenderArgs({ ...base, projectDir: 'rel' }), HyperframesError);
});

test('child env is minimal and turns telemetry, updates and self-installs off', () => {
  process.env.CF_HF_TEST_SECRET = 'x';
  try {
    const env = hyperframesEnv({ home: '/tmp/h', nodePath: '/app/runtime/node', browserPath: '/b/chrome', ffmpegPath: '/opt/homebrew/bin/ffmpeg', ffprobePath: '/opt/homebrew/bin/ffprobe' });
    assert.equal(env.CF_HF_TEST_SECRET, undefined);
    assert.equal(env.HOME, '/tmp/h');
    for (const k of ['HYPERFRAMES_NO_TELEMETRY', 'DO_NOT_TRACK', 'HYPERFRAMES_NO_UPDATE_CHECK', 'HYPERFRAMES_NO_AUTO_INSTALL', 'HYPERFRAMES_SKIP_SKILLS', 'HYPERFRAMES_NO_OPTIONAL_INSTALL']) assert.equal(env[k], '1', k);
    assert.equal(env.HYPERFRAMES_BROWSER_PATH, '/b/chrome');
    assert.equal(env.PATH.split(':')[0], '/app/runtime');
    assert.ok(env.PATH.includes('/opt/homebrew/bin'));
  } finally { delete process.env.CF_HF_TEST_SECRET; }
});

test('parseProgressLine reads @hf-progress JSON and ignores the rest', () => {
  assert.deepEqual(parseProgressLine('@hf-progress {"code":"capture","done":7,"total":180,"pct":27}'), { stage: 'capture', pct: 27, done: 7, total: 180 });
  assert.deepEqual(parseProgressLine('\u001b[2m@hf-progress {"code":"encode","pct":75}\u001b[0m'), { stage: 'encode', pct: 75 });
  assert.equal(parseProgressLine('  ██░░ 10%  Extracting video frames'), null);
  assert.equal(parseProgressLine('@hf-progress {broken'), null);
});

test('runtime layout and managed Chrome path live under the given app-data dir', () => {
  const layout = runtimeLayout('/x/Banana Studio', { arch: 'arm64' });
  assert.equal(layout.home, '/x/Banana Studio/tools/hyperframes/home');
  assert.equal(layout.cliPath, '/x/Banana Studio/tools/hyperframes/node_modules/hyperframes/bin/hyperframes.mjs');
  assert.equal(layout.chromePath, path.join(layout.home, `.cache/hyperframes/chrome/chrome-headless-shell/mac_arm-${CHROME_HEADLESS_SHELL_VERSION}/chrome-headless-shell-mac-arm64/chrome-headless-shell`));
  assert.ok(layout.installCommand.includes('hyperframes@0.8.221'));
});

// ------------------------------------------------------------------ fake CLI

function fakeTools() {
  const dir = tmp('cf-hf-tools-');
  const exe = name => { const f = path.join(dir, name); fs.writeFileSync(f, '#!/bin/sh\n', { mode: 0o755 }); return f; };
  const pkg = path.join(dir, 'node_modules', 'hyperframes'); fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: '0.8.221' }));
  const cliPath = path.join(pkg, 'bin', 'hyperframes.mjs'); fs.writeFileSync(cliPath, '');
  const home = path.join(dir, 'home'); fs.mkdirSync(home);
  return { dir, home, cliPath, nodePath: exe('node'), browserPath: exe('chrome'), ffmpegPath: exe('ffmpeg'), ffprobePath: exe('ffprobe'), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function project() {
  const dir = tmp('cf-hf-proj-');
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html>');
  return { dir, out: path.join(dir, 'final.mp4'), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** A spawn stand-in. `script(child, argv, opts)` drives the fake process. */
function fakeSpawn(script) {
  const calls = [];
  const kills = [];
  const spawnImpl = (command, argv, opts) => {
    const child = new EventEmitter();
    child.pid = 4242 + calls.length; child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.exit = (code, signal = null) => { child.stdout.end(); child.stderr.end(); setImmediate(() => child.emit('close', code, signal)); };
    child.kill = sig => { kills.push(['child', sig]); };
    calls.push({ command, argv, opts, child });
    setImmediate(() => script(child, argv, opts));
    return child;
  };
  const killImpl = (pid, sig) => { kills.push([pid, sig]); const c = calls.find(x => -x.child.pid === pid); c?.child.emit('signal', sig); };
  return { spawnImpl, killImpl, calls, kills };
}

const outputArg = argv => argv[argv.indexOf('--output') + 1];

test('renderProject: spawns the pinned CLI, reports progress and returns the output', async () => {
  const tools = fakeTools(); const p = project();
  try {
    const fake = fakeSpawn((child, argv) => {
      child.stdout.write('  █░░ 5%  Compiling composition\n@hf-progress {"code":"compile","pct":5}\n');
      child.stdout.write('@hf-progress {"code":"capture","done":90,"total":180,"pct":47}\n@hf-progress {"code":"capture","done":80,"total":180,"pct":44}\n');
      child.stderr.write('[INFO] something\n');
      fs.writeFileSync(outputArg(argv), 'MP4DATA');
      child.stdout.write('@hf-progress {"code":"assemble","done":6,"total":6,"pct":99}');
      child.exit(0);
    });
    const progress = []; const logs = [];
    const result = await renderProject({ projectDir: p.dir, outputPath: p.out, ...tools, spawnImpl: fake.spawnImpl, killImpl: fake.killImpl, onProgress: x => progress.push(x), onLog: (l, s) => logs.push([s, l]) });
    assert.equal(result.outputPath, p.out);
    assert.equal(fs.readFileSync(p.out, 'utf8'), 'MP4DATA');
    assert.equal(result.bytes, 7);
    assert.deepEqual(fs.readdirSync(p.dir).sort(), ['final.mp4', 'index.html'], 'no partial file left');
    const call = fake.calls[0];
    assert.equal(call.command, tools.nodePath);
    assert.equal(call.argv[0], tools.cliPath);
    assert.deepEqual(call.argv.slice(1, 3), ['render', p.dir]);
    assert.ok(call.argv.includes('--sdr') && call.argv[call.argv.indexOf('--quality') + 1] === 'high');
    assert.ok(!call.argv.includes('--gpu'));
    assert.match(path.basename(outputArg(call.argv)), /^\.final\.partial-[0-9a-f]{8}\.mp4$/);
    assert.equal(call.opts.detached, true, 'own process group so cancel reaches Chrome workers');
    assert.equal(call.opts.cwd, p.dir);
    assert.equal(call.opts.env.HOME, tools.home);
    assert.equal(call.opts.env.HYPERFRAMES_NO_TELEMETRY, '1');
    assert.equal(call.opts.env.HYPERFRAMES_BROWSER_PATH, tools.browserPath);
    assert.deepEqual(progress.map(x => x.pct), [5, 47, 47, 99, 100], 'monotonic, ends at 100');
    assert.equal(progress.at(-1).stage, 'done');
    assert.ok(logs.some(([s, l]) => s === 'stdout' && /Compiling/.test(l)));
    assert.ok(logs.some(([s, l]) => s === 'stderr' && /something/.test(l)));
  } finally { tools.cleanup(); p.cleanup(); }
});

test('renderProject: cancel stops the process group and leaves no video', async () => {
  const tools = fakeTools(); const p = project();
  try {
    const controller = new AbortController();
    const fake = fakeSpawn((child, argv) => {
      child.on('signal', sig => { if (sig === 'SIGTERM') child.exit(null, 'SIGTERM'); });
      fs.writeFileSync(outputArg(argv), 'partial');
      child.stdout.write('@hf-progress {"code":"capture","done":1,"total":180,"pct":25}\n');
    });
    const run = renderProject({ projectDir: p.dir, outputPath: p.out, ...tools, spawnImpl: fake.spawnImpl, killImpl: fake.killImpl, signal: controller.signal, onProgress: x => { if (x.pct === 25) controller.abort(); } });
    await assert.rejects(run, e => e instanceof HyperframesError && e.code === 'cancelled');
    assert.deepEqual(fake.kills[0], [-fake.calls[0].child.pid, 'SIGTERM']);
    assert.ok(!fs.existsSync(p.out));
    assert.deepEqual(fs.readdirSync(p.dir), ['index.html'], 'partial removed');
  } finally { tools.cleanup(); p.cleanup(); }
});

test('renderProject: escalates to SIGKILL when the CLI ignores SIGTERM', async () => {
  const tools = fakeTools(); const p = project();
  try {
    const controller = new AbortController();
    const fake = fakeSpawn(child => { child.on('signal', sig => { if (sig === 'SIGKILL') child.exit(null, 'SIGKILL'); }); setImmediate(() => controller.abort()); });
    await assert.rejects(renderProject({ projectDir: p.dir, outputPath: p.out, ...tools, spawnImpl: fake.spawnImpl, killImpl: fake.killImpl, signal: controller.signal, killGraceMs: 20 }), e => e.code === 'cancelled');
    assert.deepEqual(fake.kills.map(k => k[1]).slice(0, 2), ['SIGTERM', 'SIGKILL']);
  } finally { tools.cleanup(); p.cleanup(); }
});

test('renderProject: an already-aborted signal never spawns; timeout and failures clean up', async () => {
  const tools = fakeTools(); const p = project();
  try {
    const none = fakeSpawn(() => {});
    const aborted = AbortSignal.abort();
    await assert.rejects(renderProject({ projectDir: p.dir, outputPath: p.out, ...tools, spawnImpl: none.spawnImpl, signal: aborted }), e => e.code === 'cancelled');
    assert.equal(none.calls.length, 0);

    const failing = fakeSpawn((child, argv) => { fs.writeFileSync(outputArg(argv), 'x'); child.stderr.write('Error: boom\n'); child.exit(1); });
    await assert.rejects(renderProject({ projectDir: p.dir, outputPath: p.out, ...tools, spawnImpl: failing.spawnImpl }), e => e.code === 'exit-code' && e.exitCode === 1 && /boom/.test(e.stderr));
    assert.deepEqual(fs.readdirSync(p.dir), ['index.html']);

    const empty = fakeSpawn(child => child.exit(0));
    await assert.rejects(renderProject({ projectDir: p.dir, outputPath: p.out, ...tools, spawnImpl: empty.spawnImpl }), e => e.code === 'no-output');

    const hang = fakeSpawn(child => child.on('signal', sig => { if (sig === 'SIGTERM') child.exit(null, 'SIGTERM'); }));
    await assert.rejects(renderProject({ projectDir: p.dir, outputPath: p.out, ...tools, spawnImpl: hang.spawnImpl, killImpl: hang.killImpl, timeoutMs: 30 }), e => e.code === 'timeout');
  } finally { tools.cleanup(); p.cleanup(); }
});

test('renderProject: refuses to start without Chrome, ffmpeg or a project', async () => {
  const tools = fakeTools(); const p = project();
  try {
    const fake = fakeSpawn(child => child.exit(0));
    await assert.rejects(renderProject({ projectDir: p.dir, outputPath: p.out, ...tools, browserPath: path.join(tools.dir, 'nope'), spawnImpl: fake.spawnImpl }), e => e.code === 'runtime-missing' && e.missing === 'chrome');
    await assert.rejects(renderProject({ projectDir: p.dir, outputPath: p.out, ...tools, ffmpegPath: undefined, spawnImpl: fake.spawnImpl }), e => e.missing === 'ffmpeg');
    await assert.rejects(renderProject({ projectDir: p.dir, outputPath: path.join(p.dir, 'x.mov'), ...tools, spawnImpl: fake.spawnImpl }), e => e.code === 'bad-path');
    await assert.rejects(renderProject({ projectDir: tools.dir, outputPath: p.out, ...tools, spawnImpl: fake.spawnImpl }), e => e.code === 'bad-project');
    assert.equal(fake.calls.length, 0);
  } finally { tools.cleanup(); p.cleanup(); }
});

test('checkProject parses the JSON report even when the CLI exits non-zero', async () => {
  const tools = fakeTools(); const p = project();
  try {
    const fake = fakeSpawn(child => { child.stdout.write('{"ok":false,"lint":{"errorCount":1,"findings":[{"code":"video_missing_muted"}]}}'); child.exit(1); });
    const r = await checkProject({ projectDir: p.dir, ...tools, spawnImpl: fake.spawnImpl });
    assert.equal(r.ok, false); assert.equal(r.exitCode, 1); assert.equal(r.report.lint.findings[0].code, 'video_missing_muted');
    assert.deepEqual(fake.calls[0].argv.slice(1), ['check', '--json', p.dir]);
  } finally { tools.cleanup(); p.cleanup(); }
});

// ------------------------------------------------------------------ ensureRuntime / studio

test('ensureRuntime reports sizes without downloading, and downloads Chrome only when asked', async () => {
  const tools = fakeTools();
  try {
    const fake = fakeSpawn((child, argv, opts) => {
      const chrome = managedChromePath(opts.env.HOME, { arch: 'arm64' });
      fs.mkdirSync(path.dirname(chrome), { recursive: true }); fs.writeFileSync(chrome, '', { mode: 0o755 });
      child.stdout.write('Download complete\n'); child.exit(0);
    });
    const opts = { home: tools.home, cliPath: tools.cliPath, nodePath: tools.nodePath, ffmpegPath: tools.ffmpegPath, ffprobePath: tools.ffprobePath, spawnImpl: fake.spawnImpl, killImpl: fake.killImpl, arch: 'arm64' };
    const report = await ensureRuntime(opts);
    assert.equal(fake.calls.length, 0, 'report only');
    assert.equal(report.ready, false); assert.deepEqual(report.missing, ['chrome']);
    assert.equal(report.downloadBytes, RUNTIME_SIZES.chrome.downloadBytes);
    assert.equal(report.cli.version, '0.8.221'); assert.equal(report.cli.versionOk, true);
    const done = await ensureRuntime({ ...opts, download: true });
    assert.equal(done.ready, true); assert.equal(done.downloaded, true); assert.equal(done.downloadBytes, 0);
    assert.deepEqual(fake.calls[0].argv.slice(1), ['browser', 'ensure']);
    assert.equal(fake.calls[0].opts.env.HOME, tools.home, 'Chrome lands under the given home, not ~/.cache');
    const again = await ensureRuntime({ ...opts, download: true });
    assert.equal(again.downloaded, false); assert.equal(fake.calls.length, 1, 'no second download');

    const missingCli = await ensureRuntime({ ...opts, cliPath: path.join(tools.dir, 'missing.mjs') });
    assert.ok(missingCli.missing.includes('cli'));
    await assert.rejects(ensureRuntime({ ...opts, home: path.join(tools.dir, 'other'), cliPath: path.join(tools.dir, 'missing.mjs'), download: true }), e => e.code === 'runtime-missing');
  } finally { tools.cleanup(); }
});

test('studioOpenCommand returns the open command without running it', () => {
  const seen = [];
  const fakeFs = { existsSync: p => { seen.push(p); return p === '/Applications/HyperFrames.app'; } };
  const cmd = studioOpenCommand('/tmp/run/hf', { fs: fakeFs, homeDir: '/tmp/home-x' });
  assert.equal(cmd.command, '/usr/bin/open');
  assert.deepEqual(cmd.args, ['-b', 'dev.hyperframes.desktop', '/tmp/run/hf']);
  assert.equal(cmd.appInstalled, true);
  assert.throws(() => studioOpenCommand('relative'), HyperframesError);
});
