// First-use HyperFrames runtime for the desktop app: CLI install, Chrome
// download, status, orphan cleanup, and one local API route.
//
// Nothing downloads without { confirm: true }. The packaged app ships only the
// `node` binary (scripts/package-macos.mjs copies BANANA_NODE_RUNTIME, i.e.
// bin/node, to Resources/runtime/node), so there is no npm next to it. The
// installer therefore prefers an npm that sits beside the running node (dev
// runs, a full Node install), then an npm it unpacked before, and otherwise
// downloads the pinned npm tarball and checks its size and sha512 integrity
// before unpacking it. That npm runs `npm ci` against a lockfile shipped with
// the app (cli-lock/package-lock.json: hyperframes@<pinned> and every
// transitive package at an exact version with its sha512), so a later release
// of any dependency is never picked up. The staged tree replaces node_modules
// only after the CLI version checks out.
// Regenerate the lockfile after a HYPERFRAMES_VERSION bump:
//   npm install --package-lock-only --ignore-scripts --save-exact hyperframes@<version>

import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureRuntime, HYPERFRAMES_VERSION, HyperframesError, runtimeLayout, RUNTIME_SIZES } from './render.mjs';
import { createProcessTracker } from './tools.mjs';
import CLI_LOCK from './cli-lock/package-lock.json' with { type: 'json' };

/** The shipped lockfile and the package.json it belongs to. */
export const CLI_LOCKFILE = CLI_LOCK;
export const cliPackageJson = () => ({ name: CLI_LOCK.name, private: true, dependencies: { hyperframes: HYPERFRAMES_VERSION } });

/** npm bundled with Node 24.22.1 (desktop/node-runtime.json); integrity from the registry, size measured. */
export const NPM_TARBALL = Object.freeze({
  version: '11.19.1',
  url: 'https://registry.npmjs.org/npm/-/npm-11.19.1.tgz',
  integrity: 'sha512-ztsxKxt/kkIaAs+2i0GU6I+DRmUdrNasxTZKJe9TCdSjKxlhah/4r/hl5ygMD6XAg1qZ9c2TNomR4qgOydp10g==',
  bytes: 3_002_869,
});
/** Tarballs `npm ci` may fetch from the shipped lockfile (platform-only optional packages are skipped; drives the progress bar only). */
export const EXPECTED_PACKAGE_FETCHES = Math.max(1, Object.values(CLI_LOCK.packages ?? {}).filter(entry => entry?.resolved && !entry.optional).length);
export const INSTALL_TIMEOUT_MS = 15 * 60_000;
/** The ~3 MB npm tarball: a stalled registry connection fails the job instead of hanging it. */
export const NPM_DOWNLOAD_TIMEOUT_MS = 3 * 60_000;
/** Leftover staging folders older than this are from a run that died (quit, crash) and are removed at startup. */
export const STALE_STAGING_MS = INSTALL_TIMEOUT_MS + 5 * 60_000;

/** Disk usage of a tree (bytes, lstat; symlinks not followed). */
export function treeBytes(dir, fsImpl = fs) {
  let total = 0; const stack = [dir];
  while (stack.length) {
    const current = stack.pop(); let entries;
    try { entries = fsImpl.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else { try { total += fsImpl.lstatSync(full).size; } catch { /* vanished */ } }
    }
  }
  return total;
}

/**
 * Which npm the installer will use.
 * @returns {{ kind: 'bundled'|'cached'|'tarball', cliPath: string, version?: string, downloadBytes: number }}
 */
export function npmSource({ nodePath = process.execPath, toolsDir, fs: fsImpl = fs, npmTarball = NPM_TARBALL }) {
  const beside = path.join(path.dirname(path.dirname(nodePath)), 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (fsImpl.existsSync(beside)) return { kind: 'bundled', cliPath: beside, downloadBytes: 0 };
  const cached = path.join(toolsDir, 'npm', npmTarball.version, 'package', 'bin', 'npm-cli.js');
  if (fsImpl.existsSync(cached)) return { kind: 'cached', cliPath: cached, version: npmTarball.version, downloadBytes: 0 };
  return { kind: 'tarball', cliPath: cached, version: npmTarball.version, downloadBytes: npmTarball.bytes };
}

const child = ({ spawnImpl, killImpl = process.kill, command, args, cwd, env, signal, timeoutMs, onLine, tracker }) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new HyperframesError('cancelled', 'Cancelled before start.'));
  let proc;
  try { proc = spawnImpl(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true }); } catch (error) { return reject(new HyperframesError('spawn-failed', error.message)); }
  // Recorded like render processes, so a quit mid-install leaves no npm/tar group behind (cleanupOrphans).
  const tracked = tracker && proc?.pid ? tracker.track(proc.pid) : null;
  let tail = ''; let reason = null; const buffers = { stdout: '', stderr: '' };
  const kill = sig => { try { killImpl(-proc.pid, sig); } catch { try { proc.kill(sig); } catch { /* gone */ } } };
  const stop = why => { if (reason) return; reason = why; kill('SIGTERM'); setTimeout(() => kill('SIGKILL'), 3_000).unref?.(); };
  const timer = setTimeout(() => stop('timeout'), timeoutMs);
  const onAbort = () => stop('cancelled');
  signal?.addEventListener('abort', onAbort, { once: true });
  const feed = stream => chunk => {
    const text = chunk.toString('utf8'); tail = (tail + text).slice(-16_384);
    buffers[stream] += text; const lines = buffers[stream].split(/\r?\n/); buffers[stream] = lines.pop();
    for (const line of lines) if (line) { try { onLine?.(line, stream); } catch { /* ignore */ } }
  };
  proc.stdout?.on('data', feed('stdout')); proc.stderr?.on('data', feed('stderr'));
  const done = fn => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); void tracked?.finish().catch(() => {}); fn(); };
  proc.on('error', error => done(() => reject(new HyperframesError('spawn-failed', error.message))));
  proc.on('close', code => done(() => {
    if (reason) return reject(new HyperframesError(reason, reason === 'timeout' ? 'The install did not finish in time.' : 'Install cancelled.'));
    if (code === 0) return resolve({ tail });
    reject(new HyperframesError('install-failed', `npm exited with ${code}.`, { tail }));
  }));
});

async function downloadNpm({ toolsDir, fetchImpl, spawnImpl, killImpl, signal, onProgress, fs: fsImpl, npmTarball: NPM = NPM_TARBALL, tracker, downloadTimeoutMs = NPM_DOWNLOAD_TIMEOUT_MS }) {
  const base = path.join(toolsDir, 'npm');
  fsImpl.mkdirSync(base, { recursive: true, mode: 0o700 });
  const archive = path.join(base, `.npm-${randomBytes(4).toString('hex')}.tgz`);
  const staging = path.join(base, `.staging-${randomBytes(4).toString('hex')}`);
  try {
    const fetchSignal = AbortSignal.any([signal, AbortSignal.timeout(downloadTimeoutMs)].filter(Boolean));
    const failed = error => {
      if (signal?.aborted) return new HyperframesError('cancelled', 'Install cancelled.');
      if (fetchSignal.aborted) return new HyperframesError('timeout', 'The npm download did not finish in time.');
      return error instanceof HyperframesError ? error : new HyperframesError('download-failed', `npm download failed: ${error?.message ?? error}`);
    };
    let response;
    try { response = await fetchImpl(NPM.url, { signal: fetchSignal, redirect: 'follow' }); } catch (error) { throw failed(error); }
    if (!response.ok || !response.body) throw new HyperframesError('download-failed', `npm download failed (${response.status}).`);
    const hash = createHash('sha512'); let received = 0; const out = fsImpl.createWriteStream(archive, { mode: 0o600 });
    try {
      for await (const chunk of response.body) {
        if (fetchSignal.aborted) throw failed();
        received += chunk.length;
        if (received > NPM.bytes) throw new HyperframesError('integrity-failed', 'The npm download is larger than the pinned tarball.');
        hash.update(chunk);
        if (!out.write(chunk)) await new Promise(r => out.once('drain', r));
        onProgress?.({ stage: 'npm-download', pct: Math.round((received / NPM.bytes) * 100), bytes: received, totalBytes: NPM.bytes });
      }
    } catch (error) { throw failed(error); } finally { await new Promise(r => out.end(r)); }
    const integrity = `sha512-${hash.digest('base64')}`;
    if (received !== NPM.bytes || integrity !== NPM.integrity) throw new HyperframesError('integrity-failed', 'The npm download did not match the pinned integrity hash.');
    fsImpl.mkdirSync(staging, { recursive: true, mode: 0o700 });
    await child({ spawnImpl, command: '/usr/bin/tar', args: ['-xzf', archive, '-C', staging], cwd: base, env: { PATH: '/usr/bin:/bin' }, signal, timeoutMs: 120_000, tracker, killImpl });
    if (!fsImpl.existsSync(path.join(staging, 'package', 'bin', 'npm-cli.js'))) throw new HyperframesError('install-failed', 'The npm archive has no npm-cli.js.');
    const target = path.join(base, NPM.version);
    fsImpl.rmSync(target, { recursive: true, force: true });
    fsImpl.renameSync(staging, target);
    return path.join(target, 'package', 'bin', 'npm-cli.js');
  } finally {
    fsImpl.rmSync(archive, { force: true });
    fsImpl.rmSync(staging, { recursive: true, force: true });
  }
}

/** Remove staging leftovers (`.install-*`, `.old-*`, npm `.staging-*`, `.npm-*.tgz`) older than `maxAgeMs`. */
export function removeStaleStaging({ toolsDir, fs: fsImpl = fs, now = Date.now, maxAgeMs = STALE_STAGING_MS }) {
  const removed = [];
  for (const [dir, pattern] of [[toolsDir, /^\.(install|old)-[0-9a-f]{8}$/], [path.join(toolsDir, 'npm'), /^\.(staging-[0-9a-f]{8}|npm-[0-9a-f]{8}\.tgz)$/]]) {
    let entries;
    try { entries = fsImpl.readdirSync(dir); } catch { continue; }
    for (const name of entries) {
      if (!pattern.test(name)) continue;
      const full = path.join(dir, name);
      try { if (now() - fsImpl.lstatSync(full).mtimeMs < maxAgeMs) continue; fsImpl.rmSync(full, { recursive: true, force: true }); removed.push(full); } catch { /* vanished */ }
    }
  }
  return removed;
}

const installedVersion = (fsImpl, pkgDir) => { try { return JSON.parse(fsImpl.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')).version; } catch { return null; } };

/**
 * Install the pinned HyperFrames CLI into runtimeLayout(appDataDir).toolsDir.
 * Without { confirm: true } it throws `confirm-required` with the plan (method, sizes).
 * @param {object} o
 * @param {string} o.appDataDir app data root (tests: a temp dir)
 * @param {boolean} o.confirm
 * @param {(p:{stage:'npm-download'|'install'|'verify'|'done', pct:number, bytes?:number, totalBytes?:number, packages?:number, diskBytes?:number}) => void} [o.onProgress]
 * @returns {Promise<{ cliPath:string, version:string, method:string, npmDownloadBytes:number, diskBytes:number, elapsedMs:number }>}
 */
export async function installCli({
  appDataDir, confirm = false, nodePath = process.execPath, layout = runtimeLayout(appDataDir),
  fetchImpl = globalThis.fetch, spawnImpl = spawn, onProgress, onLog, signal, timeoutMs = INSTALL_TIMEOUT_MS, fs: fsImpl = fs, now = Date.now, npmTarball = NPM_TARBALL, tracker, downloadTimeoutMs, killImpl,
}) {
  const source = npmSource({ nodePath, toolsDir: layout.toolsDir, fs: fsImpl, npmTarball });
  const plan = { method: source.kind, npmDownloadBytes: source.downloadBytes, downloadBytes: source.downloadBytes + RUNTIME_SIZES.cli.downloadBytes, diskBytes: RUNTIME_SIZES.cli.diskBytes, version: HYPERFRAMES_VERSION };
  if (confirm !== true) throw new HyperframesError('confirm-required', 'Installing the HyperFrames CLI needs confirmation.', { plan });
  const started = now();
  fsImpl.mkdirSync(layout.toolsDir, { recursive: true, mode: 0o700 });
  fsImpl.mkdirSync(layout.home, { recursive: true, mode: 0o700 });
  const npmCli = source.kind === 'tarball' ? await downloadNpm({ toolsDir: layout.toolsDir, fetchImpl, spawnImpl, killImpl, signal, onProgress, fs: fsImpl, npmTarball, tracker, downloadTimeoutMs }) : source.cliPath;
  const staging = path.join(layout.toolsDir, `.install-${randomBytes(4).toString('hex')}`);
  fsImpl.mkdirSync(staging, { mode: 0o700 });
  try {
    if (CLI_LOCK.packages?.['node_modules/hyperframes']?.version !== HYPERFRAMES_VERSION) throw new HyperframesError('install-failed', 'The shipped HyperFrames lockfile does not match the pinned version.');
    fsImpl.writeFileSync(path.join(staging, 'package.json'), JSON.stringify(cliPackageJson()));
    fsImpl.writeFileSync(path.join(staging, 'package-lock.json'), JSON.stringify(CLI_LOCK));
    const env = {
      PATH: [path.dirname(nodePath), '/usr/bin', '/bin'].join(':'), HOME: layout.home, TMPDIR: os.tmpdir(), LANG: 'en_US.UTF-8',
      npm_config_cache: path.join(layout.toolsDir, 'npm-cache'), npm_config_userconfig: path.join(layout.toolsDir, 'npmrc'),
      npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false',
    };
    let packages = 0;
    onProgress?.({ stage: 'install', pct: 0, packages, expectedPackages: EXPECTED_PACKAGE_FETCHES });
    const args = [npmCli, 'ci', '--prefix', staging, '--ignore-scripts', '--no-audit', '--no-fund', '--progress=false', '--loglevel=http'];
    await child({ spawnImpl, killImpl, command: nodePath, args, cwd: staging, env, signal, timeoutMs, tracker, onLine: (line, stream) => {
      if (/\bhttp fetch GET 200\b/.test(line)) { packages += 1; onProgress?.({ stage: 'install', pct: Math.min(95, Math.round((packages / EXPECTED_PACKAGE_FETCHES) * 95)), packages, expectedPackages: EXPECTED_PACKAGE_FETCHES }); }
      onLog?.(line, stream);
    } });
    onProgress?.({ stage: 'verify', pct: 97 });
    const stagedPkg = path.join(staging, 'node_modules', 'hyperframes');
    const version = installedVersion(fsImpl, stagedPkg);
    if (version !== HYPERFRAMES_VERSION || !fsImpl.existsSync(path.join(stagedPkg, 'bin', 'hyperframes.mjs')) || !fsImpl.existsSync(path.join(stagedPkg, 'dist', 'hyperframe.runtime.iife.js')))
      throw new HyperframesError('install-failed', `Installed hyperframes ${version ?? 'nothing'}, expected ${HYPERFRAMES_VERSION}.`);
    const target = path.join(layout.toolsDir, 'node_modules');
    const old = path.join(layout.toolsDir, `.old-${randomBytes(4).toString('hex')}`);
    if (fsImpl.existsSync(target)) fsImpl.renameSync(target, old);
    fsImpl.renameSync(path.join(staging, 'node_modules'), target);
    for (const file of ['package.json', 'package-lock.json']) if (fsImpl.existsSync(path.join(staging, file))) fsImpl.renameSync(path.join(staging, file), path.join(layout.toolsDir, file));
    fsImpl.rmSync(old, { recursive: true, force: true });
    fsImpl.rmSync(env.npm_config_cache, { recursive: true, force: true });
    const diskBytes = treeBytes(target, fsImpl);
    onProgress?.({ stage: 'done', pct: 100, diskBytes });
    return { cliPath: layout.cliPath, version, method: source.kind, npmDownloadBytes: source.downloadBytes, diskBytes, elapsedMs: now() - started };
  } finally {
    fsImpl.rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * Runtime service for the desktop server: status, confirmed install/download
 * jobs with progress, the render process tracker, and an API route handler.
 *
 * Route (mounted by main.mjs at /api/content-factory/hyperframes-runtime):
 *   GET  → { status, job }
 *   POST { action: 'install-cli' | 'download-chrome', confirm: true } → 202 { job }
 *        without confirm → 409 { error, plan }
 *   POST { action: 'cancel' } → 200 { cancelled, job }
 */
export function createHyperframesRuntime({ appDataDir, nodePath = process.execPath, env = process.env, deps = {} }) {
  const layout = runtimeLayout(appDataDir);
  const tracker = createProcessTracker({ stateFile: path.join(layout.toolsDir, 'state', 'render-pids.json'), markers: [layout.toolsDir], ...deps.tracker });
  let job = null;
  const status = () => ensureRuntime({ home: layout.home, cliPath: layout.cliPath, nodePath, env, fs: deps.fs });
  const start = (kind, run) => {
    if (job?.state === 'running') throw new HyperframesError('busy', 'Another runtime job is running.');
    const current = { id: randomBytes(6).toString('hex'), kind, state: 'running', progress: { stage: 'starting', pct: 0 }, startedAt: Date.now(), result: null, error: null };
    const abort = new AbortController();
    Object.defineProperty(current, 'abort', { value: abort, enumerable: false });
    job = current;
    run(p => { current.progress = p; }, abort.signal)
      .then(result => { current.state = 'done'; current.result = result; current.progress = { stage: 'done', pct: 100 }; })
      .catch(error => {
        const code = abort.signal.aborted ? 'cancelled' : error.code || 'failed';
        current.state = 'failed'; current.error = { code, message: code === 'cancelled' ? 'Cancelled.' : error.message };
      });
    return current;
  };
  const installPlan = () => {
    const source = npmSource({ nodePath, toolsDir: layout.toolsDir, fs: deps.fs ?? fs });
    return { method: source.kind, npmDownloadBytes: source.downloadBytes, downloadBytes: source.downloadBytes + RUNTIME_SIZES.cli.downloadBytes, diskBytes: RUNTIME_SIZES.cli.diskBytes, version: HYPERFRAMES_VERSION };
  };
  const plans = async () => {
    const s = await status();
    return {
      'install-cli': installPlan(),
      'download-chrome': { downloadBytes: s.chrome.downloadBytes, diskBytes: s.chrome.diskBytes },
    };
  };
  const service = {
    layout, tracker,
    status,
    get job() { return job; },
    cleanupOrphans: async () => {
      const result = await tracker.cleanupOrphans();
      return { ...result, removedStaging: removeStaleStaging({ toolsDir: layout.toolsDir, fs: deps.fs ?? fs }) };
    },
    installCli: ({ confirm } = {}) => {
      if (confirm !== true) throw new HyperframesError('confirm-required', 'Installing the HyperFrames CLI needs confirmation.');
      return start('install-cli', (onProgress, signal) => installCli({ appDataDir, confirm: true, nodePath, layout, onProgress, signal, tracker, ...deps.install }));
    },
    downloadChrome: ({ confirm } = {}) => {
      if (confirm !== true) throw new HyperframesError('confirm-required', 'Downloading Chrome needs confirmation.');
      return start('download-chrome', (onProgress, signal) => ensureRuntime({ home: layout.home, cliPath: layout.cliPath, nodePath, env, download: true, tracker, onProgress, signal, ...deps.ensure }));
    },
    /** Stops the running install/download job (its npm, tar or CLI process group is killed). */
    cancel: () => {
      if (job?.state !== 'running') return false;
      job.abort.abort();
      return true;
    },
    route: async (req, res) => {
      try {
        if (req.method === 'GET') return res.status(200).json({ status: await status(), job, plans: await plans() });
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
        const { action, confirm } = req.body || {};
        if (action === 'cancel') return res.status(200).json({ cancelled: service.cancel(), job });
        if (action !== 'install-cli' && action !== 'download-chrome') return res.status(400).json({ error: 'Unknown action.' });
        if (confirm !== true) return res.status(409).json({ error: 'Confirmation required.', code: 'confirm-required', plan: (await plans())[action] });
        const started = action === 'install-cli' ? service.installCli({ confirm }) : service.downloadChrome({ confirm });
        return res.status(202).json({ job: started });
      } catch (error) {
        return res.status(error.code === 'busy' ? 409 : 400).json({ error: error.message, code: error.code || 'failed' });
      }
    },
  };
  return service;
}
