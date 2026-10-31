#!/usr/bin/env node
// Local, free smoke test of the montage module (no AI calls, no app data).
//
//   node desktop/server/contentFactory/hyperframes/smoke.mjs [--download] [--keep] [--root /tmp/dir]
//
// Generates three gradient placeholder PNGs and two sine WAVs, composes a
// 6 s 9:16 project, runs `hyperframes check`, renders with the pinned CLI from
// node_modules and prints an ffprobe summary. Everything lives in a temp
// folder; the child's HOME is a temp folder too, so Chrome (with --download)
// lands there and never in ~/.cache or ~/Library/Application Support.
// Not part of `npm test`: it needs Chrome, ffmpeg and ~5 s of CPU.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { composeProject } from './compose.mjs';
import { checkProject, ensureRuntime, renderProject, studioOpenCommand } from './render.mjs';

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const require = createRequire(path.join(repo, 'package.json'));
const pkgDir = path.dirname(require.resolve('hyperframes/package.json'));
const cliPath = path.join(pkgDir, 'bin', 'hyperframes.mjs');
const runtimeScriptPath = path.join(pkgDir, 'dist', 'hyperframe.runtime.iife.js');

const rootArg = option('--root');
if (rootArg) fs.mkdirSync(rootArg, { recursive: true });
const root = fs.realpathSync(rootArg ?? fs.mkdtempSync(path.join(os.tmpdir(), 'cf-hyperframes-smoke-')));
const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
const src = path.join(root, 'src'); fs.mkdirSync(src, { recursive: true });
const log = (...m) => console.log('[smoke]', ...m);
const secs = ms => `${(ms / 1000).toFixed(2)}s`;

async function placeholders() {
  const gradients = [['#ff7a1a', '#3a0b4a'], ['#2fe6d8', '#0b1a3a'], ['#f5f0e0', '#111111']];
  for (const [i, [a, b]] of gradients.entries()) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="1080" height="1920" fill="url(#g)"/><circle cx="540" cy="960" r="300" fill="none" stroke="#ffffff" stroke-width="24"/><rect x="140" y="400" width="200" height="200" fill="#ffffff" opacity="0.6"/></svg>`;
    await sharp(Buffer.from(svg)).png().toFile(path.join(src, `p${i + 1}.png`));
  }
  const tone = (file, hz, dur) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${dur}:sample_rate=48000`, '-ac', '2', path.join(src, file)]);
  tone('music.wav', 220, 6); tone('voice.wav', 880, 2);
}

const timeline = () => ({
  fps: 30, aspect: '9:16', lang: 'tr',
  scenes: [
    { id: 's01', kind: 'still', src: path.join(src, 'p1.png'), startSec: 0, durationSec: 2, motion: 'zoom-punch', caption: { text: 'AVRUPA mı ASYA mı?', accentWords: ['AVRUPA'], accentColor: '#2fe6d8' } },
    { id: 's02', kind: 'still', src: path.join(src, 'p2.png'), startSec: 2, durationSec: 2, motion: 'speed-lines', transition: 'flash', subtitle: 'Boğaz’da ĞÜŞİÖÇ ğüşıöç' },
    { id: 's03', kind: 'still', src: path.join(src, 'p3.png'), startSec: 4, durationSec: 2, motion: 'impact-flash', transition: 'whip', caption: { text: 'KİM KAZANDI?', style: 'title' } },
  ],
  audio: [
    { id: 'music', role: 'music', src: path.join(src, 'music.wav'), startSec: 0, gain: 0.5, fadeOutSec: 0.5, duck: true },
    { id: 'voice', role: 'narration', src: path.join(src, 'voice.wav'), startSec: 2, durationSec: 2 },
  ],
});

await placeholders();
const composed = composeProject(timeline(), { root, projectDir: path.join(root, 'project'), runtimeScriptPath });
log('composed', composed.projectDir, `${composed.files.length} files`);

let runtime = await ensureRuntime({ home, cliPath });
log('runtime before', JSON.stringify({ ready: runtime.ready, missing: runtime.missing, downloadBytes: runtime.downloadBytes }));
if (runtime.missing.includes('chrome') && flag('--download')) {
  const t = Date.now();
  runtime = await ensureRuntime({ home, cliPath, download: true });
  log(`chrome downloaded in ${secs(Date.now() - t)} to ${runtime.chrome.path}`);
}
if (!runtime.ready) { log('runtime not ready; rerun with --download (Chrome ~93 MiB into the temp HOME)'); process.exit(2); }
const tools = { cliPath, home, browserPath: runtime.chrome.path, ffmpegPath: runtime.ffmpeg.path, ffprobePath: runtime.ffprobe.path };

const check = await checkProject({ projectDir: composed.projectDir, ...tools });
const counts = ['lint', 'runtime', 'layout'].map(k => `${k} ${check.report[k]?.errorCount ?? '?'}E/${check.report[k]?.warningCount ?? '?'}W`).join(', ');
log('check', check.ok ? 'ok' : 'FAILED', counts, (check.report.lint?.findings ?? []).map(f => f.code).join(' '));

const output = path.join(root, 'smoke.mp4');
const t0 = Date.now(); let lastStage = '';
const result = await renderProject({ projectDir: composed.projectDir, outputPath: output, ...tools, onProgress: p => { if (p.stage !== lastStage) { lastStage = p.stage; log(`progress ${p.pct}% ${p.stage}`); } } });
log(`rendered in ${secs(Date.now() - t0)} → ${result.outputPath} (${(result.bytes / 1e6).toFixed(2)} MB)`);
log('ffprobe', execFileSync(tools.ffprobePath, ['-v', 'error', '-show_entries', 'stream=codec_name,profile,width,height,pix_fmt,r_frame_rate,sample_rate,channels:format=duration,size,bit_rate', '-of', 'compact=p=0', output], { encoding: 'utf8' }).trim().replace(/\n/g, ' | '));
log('studio', JSON.stringify(studioOpenCommand(composed.projectDir)));
if (!flag('--keep')) { fs.rmSync(root, { recursive: true, force: true }); log('removed', root); } else log('kept', root);
