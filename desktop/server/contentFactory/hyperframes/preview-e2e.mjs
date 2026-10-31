#!/usr/bin/env node
// End-to-end check of the HyperFrames preview path (free; no AI calls).
//
//   node desktop/server/contentFactory/hyperframes/preview-e2e.mjs --app-data /tmp/dir [--install] [--download] [--keep]
//
// --app-data must be a throwaway folder (never ~/Library/Application Support).
// --install / --download are the confirmations for the CLI install (~34 MB)
// and the headless Chrome download (~97 MB) into that folder.
//
// Composes the smoke project, registers it in a preview registry, serves it
// from a real startLocalServer instance next to a tiny harness page that
// renders <HyperframesPreview>, loads that page in the managed headless
// Chrome (puppeteer-core), waits for the player's `ready`, plays a second,
// and checks the CSP headers, CSP violations, outside requests and a ".."
// escape. Not part of `npm test`.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { build } from 'esbuild';
import puppeteer from 'puppeteer-core';
import { composeProject } from './compose.mjs';
import { createPreviewRegistry } from './preview.mjs';
import { createHyperframesRuntime } from './runtime.mjs';
import { startLocalServer } from '../../http.mjs';

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const require = createRequire(path.join(repo, 'package.json'));
const log = (...m) => console.log('[preview-e2e]', ...m);
const appData = option('--app-data');
if (!appData || !path.isAbsolute(appData) || appData.includes(`${path.sep}Library${path.sep}Application Support`)) { log('pass --app-data <absolute throwaway dir>'); process.exit(2); }
fs.mkdirSync(appData, { recursive: true });

const runtime = createHyperframesRuntime({ appDataDir: appData });
const waitJob = async () => { let last = ''; while (runtime.job?.state === 'running') { const p = runtime.job.progress; const line = `${p.stage} ${p.pct}%`; if (line !== last) { log('job', line); last = line; } await new Promise(r => setTimeout(r, 250)); } if (runtime.job?.state === 'failed') throw new Error(runtime.job.error.message); return runtime.job?.result; };
let status = await runtime.status();
if (status.missing.includes('cli') && flag('--install')) { runtime.installCli({ confirm: true }); log('installed', JSON.stringify(await waitJob())); status = await runtime.status(); }
if (status.missing.includes('chrome') && flag('--download')) { runtime.downloadChrome({ confirm: true }); const r = await waitJob(); log('chrome downloaded', r.downloaded, r.chrome.path); status = await runtime.status(); }
if (!status.chrome.present || !status.cli.present) { log('runtime not ready', JSON.stringify(status.missing), '(use --install / --download)'); process.exit(2); }

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-preview-e2e-')));
const src = path.join(root, 'src'); fs.mkdirSync(src);
const web = path.join(root, 'web'); fs.mkdirSync(web);
const results = []; const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); log(ok ? 'PASS' : 'FAIL', name, detail); };

// Smoke assets: three gradient PNGs and two sine WAVs written in JS (no ffmpeg needed).
for (const [i, [a, b]] of [['#ff7a1a', '#3a0b4a'], ['#2fe6d8', '#0b1a3a'], ['#f5f0e0', '#111111']].entries()) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="1080" height="1920" fill="url(#g)"/><circle cx="540" cy="960" r="300" fill="none" stroke="#fff" stroke-width="24"/></svg>`;
  await sharp(Buffer.from(svg)).png().toFile(path.join(src, `p${i + 1}.png`));
}
const wav = (file, hz, sec, rate = 48000) => {
  const n = sec * rate; const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i += 1) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 8000), i * 2);
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(path.join(src, file), Buffer.concat([h, data]));
};
wav('music.wav', 220, 6); wav('voice.wav', 880, 2);
const timeline = {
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
};
const composed = composeProject(timeline, { root, projectDir: path.join(root, 'project'), runtimeScriptPath: runtime.layout.runtimeScriptPath });
log('composed', composed.projectDir, `${composed.files.length} files`);
fs.writeFileSync(path.join(root, 'secret.txt'), 'TOP-SECRET');

const previews = createPreviewRegistry();
const previewUrl = previews.register('e2e-run', composed.projectDir);

// Harness page: the real component, bundled locally like Vite would (no CDN).
await build({
  stdin: { contents: `import React from 'react'; import { createRoot } from 'react-dom/client'; import { HyperframesPreview } from './src/components/contentFactory/HyperframesPreview.tsx';
    createRoot(document.getElementById('root')).render(React.createElement(HyperframesPreview, { src: ${JSON.stringify(previewUrl)}, lang: 'tr', muted: true,
      onReady: info => { window.__ready = info; }, onTimeUpdate: t => { window.__time = t; }, onError: m => { window.__error = m; } }));`, resolveDir: repo, loader: 'tsx' },
  bundle: true, format: 'esm', outfile: path.join(web, 'harness.js'), jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning', splitting: false,
});
fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html><meta charset="utf-8"><title>harness</title><body style="background:#111;margin:0"><div id="root" style="width:360px"></div><script type="module" src="/harness.js"></script>');

const bootstrap = randomBytes(32).toString('hex');
const server = await startLocalServer({ workspace: { mediaPath() { throw new Error('no media'); } }, root: web, bootstrap, previews, routes: { 'content-factory/hyperframes-runtime': runtime.route } });
const base = server.origin;
const cookie = (await fetch(`${base}/local/bootstrap`, { redirect: 'manual', headers: { 'X-Banana-Bootstrap': bootstrap } })).headers.get('set-cookie').split(';')[0];
const raw = p => new Promise((resolve, reject) => {
  const req = http.request(base, { path: p, headers: { Cookie: cookie, Host: new URL(base).host } }, res => { let body = ''; res.on('data', c => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, csp: res.headers['content-security-policy'], body })); });
  req.on('error', reject); req.end();
});

const app = await raw('/'); const page = await raw(previewUrl);
check('main CSP frames self', /frame-src 'self' https:\/\/www\.youtube\.com/.test(app.csp) && /frame-ancestors 'none'/.test(app.csp), app.csp);
check('preview CSP', page.status === 200 && page.csp === "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; frame-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'", page.csp);
for (const escape of ['/content-factory/preview/e2e-run/..%2f..%2fsecret.txt', '/content-factory/preview/e2e-run/%2e%2e/secret.txt', '/content-factory/preview/e2e-run/../secret.txt', '/content-factory/preview/other/index.html']) {
  const r = await raw(escape); check(`escape ${escape}`, [403, 404].includes(r.status) && !r.body.includes('TOP-SECRET'), String(r.status));
}

const browser = await puppeteer.launch({ executablePath: status.chrome.path, headless: true, userDataDir: path.join(root, 'chrome-profile'), args: ['--no-first-run', '--autoplay-policy=no-user-gesture-required'] });
try {
  const tab = await browser.newPage();
  await tab.setViewport({ width: 400, height: 900 });
  await tab.setCookie({ name: cookie.split('=')[0], value: cookie.split('=')[1], url: base });
  const outside = []; const violations = []; const errors = [];
  tab.on('request', r => { const u = new URL(r.url()); if (!['127.0.0.1', ''].includes(u.hostname) && !u.protocol.startsWith('data') && !u.protocol.startsWith('blob')) outside.push(r.url()); });
  tab.on('console', m => { if (/Content Security Policy|Refused/.test(m.text())) violations.push(m.text()); else if (m.type() === 'error') errors.push(m.text()); });
  tab.on('pageerror', e => errors.push(String(e)));
  await tab.goto(base + '/', { waitUntil: 'load' });
  await tab.waitForFunction(() => window.__ready || window.__error, { timeout: 30_000 });
  const ready = await tab.evaluate(() => ({ ready: window.__ready ?? null, error: window.__error ?? null }));
  check('player ready', ready.ready && !ready.error, JSON.stringify(ready));
  const frame = await tab.evaluate(() => {
    const player = document.querySelector('hyperframes-player'); const doc = player?.iframeElement?.contentDocument;
    return { src: player?.iframeElement?.src, root: !!doc?.querySelector('[data-composition-id]'), images: [...(doc?.images ?? [])].map(i => i.complete && i.naturalWidth > 0), duration: player?.duration };
  });
  check('composition loaded in player iframe', frame.root && frame.images.length === 3 && frame.images.every(Boolean), JSON.stringify(frame));
  await tab.evaluate(() => document.querySelector('hyperframes-player').play());
  await new Promise(r => setTimeout(r, 1500));
  const time = await tab.evaluate(() => window.__time ?? document.querySelector('hyperframes-player').currentTime);
  check('playback advances', time > 0.3, `t=${time}`);
  await tab.waitForFunction(() => document.body.innerText.includes('HyperFrames çalışma ortamı'), { timeout: 10_000 }).catch(() => {});
  const card = await tab.evaluate(() => document.body.innerText);
  check('runtime card (TR) rendered', card.includes('HyperFrames çalışma ortamı') && card.includes('HyperFrames CLI'), card.replace(/\s+/g, ' ').slice(0, 200));
  check('no CSP violations', violations.length === 0, violations.join(' | '));
  check('no outside requests (no CDN)', outside.length === 0, outside.join(' '));
  if (errors.length) log('console errors (info):', errors.join(' | '));
  await tab.screenshot({ path: path.join(root, 'preview.png') });
  log('screenshot', path.join(root, 'preview.png'));
} finally {
  await browser.close();
  await server.close();
}
const failed = results.filter(r => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
if (!flag('--keep')) fs.rmSync(root, { recursive: true, force: true }); else log('kept', root);
process.exit(failed.length ? 1 : 0);
