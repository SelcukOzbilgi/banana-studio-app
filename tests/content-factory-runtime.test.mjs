import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { FFMPEG_MISSING, createProcessTracker, locateTool } from '../desktop/server/contentFactory/hyperframes/tools.mjs';
import { CLI_LOCKFILE, createHyperframesRuntime, installCli, NPM_TARBALL, npmSource, removeStaleStaging } from '../desktop/server/contentFactory/hyperframes/runtime.mjs';
import { ensureRuntime, HYPERFRAMES_VERSION, runtimeLayout } from '../desktop/server/contentFactory/hyperframes/render.mjs';

const tmp = prefix => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const exe = file => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '#!/bin/sh\n'); fs.chmodSync(file, 0o755); return file; };

/** fs whose only executables are `files` (stat/access), for the fixed system folders. */
const fakeFs = files => ({
  statSync: f => { if (!files.includes(f)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return { isFile: () => true }; },
  accessSync: f => { if (!files.includes(f)) throw new Error('EACCES'); },
});

/** spawn fake: `act(command, args, opts)` runs before a 0 exit (or returns a non-zero code). */
function fakeSpawn(act, calls = []) {
  return (command, args, opts) => {
    calls.push({ command, args, opts });
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.pid = 4242; child.kill = () => true;
    setImmediate(async () => {
      let code = 0;
      try { code = (await act(command, args, opts, child)) ?? 0; } catch { code = 1; }
      child.stdout.end(); child.stderr.end(); child.emit('close', code, null);
    });
    return child;
  };
}

const writeCli = (dir, version = HYPERFRAMES_VERSION) => {
  const pkg = path.join(dir, 'node_modules', 'hyperframes');
  fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true }); fs.mkdirSync(path.join(pkg, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'hyperframes', version }));
  fs.writeFileSync(path.join(pkg, 'bin', 'hyperframes.mjs'), '');
  fs.writeFileSync(path.join(pkg, 'dist', 'hyperframe.runtime.iife.js'), 'x'.repeat(1000));
};
const npmInstall = version => (command, args, opts, child) => {
  const prefix = args[args.indexOf('--prefix') + 1];
  assert.ok(args.includes('--ignore-scripts')); assert.equal(args[1], 'ci', 'installs strictly from the shipped lockfile');
  const lock = JSON.parse(fs.readFileSync(path.join(prefix, 'package-lock.json'), 'utf8'));
  assert.equal(lock.packages['node_modules/hyperframes'].version, HYPERFRAMES_VERSION);
  assert.equal(JSON.parse(fs.readFileSync(path.join(prefix, 'package.json'), 'utf8')).dependencies.hyperframes, HYPERFRAMES_VERSION);
  assert.ok(!opts.env.HOME.startsWith(os.homedir() + path.sep + 'Library'), 'never the real app data');
  for (let i = 0; i < 3; i += 1) child.stderr.write(`npm http fetch GET 200 https://registry.npmjs.org/p${i} 5ms\n`);
  writeCli(prefix, version);
};

test('the shipped CLI lockfile pins every package with an integrity hash', () => {
  const packages = Object.entries(CLI_LOCKFILE.packages).filter(([key]) => key);
  assert.equal(CLI_LOCKFILE.packages['node_modules/hyperframes'].version, HYPERFRAMES_VERSION);
  assert.deepEqual(CLI_LOCKFILE.packages[''].dependencies, { hyperframes: HYPERFRAMES_VERSION });
  assert.ok(packages.length > 50);
  for (const [key, entry] of packages) {
    assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//, key);
    assert.match(entry.integrity, /^sha512-/, key);
  }
});

test('ffmpeg lookup order: env, PATH, /opt/homebrew/bin, /usr/local/bin; TR/EN brew hint when missing', () => {
  const dir = tmp('cf-tools-');
  try {
    const envFfmpeg = exe(path.join(dir, 'env', 'ffmpeg'));
    const pathFfmpeg = exe(path.join(dir, 'path', 'ffmpeg'));
    exe(path.join(dir, 'env', 'ffprobe'));
    assert.deepEqual(locateTool('ffmpeg', { env: { HYPERFRAMES_FFMPEG_PATH: envFfmpeg, PATH: path.join(dir, 'path') } }), { path: envFfmpeg, present: true, source: 'env', message: null });
    assert.equal(locateTool('ffprobe', { env: { HYPERFRAMES_FFMPEG_PATH: envFfmpeg, PATH: '' } }).path, path.join(dir, 'env', 'ffprobe'), 'ffprobe beside the env ffmpeg');
    assert.deepEqual(locateTool('ffmpeg', { env: { PATH: `relative:${path.join(dir, 'path')}` } }), { path: pathFfmpeg, present: true, source: 'path', message: null });
    assert.equal(locateTool('ffmpeg', { env: { HYPERFRAMES_FFMPEG_PATH: path.join(dir, 'nope'), PATH: path.join(dir, 'path') } }).source, 'path');
    const both = fakeFs(['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg']);
    assert.equal(locateTool('ffmpeg', { env: { PATH: '/nowhere' }, fs: both }).path, '/opt/homebrew/bin/ffmpeg');
    assert.equal(locateTool('ffmpeg', { env: {}, fs: fakeFs(['/usr/local/bin/ffmpeg']) }).path, '/usr/local/bin/ffmpeg');
    const missing = locateTool('ffmpeg', { env: { PATH: path.join(dir, 'empty') }, fs: fakeFs([]) });
    assert.equal(missing.present, false); assert.equal(missing.message, FFMPEG_MISSING);
    assert.match(FFMPEG_MISSING.tr, /brew install ffmpeg/); assert.match(FFMPEG_MISSING.en, /brew install ffmpeg/);
    assert.throws(() => locateTool('curl'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('ensureRuntime reports ffmpeg through the same lookup and never downloads without download:true', async () => {
  const dir = tmp('cf-ensure-');
  try {
    const layout = runtimeLayout(path.join(dir, 'appdata'));
    const ffmpeg = exe(path.join(dir, 'bin', 'ffmpeg')); exe(path.join(dir, 'bin', 'ffprobe'));
    const calls = [];
    const status = await ensureRuntime({ home: layout.home, cliPath: layout.cliPath, env: { PATH: path.join(dir, 'bin') }, spawnImpl: fakeSpawn(() => {}, calls) });
    assert.equal(status.ffmpeg.path, ffmpeg); assert.equal(status.ffmpeg.source, 'path');
    assert.deepEqual(status.missing, ['cli', 'chrome']); assert.equal(calls.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('installCli needs confirm, prefers the npm beside node, stages and verifies the pinned version', async () => {
  const dir = tmp('cf-install-');
  try {
    const appData = path.join(dir, 'appdata');
    const nodePath = path.join(dir, 'node-runtime', 'bin', 'node');
    exe(nodePath); exe(path.join(dir, 'node-runtime', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
    await assert.rejects(installCli({ appDataDir: appData, nodePath }), error => error.code === 'confirm-required' && error.plan.method === 'bundled' && error.plan.npmDownloadBytes === 0 && error.plan.diskBytes > 0);
    assert.equal(fs.existsSync(appData), false, 'nothing written before confirmation');

    const calls = []; const progress = [];
    const result = await installCli({ appDataDir: appData, confirm: true, nodePath, spawnImpl: fakeSpawn(npmInstall(HYPERFRAMES_VERSION), calls), fetchImpl: () => assert.fail('no download when npm is bundled'), onProgress: p => progress.push(p) });
    const layout = runtimeLayout(appData);
    assert.equal(result.method, 'bundled'); assert.equal(result.version, HYPERFRAMES_VERSION); assert.equal(result.cliPath, layout.cliPath);
    assert.ok(fs.existsSync(layout.cliPath)); assert.ok(result.diskBytes >= 1000);
    assert.equal(calls[0].command, nodePath); assert.match(calls[0].args[0], /npm-cli\.js$/);
    assert.ok(calls[0].opts.env.npm_config_cache.startsWith(layout.toolsDir)); assert.equal(calls[0].opts.env.HOME, layout.home);
    assert.deepEqual([...new Set(progress.map(p => p.stage))], ['install', 'verify', 'done']);
    assert.equal(progress.filter(p => p.stage === 'install').at(-1).packages, 3);
    assert.equal(progress.at(-1).diskBytes, result.diskBytes);
    assert.deepEqual(fs.readdirSync(layout.toolsDir).filter(n => n.startsWith('.')), [], 'no staging left');

    // A wrong version is refused and the working install stays in place.
    await assert.rejects(installCli({ appDataDir: appData, confirm: true, nodePath, spawnImpl: fakeSpawn(npmInstall('0.8.0')) }), error => error.code === 'install-failed');
    assert.equal(JSON.parse(fs.readFileSync(path.join(layout.toolsDir, 'node_modules', 'hyperframes', 'package.json'))).version, HYPERFRAMES_VERSION);
    // npm failing leaves no staging behind.
    await assert.rejects(installCli({ appDataDir: appData, confirm: true, nodePath, spawnImpl: fakeSpawn(() => 1) }), error => error.code === 'install-failed');
    assert.deepEqual(fs.readdirSync(layout.toolsDir).filter(n => n.startsWith('.')), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('installCli without a bundled npm downloads the pinned tarball and checks size and sha512', async () => {
  const dir = tmp('cf-tarball-');
  try {
    const appData = path.join(dir, 'appdata');
    const nodePath = exe(path.join(dir, 'app', 'Resources', 'runtime', 'node'));
    assert.equal(npmSource({ nodePath, toolsDir: runtimeLayout(appData).toolsDir }).kind, 'tarball');
    assert.match(NPM_TARBALL.integrity, /^sha512-/); assert.equal(NPM_TARBALL.url, `https://registry.npmjs.org/npm/-/npm-${NPM_TARBALL.version}.tgz`);
    const bytes = Buffer.from('pretend npm tarball');
    const pinned = { version: '1.2.3', url: 'https://registry.example/npm-1.2.3.tgz', bytes: bytes.length, integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}` };
    const fetchOf = body => async url => { assert.equal(url, pinned.url); return { ok: true, status: 200, body: (async function* () { yield body.subarray(0, 5); yield body.subarray(5); })() }; };
    const spawnImpl = fakeSpawn((command, args, opts, child) => {
      if (command === '/usr/bin/tar') { const dest = args[args.indexOf('-C') + 1]; exe(path.join(dest, 'package', 'bin', 'npm-cli.js')); return 0; }
      return npmInstall(HYPERFRAMES_VERSION)(command, args, opts, child);
    });

    await assert.rejects(installCli({ appDataDir: appData, confirm: true, nodePath, npmTarball: pinned, fetchImpl: fetchOf(Buffer.from('tampered tarball!!!')), spawnImpl }), error => error.code === 'integrity-failed');
    await assert.rejects(installCli({ appDataDir: appData, confirm: true, nodePath, npmTarball: pinned, fetchImpl: fetchOf(Buffer.concat([bytes, bytes])), spawnImpl }), error => error.code === 'integrity-failed');
    const npmDir = path.join(runtimeLayout(appData).toolsDir, 'npm');
    assert.deepEqual(fs.readdirSync(npmDir), [], 'a failed download leaves nothing behind');
    assert.equal(fs.existsSync(runtimeLayout(appData).cliPath), false);

    const progress = [];
    const result = await installCli({ appDataDir: appData, confirm: true, nodePath, npmTarball: pinned, fetchImpl: fetchOf(bytes), spawnImpl, onProgress: p => progress.push(p) });
    assert.equal(result.method, 'tarball'); assert.equal(result.npmDownloadBytes, bytes.length);
    assert.deepEqual(progress.filter(p => p.stage === 'npm-download').map(p => p.bytes), [5, bytes.length]);
    assert.equal(npmSource({ nodePath, toolsDir: runtimeLayout(appData).toolsDir, npmTarball: pinned }).kind, 'cached');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('process tracker records CLI and Chrome groups and startup cleanup kills only recorded groups of ours', async () => {
  const dir = tmp('cf-pids-');
  try {
    const marker = path.join(dir, 'appdata', 'tools', 'hyperframes');
    const stateFile = path.join(marker, 'state', 'render-pids.json');
    let procs = [
      { pid: 100, ppid: 50, pgid: 100, command: `/runtime/node ${marker}/node_modules/hyperframes/bin/hyperframes.mjs render` },
      { pid: 101, ppid: 100, pgid: 101, command: `${marker}/home/user/.cache/hyperframes/chrome/chrome-headless-shell --headless` },
      { pid: 102, ppid: 101, pgid: 101, command: `${marker}/home/user/.cache/hyperframes/chrome/chrome-headless-shell --type=renderer` },
      { pid: 103, ppid: 100, pgid: 103, command: '/usr/bin/some-helper' },
      { pid: 200, ppid: 1, pgid: 200, command: '/Applications/Safari.app/Contents/MacOS/Safari' },
    ];
    const kills = [];
    const tracker = createProcessTracker({ stateFile, markers: [marker], psImpl: async () => procs, killImpl: (pid, sig) => kills.push([pid, sig]), intervalMs: 60_000, ownPid: 1 });
    assert.throws(() => createProcessTracker({ stateFile, markers: ['/'] }), /marker/);
    const run = tracker.track(100);
    await run.scan();
    assert.deepEqual(tracker.recorded().map(g => g.pgid).sort(), [100, 101]);
    // The app quits mid-render: the state file survives. Next start, PID 100 was reused by Safari's group-mate.
    procs = [...procs.filter(p => p.pid !== 100), { pid: 100, ppid: 1, pgid: 100, command: '/Applications/Safari.app/Contents/MacOS/Safari --helper' }];
    const restarted = createProcessTracker({ stateFile, markers: [marker], psImpl: async () => procs, killImpl: (pid, sig) => kills.push([pid, sig]), ownPid: 1 });
    const cleanup = await restarted.cleanupOrphans();
    assert.deepEqual(cleanup, { killed: [101], recorded: 2, kept: 0 });
    assert.deepEqual(kills, [[-101, 'SIGKILL']], 'only the recorded Chrome group; not the reused pid, not Safari, not the unmarked helper');
    assert.deepEqual(restarted.recorded(), []);
    assert.deepEqual(await restarted.cleanupOrphans(), { killed: [], recorded: 0, kept: 0 });

    // A normal finish sweeps leftover Chrome groups of that run and drops its entries.
    kills.length = 0;
    procs = [{ pid: 300, ppid: 50, pgid: 300, command: `${marker}/x` }, { pid: 301, ppid: 300, pgid: 301, command: `${marker}/home/chrome` }];
    const second = tracker.track(300); await second.scan(); procs = procs.filter(p => p.pid !== 300).map(p => ({ ...p, ppid: 1 }));
    assert.deepEqual(await second.finish(), [301]); assert.deepEqual(kills, [[-301, 'SIGKILL']]); assert.deepEqual(tracker.recorded(), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('startup cleanup leaves the records of another live app instance alone', async () => {
  const dir = tmp('cf-pids2-');
  try {
    const marker = path.join(dir, 'appdata', 'tools', 'hyperframes');
    const stateFile = path.join(marker, 'state', 'render-pids.json');
    const procs = [
      { pid: 500, ppid: 1, pgid: 500, command: `/runtime/node ${marker}/node_modules/hyperframes/bin/hyperframes.mjs browser ensure` },
      { pid: 600, ppid: 1, pgid: 600, command: `/runtime/node ${marker}/node_modules/hyperframes/bin/hyperframes.mjs render` },
    ];
    const kills = [];
    const installed = createProcessTracker({ stateFile, markers: [marker], psImpl: async () => procs, killImpl: () => {}, intervalMs: 60_000, ownPid: 4000 });
    installed.track(500);
    const crashed = createProcessTracker({ stateFile, markers: [marker], psImpl: async () => procs, killImpl: () => {}, intervalMs: 60_000, ownPid: 4100 });
    crashed.track(600);
    const dev = createProcessTracker({ stateFile, markers: [marker], psImpl: async () => procs, killImpl: (pid, sig) => kills.push([pid, sig]), ownPid: 4200, isAlive: pid => pid === 4000 });
    const result = await dev.cleanupOrphans();
    assert.deepEqual(result, { killed: [600], recorded: 2, kept: 1 });
    assert.deepEqual(kills, [[-600, 'SIGKILL']], "the live instance's job keeps running");
    assert.deepEqual(dev.recorded().map(g => [g.pgid, g.server]), [[500, 4000]]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('runtime jobs can be cancelled; a stalled npm download times out; stale staging folders are removed', async () => {
  const dir = tmp('cf-cancel-');
  try {
    const appData = path.join(dir, 'appdata');
    const nodePath = path.join(dir, 'node-runtime', 'bin', 'node'); exe(nodePath); exe(path.join(dir, 'node-runtime', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
    // npm that never exits until it is signalled.
    const spawnImpl = (command, args, opts) => {
      const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.pid = 4343;
      child.kill = () => { setImmediate(() => child.emit('close', null, 'SIGTERM')); return true; };
      return child;
    };
    const tracked = [];
    const runtime = createHyperframesRuntime({ appDataDir: appData, nodePath, env: { PATH: '' }, deps: { install: { spawnImpl, killImpl: () => { throw new Error('no group'); } }, tracker: { psImpl: async () => [], killImpl: () => { throw new Error('no group'); } } } });
    const call = async body => { let status = 0, value = null; const res = { status(code) { status = code; return this; }, json(v) { value = v; return this; } }; await runtime.route({ method: 'POST', body }, res); return { status, value }; };
    assert.equal((await call({ action: 'cancel' })).value.cancelled, false, 'nothing to cancel');
    assert.equal((await call({ action: 'install-cli', confirm: true })).status, 202);
    await new Promise(resolve => setTimeout(resolve, 10));
    const recorded = runtime.tracker.recorded(); tracked.push(...recorded);
    assert.deepEqual(tracked.map(g => g.pgid), [4343], 'the npm process group is recorded for orphan cleanup');
    assert.equal((await call({ action: 'cancel' })).value.cancelled, true);
    while (runtime.job.state === 'running') await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(runtime.job.state, 'failed'); assert.equal(runtime.job.error.code, 'cancelled');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(runtime.tracker.recorded(), [], 'finished children leave no records');
    assert.ok(!fs.readdirSync(runtimeLayout(appData).toolsDir).some(name => name.startsWith('.install-')), 'staging removed');

    // Stalled registry: the body never ends; the download timeout fails the job instead of hanging it.
    const stalled = (url, { signal }) => Promise.resolve({ ok: true, status: 200, body: (async function* () { yield Buffer.from('x'); await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))); })() });
    const keepAlive = setInterval(() => {}, 1_000); // AbortSignal.timeout does not hold the event loop open
    try {
      await assert.rejects(installCli({ appDataDir: path.join(dir, 'other'), confirm: true, nodePath: path.join(dir, 'bare', 'bin', 'node'), fetchImpl: stalled, spawnImpl, killImpl: () => { throw new Error('no group'); }, downloadTimeoutMs: 30 }), error => error.code === 'timeout');
    } finally { clearInterval(keepAlive); }

    const toolsDir = path.join(dir, 'stale');
    fs.mkdirSync(path.join(toolsDir, '.install-0123abcd'), { recursive: true });
    fs.mkdirSync(path.join(toolsDir, 'npm', '.staging-0123abcd'), { recursive: true });
    fs.writeFileSync(path.join(toolsDir, 'npm', '.npm-0123abcd.tgz'), 'x');
    fs.mkdirSync(path.join(toolsDir, 'node_modules'));
    assert.deepEqual(removeStaleStaging({ toolsDir, now: () => Date.now() }), [], 'fresh folders may belong to a running install');
    const removed = removeStaleStaging({ toolsDir, now: () => Date.now() + 3_600_000 });
    assert.equal(removed.length, 3);
    assert.ok(fs.existsSync(path.join(toolsDir, 'node_modules')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('runtime route: status, confirmation gate, install job with progress, Chrome only after confirm', async () => {
  const dir = tmp('cf-route-');
  try {
    const appData = path.join(dir, 'appdata');
    const nodePath = path.join(dir, 'node-runtime', 'bin', 'node'); exe(nodePath); exe(path.join(dir, 'node-runtime', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
    const calls = [];
    const spawnImpl = fakeSpawn((command, args, opts) => {
      if (args.includes('ci')) return npmInstall(HYPERFRAMES_VERSION)(command, args, opts, { stderr: new PassThrough() });
      if (args.includes('browser')) { exe(runtimeLayout(appData).chromePath); return 0; }
      return 1;
    }, calls);
    const runtime = createHyperframesRuntime({ appDataDir: appData, nodePath, env: { PATH: '' }, deps: { install: { spawnImpl }, ensure: { spawnImpl, killImpl: () => {} }, tracker: { psImpl: async () => [], killImpl: () => {} } } });
    const call = async (method, body) => {
      let status = 0, value = null; const res = { status(code) { status = code; return this; }, json(v) { value = v; return this; } };
      await runtime.route({ method, body }, res); return { status, value };
    };
    let r = await call('GET');
    assert.equal(r.status, 200); assert.ok(r.value.status.missing.includes('cli')); assert.equal(r.value.plans['install-cli'].method, 'bundled'); assert.ok(r.value.plans['download-chrome'].downloadBytes > 90e6);
    r = await call('POST', { action: 'install-cli' });
    assert.equal(r.status, 409); assert.equal(r.value.code, 'confirm-required'); assert.equal(calls.length, 0);
    r = await call('POST', { action: 'download-chrome', confirm: 'yes' });
    assert.equal(r.status, 409); assert.equal(calls.length, 0);
    assert.equal((await call('POST', { action: 'rm -rf', confirm: true })).status, 400);
    r = await call('POST', { action: 'install-cli', confirm: true });
    assert.equal(r.status, 202); assert.equal(r.value.job.kind, 'install-cli');
    assert.equal((await call('POST', { action: 'install-cli', confirm: true })).status, 409, 'one job at a time');
    while (runtime.job.state === 'running') await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(runtime.job.state, 'done', JSON.stringify(runtime.job.error)); assert.equal(runtime.job.result.version, HYPERFRAMES_VERSION);
    r = await call('POST', { action: 'download-chrome', confirm: true });
    assert.equal(r.status, 202);
    while (runtime.job.state === 'running') await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(runtime.job.state, 'done', JSON.stringify(runtime.job.error));
    assert.deepEqual(calls.at(-1).args.slice(1), ['browser', 'ensure']);
    assert.equal(calls.at(-1).opts.env.HOME, runtimeLayout(appData).home);
    r = await call('GET');
    assert.deepEqual(r.value.status.missing, ['ffmpeg', 'ffprobe'].filter(name => !r.value.status[name].present));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
