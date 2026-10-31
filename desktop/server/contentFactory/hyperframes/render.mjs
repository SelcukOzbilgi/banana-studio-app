// Run the pinned HyperFrames CLI as a child process: render, check, and the
// one-time Chrome download. Mirrors runClaudeCli: injected spawn, minimal
// environment, cancel via AbortSignal, SIGTERM then SIGKILL to the whole
// process group (the CLI starts several headless Chrome workers).
//
// Nothing here downloads on its own. ensureRuntime() only reports unless it
// is called with { download: true }, and render refuses to start without an
// existing Chrome, so the CLI can never fall back to a silent download or to
// the user's own Google Chrome.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FFMPEG_MISSING, locateTool } from './tools.mjs';

export const HYPERFRAMES_VERSION = '0.8.221';
/** chrome-headless-shell pinned by hyperframes 0.8.221 (CHROME_VERSION in its dist). */
export const CHROME_HEADLESS_SHELL_VERSION = '152.0.7977.30';
/**
 * Sizes measured on 2026-10-31 (macOS arm64). Chrome: HTTP Content-Length of
 * the chrome-for-testing zip and `du` of the unpacked cache. CLI: npm install
 * of hyperframes@0.8.221 (`du` of node_modules; tarball total from 07 §2.4).
 */
export const RUNTIME_SIZES = Object.freeze({
  chrome: { downloadBytes: 97_532_843, diskBytes: 202_039_296 },
  cli: { downloadBytes: 31_400_000, diskBytes: 120_586_240 },
});
export const STUDIO_BUNDLE_IDS = Object.freeze(['dev.hyperframes.desktop', 'dev.hyperframes.desktop.canary']);
export const RENDER_TIMEOUT_MS = 30 * 60_000;
export const ENSURE_TIMEOUT_MS = 15 * 60_000;
export const CHECK_TIMEOUT_MS = 5 * 60_000;
export const QUALITIES = Object.freeze(['draft', 'standard', 'high']);
const TAIL_BYTES = 64 * 1024;
const FOUR_K_PRESETS = new Set(['landscape-4k', 'portrait-4k', 'square-4k', '4k', 'uhd', '4k-square']);
const RESOLUTION_PRESETS = new Set(['landscape', 'portrait', 'square', '1080p', '1080p-square', 'square-1080p', ...FOUR_K_PRESETS]);

export class HyperframesError extends Error {
  constructor(code, message, extra = {}) { super(message); this.name = 'HyperframesError'; this.code = code; Object.assign(this, extra); }
}

const executable = (fsImpl, file) => {
  try { if (!fsImpl.statSync(file).isFile()) return false; fsImpl.accessSync(file, fs.constants.X_OK); return true; } catch { return false; }
};
const absolute = (name, value) => {
  if (typeof value !== 'string' || !value || value.includes('\0') || !path.isAbsolute(value)) throw new HyperframesError('bad-path', `${name} must be an absolute path.`);
  return path.normalize(value);
};

/**
 * Where the app keeps the runtime. Pure: computes paths, creates nothing.
 * Chrome lands under `<home>/.cache/hyperframes/chrome` because the CLI
 * derives every cache from os.homedir(); the child gets HOME=<home>.
 */
export function runtimeLayout(appDataDir = path.join(os.homedir(), 'Library', 'Application Support', 'Banana Studio'), { arch = process.arch } = {}) {
  const toolsDir = path.join(appDataDir, 'tools', 'hyperframes');
  const home = path.join(toolsDir, 'home');
  const pkg = path.join(toolsDir, 'node_modules', 'hyperframes');
  return {
    toolsDir, home,
    cliPath: path.join(pkg, 'bin', 'hyperframes.mjs'),
    runtimeScriptPath: path.join(pkg, 'dist', 'hyperframe.runtime.iife.js'),
    chromePath: managedChromePath(home, { arch }),
    installCommand: ['npm', 'install', '--prefix', toolsDir, '--ignore-scripts', '--no-audit', '--no-fund', `hyperframes@${HYPERFRAMES_VERSION}`],
  };
}

/** Path of the chrome-headless-shell that `hyperframes browser ensure` installs under `home`. */
export function managedChromePath(home, { arch = process.arch } = {}) {
  const [platformDir, folder] = arch === 'arm64' ? ['mac_arm', 'chrome-headless-shell-mac-arm64'] : ['mac', 'chrome-headless-shell-mac-x64'];
  return path.join(home, '.cache', 'hyperframes', 'chrome', 'chrome-headless-shell', `${platformDir}-${CHROME_HEADLESS_SHELL_VERSION}`, folder, 'chrome-headless-shell');
}

/** Child environment: nothing inherited, telemetry/updates/self-installs off. */
export function hyperframesEnv({ home, nodePath = process.execPath, browserPath, ffmpegPath, ffprobePath, tmpDir = os.tmpdir() }) {
  const dirs = [path.dirname(nodePath), ffmpegPath && path.dirname(ffmpegPath), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].filter(Boolean);
  const env = {
    PATH: [...new Set(dirs)].join(':'),
    HOME: absolute('home', home), TMPDIR: tmpDir, LANG: 'en_US.UTF-8',
    HYPERFRAMES_NO_TELEMETRY: '1', DO_NOT_TRACK: '1',
    HYPERFRAMES_NO_UPDATE_CHECK: '1', HYPERFRAMES_NO_AUTO_INSTALL: '1',
    HYPERFRAMES_SKIP_SKILLS: '1', HYPERFRAMES_NO_OPTIONAL_INSTALL: '1',
  };
  if (browserPath) env.HYPERFRAMES_BROWSER_PATH = browserPath;
  if (ffmpegPath) env.HYPERFRAMES_FFMPEG_PATH = ffmpegPath;
  if (ffprobePath) env.HYPERFRAMES_FFPROBE_PATH = ffprobePath;
  return env;
}

const is4k = ({ resolution, width, height }) => FOUR_K_PRESETS.has(resolution) || Math.max(width || 0, height || 0) >= 3840;

/**
 * argv for `hyperframes render`. Always mp4 + --sdr; quality defaults to high
 * (libx264 CRF 15). --gpu (VideoToolbox, bitrate from the composition size) is
 * dropped at 4K, where it would encode at ~15 Mbit/s (07 §1.1).
 * @returns {{ args: string[], warnings: string[] }}
 */
export function buildRenderArgs({ projectDir, outputPath, fps = 30, quality = 'high', workers, resolution, gpu = false, width, height, strict = false }) {
  const warnings = [];
  if (!QUALITIES.includes(quality)) throw new HyperframesError('bad-option', `quality must be one of ${QUALITIES.join(', ')}.`);
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) throw new HyperframesError('bad-option', 'fps must be an integer 1..120.');
  if (resolution !== undefined && !RESOLUTION_PRESETS.has(resolution)) throw new HyperframesError('bad-option', 'Unknown resolution preset.');
  const args = ['render', absolute('projectDir', projectDir), '--output', absolute('outputPath', outputPath), '--format', 'mp4', '--quality', quality, '--sdr', '--fps', String(fps)];
  if (workers !== undefined) {
    if (workers !== 'auto' && !(Number.isInteger(workers) && workers >= 1 && workers <= 32)) throw new HyperframesError('bad-option', 'workers must be auto or 1..32.');
    args.push('--workers', String(workers));
  }
  if (resolution) args.push('--resolution', resolution);
  if (gpu) {
    if (is4k({ resolution, width, height })) warnings.push('GPU encoding is disabled at 4K; using libx264.');
    else args.push('--gpu');
  }
  if (strict) args.push('--strict');
  return { args, warnings };
}

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
/** Parse one `@hf-progress {json}` line from render stdout; null for anything else. */
export function parseProgressLine(line) {
  const match = String(line).replace(ANSI, '').trim().match(/^@hf-progress\s+(\{.*\})$/);
  if (!match) return null;
  try {
    const data = JSON.parse(match[1]);
    if (typeof data.pct !== 'number') return null;
    const out = { stage: String(data.code || 'unknown'), pct: Math.max(0, Math.min(100, data.pct)) };
    if (Number.isFinite(data.done)) out.done = data.done;
    if (Number.isFinite(data.total)) out.total = data.total;
    return out;
  } catch { return null; }
}

const tail = (buffer, chunk) => { const next = buffer + chunk; return next.length > TAIL_BYTES ? next.slice(-TAIL_BYTES) : next; };

/**
 * Spawn the CLI once. Resolves { code, stdout, stderr } (tails) on exit 0,
 * or on any exit when `allowFailure` is set; rejects HyperframesError with
 * code cancelled | timeout | spawn-failed | exit-code otherwise.
 */
export function runHyperframes({ cliPath, nodePath = process.execPath, args, cwd, env, spawnImpl = spawn, killImpl = process.kill, signal, timeoutMs = RENDER_TIMEOUT_MS, killGraceMs = 5_000, onLine, allowFailure = false, tracker }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new HyperframesError('cancelled', 'Cancelled before start.'));
    let child;
    try {
      child = spawnImpl(absolute('nodePath', nodePath), [absolute('cliPath', cliPath), ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    } catch (error) { return reject(new HyperframesError('spawn-failed', `Could not start the HyperFrames CLI: ${error.message}`)); }
    // Optional createProcessTracker(): records this group and Chrome's own groups for orphan cleanup.
    const tracked = tracker && child?.pid ? tracker.track(child.pid) : null;
    let stdout = ''; let stderr = ''; let settled = false; let stopReason = null; let killTimer = null;
    const lines = { stdout: '', stderr: '' };
    const feed = (stream, chunk) => {
      const text = chunk.toString('utf8');
      if (stream === 'stdout') stdout = tail(stdout, text); else stderr = tail(stderr, text);
      if (!onLine) return;
      lines[stream] += text;
      const parts = lines[stream].split(/\r?\n|\r/);
      lines[stream] = parts.pop();
      for (const line of parts) if (line) { try { onLine(line, stream); } catch { /* a listener must not kill the run */ } }
    };
    const signalGroup = sig => {
      try { killImpl(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* already gone */ } }
    };
    const stop = reason => {
      if (stopReason || settled) return;
      stopReason = reason;
      signalGroup('SIGTERM');
      killTimer = setTimeout(() => signalGroup('SIGKILL'), killGraceMs);
    };
    // Both timers are cleared on close/error; the child keeps the loop alive anyway.
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    const onAbort = () => stop('cancelled');
    signal?.addEventListener('abort', onAbort, { once: true });
    const finish = (fn) => {
      if (settled) return; settled = true;
      clearTimeout(timer); clearTimeout(killTimer); signal?.removeEventListener('abort', onAbort);
      // After a stop, sweep any Chrome worker that outlived the CLI itself.
      if (stopReason) signalGroup('SIGKILL');
      if (tracked) tracked.finish().catch(() => {}).finally(fn); else fn();
    };
    child.stdout?.on('data', c => feed('stdout', c));
    child.stderr?.on('data', c => feed('stderr', c));
    child.on('error', error => finish(() => reject(new HyperframesError('spawn-failed', `Could not start the HyperFrames CLI: ${error.message}`, { stderr }))));
    child.on('close', (code, sig) => finish(() => {
      for (const stream of ['stdout', 'stderr']) if (onLine && lines[stream]) { try { onLine(lines[stream], stream); } catch { /* ignore */ } }
      if (stopReason === 'cancelled') return reject(new HyperframesError('cancelled', 'Render cancelled.', { stdout, stderr }));
      if (stopReason === 'timeout') return reject(new HyperframesError('timeout', `The HyperFrames CLI did not finish within ${Math.round(timeoutMs / 1000)}s.`, { stdout, stderr }));
      if (code === 0 || allowFailure) return resolve({ code, signal: sig, stdout, stderr });
      reject(new HyperframesError('exit-code', `The HyperFrames CLI exited with ${code ?? sig}.`, { exitCode: code, stdout, stderr }));
    }));
  });
}

function requireRuntime({ fsImpl, cliPath, browserPath, ffmpegPath, ffprobePath }) {
  if (!fsImpl.existsSync(absolute('cliPath', cliPath))) throw new HyperframesError('runtime-missing', 'The HyperFrames CLI is not installed.', { missing: 'cli' });
  if (!browserPath || !executable(fsImpl, absolute('browserPath', browserPath))) throw new HyperframesError('runtime-missing', 'Chrome for rendering is not installed; run ensureRuntime({ download: true }) first.', { missing: 'chrome' });
  if (!ffmpegPath || !executable(fsImpl, absolute('ffmpegPath', ffmpegPath))) throw new HyperframesError('runtime-missing', 'ffmpeg was not found.', { missing: 'ffmpeg' });
  if (!ffprobePath || !executable(fsImpl, absolute('ffprobePath', ffprobePath))) throw new HyperframesError('runtime-missing', 'ffprobe was not found.', { missing: 'ffprobe' });
}

/**
 * Render a composed project to MP4.
 * Writes to a hidden partial file next to `outputPath` and renames it on
 * success, so a cancelled or failed render never leaves a half-written MP4.
 * @param {object} o
 * @param {string} o.projectDir composed project (index.html inside)
 * @param {string} o.outputPath absolute .mp4 path; its folder must exist
 * @param {string} o.cliPath bin/hyperframes.mjs of the pinned package
 * @param {string} o.home HOME for the child (cache root)
 * @param {string} o.browserPath chrome-headless-shell (must exist)
 * @param {string} o.ffmpegPath @param {string} o.ffprobePath
 * @param {(p:{stage:string,pct:number,done?:number,total?:number}) => void} [o.onProgress]
 * @param {(line:string, stream:'stdout'|'stderr') => void} [o.onLog]
 * @returns {Promise<{ outputPath: string, elapsedMs: number, bytes: number, warnings: string[] }>}
 */
export async function renderProject({
  projectDir, outputPath, cliPath, nodePath = process.execPath, home, browserPath, ffmpegPath, ffprobePath,
  fps = 30, quality = 'high', workers, resolution, gpu = false, width, height, strict = false,
  onProgress, onLog, signal, timeoutMs = RENDER_TIMEOUT_MS, killGraceMs = 5_000,
  spawnImpl = spawn, killImpl = process.kill, fs: fsImpl = fs, now = Date.now, tracker,
}) {
  const dir = absolute('projectDir', projectDir);
  const output = absolute('outputPath', outputPath);
  if (path.extname(output).toLowerCase() !== '.mp4') throw new HyperframesError('bad-path', 'outputPath must end in .mp4.');
  if (!fsImpl.existsSync(path.join(dir, 'index.html'))) throw new HyperframesError('bad-project', 'The project has no index.html.');
  if (!fsImpl.statSync(path.dirname(output)).isDirectory()) throw new HyperframesError('bad-path', 'The output folder does not exist.');
  requireRuntime({ fsImpl, cliPath, browserPath, ffmpegPath, ffprobePath });
  const partial = path.join(path.dirname(output), `.${path.basename(output, '.mp4')}.partial-${randomBytes(4).toString('hex')}.mp4`);
  const { args, warnings } = buildRenderArgs({ projectDir: dir, outputPath: partial, fps, quality, workers, resolution, gpu, width, height, strict });
  const env = hyperframesEnv({ home, nodePath, browserPath, ffmpegPath, ffprobePath });
  const started = now();
  let lastPct = -1;
  const onLine = (line, stream) => {
    const progress = stream === 'stdout' ? parseProgressLine(line) : null;
    if (progress) {
      // Several workers report out of order; never move the bar backwards.
      if (progress.pct < lastPct) progress.pct = lastPct;
      lastPct = progress.pct;
      onProgress?.(progress);
    } else onLog?.(line.replace(ANSI, ''), stream);
  };
  try {
    await runHyperframes({ cliPath, nodePath, args, cwd: dir, env, spawnImpl, killImpl, signal, timeoutMs, killGraceMs, onLine, tracker });
    let stat;
    try { stat = fsImpl.statSync(partial); } catch { stat = null; }
    if (!stat?.isFile() || stat.size === 0) throw new HyperframesError('no-output', 'The CLI finished but wrote no video.');
    fsImpl.renameSync(partial, output);
    onProgress?.({ stage: 'done', pct: 100 });
    return { outputPath: output, elapsedMs: now() - started, bytes: stat.size, warnings };
  } finally {
    fsImpl.rmSync(partial, { force: true });
  }
}

/** `hyperframes check --json` on a project; resolves the parsed report. */
export async function checkProject({ projectDir, cliPath, nodePath = process.execPath, home, browserPath, ffmpegPath, ffprobePath, signal, timeoutMs = CHECK_TIMEOUT_MS, spawnImpl = spawn, killImpl = process.kill, tracker }) {
  const dir = absolute('projectDir', projectDir);
  const env = hyperframesEnv({ home, nodePath, browserPath, ffmpegPath, ffprobePath });
  const { code, stdout, stderr } = await runHyperframes({ cliPath, nodePath, args: ['check', '--json', dir], cwd: dir, env, spawnImpl, killImpl, signal, timeoutMs, allowFailure: true, tracker });
  const start = stdout.indexOf('{');
  let report;
  try { report = JSON.parse(stdout.slice(start)); } catch { throw new HyperframesError('bad-output', 'hyperframes check did not print a JSON report.', { exitCode: code, stderr }); }
  return { ok: report.ok === true, exitCode: code, report };
}

function cliVersion(fsImpl, cliPath) {
  try { return JSON.parse(fsImpl.readFileSync(path.join(path.dirname(path.dirname(cliPath)), 'package.json'), 'utf8')).version ?? null; } catch { return null; }
}

/**
 * Report what the renderer needs and what is missing. Downloads only when
 * called with { download: true }, and then only Chrome (through the CLI's own
 * `browser ensure`, into `<home>/.cache/hyperframes/chrome`). The CLI itself
 * and ffmpeg are never installed here: the CLI never downloads ffmpeg, and
 * installing the CLI is an integrator decision (runtimeLayout().installCommand).
 */
export async function ensureRuntime({
  home, cliPath, nodePath = process.execPath, browserPath, ffmpegPath, ffprobePath, download = false,
  onProgress, onLog, signal, timeoutMs = ENSURE_TIMEOUT_MS, spawnImpl = spawn, killImpl = process.kill, fs: fsImpl = fs, arch = process.arch,
  env: lookupEnv = process.env, tracker,
}) {
  const inspect = () => {
    const cliPresent = !!cliPath && fsImpl.existsSync(cliPath);
    const version = cliPresent ? cliVersion(fsImpl, cliPath) : null;
    const chromeAt = browserPath || managedChromePath(absolute('home', home), { arch });
    const chromePresent = executable(fsImpl, chromeAt);
    const ffmpeg = locateTool('ffmpeg', { configured: ffmpegPath, env: lookupEnv, fs: fsImpl });
    const ffprobe = locateTool('ffprobe', { configured: ffprobePath, env: lookupEnv, fs: fsImpl });
    const cli = { present: cliPresent, path: cliPath ?? null, version, expectedVersion: HYPERFRAMES_VERSION, versionOk: version === HYPERFRAMES_VERSION, downloadBytes: cliPresent ? 0 : RUNTIME_SIZES.cli.downloadBytes, diskBytes: RUNTIME_SIZES.cli.diskBytes };
    const chrome = { present: chromePresent, path: chromeAt, source: browserPath ? 'configured' : 'managed', version: CHROME_HEADLESS_SHELL_VERSION, downloadBytes: chromePresent ? 0 : RUNTIME_SIZES.chrome.downloadBytes, diskBytes: RUNTIME_SIZES.chrome.diskBytes };
    const missing = [!cli.present && 'cli', cli.present && !cli.versionOk && 'cli-version', !chrome.present && 'chrome', !ffmpeg.present && 'ffmpeg', !ffprobe.present && 'ffprobe'].filter(Boolean);
    return {
      ready: missing.length === 0, missing, cli, chrome,
      ffmpeg: { ...ffmpeg, hint: ffmpeg.present ? null : 'Install ffmpeg (brew install ffmpeg) or set its path; the HyperFrames CLI does not download it.' },
      ffprobe: { ...ffprobe, hint: ffprobe.present ? null : 'ffprobe ships with ffmpeg.', message: ffprobe.present ? null : FFMPEG_MISSING },
      downloadBytes: cli.downloadBytes + chrome.downloadBytes,
      downloaded: false,
    };
  };
  const before = inspect();
  if (!download || before.chrome.present || browserPath) return before;
  if (!before.cli.present) throw new HyperframesError('runtime-missing', 'Install the HyperFrames CLI before downloading Chrome.', { missing: 'cli' });
  const env = hyperframesEnv({ home, nodePath, ffmpegPath: before.ffmpeg.path ?? undefined, ffprobePath: before.ffprobe.path ?? undefined });
  onProgress?.({ stage: 'chrome-download', pct: 0, bytes: RUNTIME_SIZES.chrome.downloadBytes });
  await runHyperframes({ cliPath, nodePath, args: ['browser', 'ensure'], cwd: home, env, spawnImpl, killImpl, signal, timeoutMs, tracker, onLine: (line, stream) => onLog?.(line.replace(ANSI, ''), stream) });
  const after = inspect();
  if (!after.chrome.present) throw new HyperframesError('download-failed', 'Chrome download finished but the browser is not where it was expected.', { expected: after.chrome.path });
  onProgress?.({ stage: 'chrome-download', pct: 100 });
  return { ...after, downloaded: true };
}

/**
 * How to open a composed project in the HyperFrames desktop app (Studio) for
 * fine retouching. Returns the command; never runs it. Same as the CLI's
 * `hyperframes open` on macOS (`open -b <bundle id> <dir>`), minus its agent
 * hand-off file. compose.mjs already writes the hyperframes.json it needs.
 */
export function studioOpenCommand(projectDir, { fs: fsImpl = fs, homeDir = os.homedir() } = {}) {
  const dir = absolute('projectDir', projectDir);
  const appPaths = ['/Applications/HyperFrames.app', path.join(homeDir, 'Applications', 'HyperFrames.app')];
  const appPath = appPaths.find(p => fsImpl.existsSync(p)) ?? null;
  return {
    command: '/usr/bin/open',
    args: ['-b', STUDIO_BUNDLE_IDS[0], dir],
    bundleId: STUDIO_BUNDLE_IDS[0],
    appInstalled: !!appPath,
    appPath,
    downloadUrl: 'https://hyperframes.studio/studio/download',
    note: 'HyperFrames Studio bundles its own CLI (0.8.219 at the time of writing); the project is plain HTML, so it opens there, but render in Banana Studio with the pinned 0.8.221.',
  };
}
