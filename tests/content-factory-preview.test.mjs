import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { startLocalServer } from '../desktop/server/http.mjs';
import { createPreviewRegistry, PREVIEW_PREFIX } from '../desktop/server/contentFactory/hyperframes/preview.mjs';

const previewCsp = o => `default-src 'self' ${o}; script-src 'self' ${o}; style-src 'self' ${o} 'unsafe-inline'; img-src 'self' ${o} data: blob:; media-src 'self' ${o} data: blob:; connect-src 'self' ${o}; font-src 'self' ${o} data:; frame-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'self' ${o}`;
const tmp = prefix => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

function fixture() {
  const root = tmp('cf-preview-');
  const project = path.join(root, 'runs', 'r1', 'project');
  fs.mkdirSync(path.join(project, 'assets', 'fonts'), { recursive: true });
  fs.mkdirSync(path.join(project, 'vendor'), { recursive: true });
  fs.writeFileSync(path.join(project, 'index.html'), '<!doctype html><title>p</title>');
  fs.writeFileSync(path.join(project, 'vendor', 'rt.js'), '1');
  fs.writeFileSync(path.join(project, 'assets', 'fonts', 'f.woff2'), 'woff2');
  fs.writeFileSync(path.join(project, '.hidden'), 'x');
  fs.writeFileSync(path.join(root, 'runs', 'r1', 'secret.txt'), 'secret');
  fs.symlinkSync(path.join(root, 'runs', 'r1', 'secret.txt'), path.join(project, 'link.txt'));
  fs.symlinkSync(path.join(root, 'runs', 'r1'), path.join(project, 'up'));
  const web = path.join(root, 'web'); fs.mkdirSync(web); fs.writeFileSync(path.join(web, 'index.html'), 'app');
  return { root, project, web, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('preview registry resolves only registered runs and refuses escapes', () => {
  const f = fixture();
  try {
    const random = createPreviewRegistry();
    const first = random.register('r1', f.project), second = random.register('r1', f.project);
    assert.match(first, /^\/content-factory\/preview\/r1-[0-9a-f]{32}\/index\.html$/, 'the URL carries a 128-bit token');
    assert.notEqual(first, second);
    assert.equal(random.resolve(first), null, 're-registering retires the old URL');
    assert.ok(random.resolve(second));
    assert.equal(random.resolve(`${PREVIEW_PREFIX}r1/index.html`), null, 'the bare run id is not enough');
    const previews = createPreviewRegistry({ token: () => 'tok0123456789abcdef' });
    const R = 'r1-tok0123456789abcdef';
    assert.throws(() => previews.register('../x', f.project));
    assert.throws(() => previews.register('r1', 'relative/dir'));
    assert.equal(previews.register('r1', f.project), `${PREVIEW_PREFIX}${R}/index.html`);
    assert.equal(previews.resolve(`${PREVIEW_PREFIX}${R}/index.html`), path.join(f.project, 'index.html'));
    assert.equal(previews.resolve(`${PREVIEW_PREFIX}${R}/`), path.join(f.project, 'index.html'));
    assert.equal(previews.resolve(`${PREVIEW_PREFIX}${R}/vendor/rt.js`), path.join(f.project, 'vendor', 'rt.js'));
    for (const bad of ['r2/index.html', 'r1/../secret.txt', 'r1/..%2fsecret.txt', 'r1/%2e%2e/secret.txt', 'r1/.hidden', 'r1/vendor//rt.js', 'r1/a%5c..%5csecret.txt', 'r1/x%00', 'r1/%E0%A4%A', 'r1/link.txt', 'r1/up/secret.txt', 'r1/missing.js'])
      assert.equal(previews.resolve(PREVIEW_PREFIX + bad.replace(/^r1\//, `${R}/`)), null, bad);
    assert.equal(previews.unregister('r1'), true);
    assert.equal(previews.resolve(`${PREVIEW_PREFIX}${R}/index.html`), null);
    const small = createPreviewRegistry({ maxRuns: 1 });
    small.register('a', f.project); small.register('b', f.project);
    assert.equal(small.has('a'), false); assert.equal(small.has('b'), true);
  } finally { f.cleanup(); }
});

test('local server serves registered previews with the preview CSP and refuses traversal', async () => {
  const f = fixture(); let local;
  try {
    const previews = createPreviewRegistry({ token: () => 'tok0123456789abcdef' }); previews.register('r1', f.project);
    const bootstrap = randomBytes(32).toString('hex');
    local = await startLocalServer({ workspace: { mediaPath() { throw new Error('no'); } }, root: f.web, bootstrap, previews });
    const base = local.origin;
    const login = await fetch(base + '/local/bootstrap', { redirect: 'manual', headers: { 'X-Banana-Bootstrap': bootstrap } });
    const headers = { Cookie: login.headers.get('set-cookie').split(';')[0] };
    const PREVIEW_CSP = previewCsp(base);
    const raw = (p, method = 'GET', extra = headers) => new Promise((resolve, reject) => {
      const request = http.request(base + '/', { method, path: p.replace('/preview/r1/', '/preview/r1-tok0123456789abcdef/'), headers: { ...extra, Host: new URL(base).host } }, response => {
        let text = ''; response.on('data', c => { text += c; }); response.on('end', () => resolve({ status: response.statusCode, csp: response.headers['content-security-policy'], type: response.headers['content-type'], acao: response.headers['access-control-allow-origin'], text }));
      });
      request.on('error', reject); request.end();
    });

    // The sandboxed (opaque-origin) preview frame sends no app cookie: the token URL is the capability.
    const cookieless = await raw('/content-factory/preview/r1/index.html', 'GET', {});
    assert.equal(cookieless.status, 200);
    assert.equal(cookieless.csp, PREVIEW_CSP);
    const fontFromFrame = await raw('/content-factory/preview/r1/assets/fonts/f.woff2', 'GET', { Origin: 'null' });
    assert.equal(fontFromFrame.status, 200, 'CORS font loads from the opaque frame (Origin: null)');
    assert.equal(fontFromFrame.acao, '*');
    assert.equal((await raw('/content-factory/preview/r1/index.html', 'GET', { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await fetch(base + '/content-factory/preview/r1/index.html')).status, 404, 'the bare run id without the token is not served');
    assert.equal((await raw('/api/workspace-config', 'GET', {})).status, 401, 'everything else still needs the cookie');
    // The CSP follows the parsed pathname the router uses, not the raw target.
    const normalised = await raw('/content-factory/preview/../index.html');
    assert.notEqual(normalised.csp, PREVIEW_CSP);
    const absolute = await raw(`${base}/content-factory/preview/r1/index.html`);
    assert.equal(absolute.status, 200); assert.equal(absolute.csp, PREVIEW_CSP);
    const page = await raw('/content-factory/preview/r1/index.html');
    assert.equal(page.status, 200); assert.equal(page.csp, PREVIEW_CSP); assert.match(page.text, /<title>p/);
    const font = await raw('/content-factory/preview/r1/assets/fonts/f.woff2');
    assert.equal(font.status, 200); assert.equal(font.type, 'font/woff2');
    const app = await raw('/');
    assert.equal(app.status, 200); assert.notEqual(app.csp, PREVIEW_CSP);
    assert.match(app.csp, /frame-src 'self' https:\/\/www\.youtube\.com https:\/\/www\.youtube-nocookie\.com;/);
    assert.match(app.csp, /frame-ancestors 'none'/);
    for (const bad of ['/content-factory/preview/r1/..%2fsecret.txt', '/content-factory/preview/r1/%2e%2e%2fsecret.txt', '/content-factory/preview/r1/link.txt', '/content-factory/preview/r1/up/secret.txt', '/content-factory/preview/r1/.hidden', '/content-factory/preview/r2/index.html', '/content-factory/preview/r1/..%5csecret.txt']) {
      const response = await raw(bad);
      assert.ok([403, 404].includes(response.status), `${bad} → ${response.status}`);
      assert.ok(!response.text.includes('secret'), bad);
    }
    // A literal ".." is normalised by the URL parser before routing and leaves the preview prefix.
    const dots = await raw('/content-factory/preview/r1/../../../secret.txt');
    assert.ok([403, 404].includes(dots.status)); assert.ok(!dots.text.includes('secret'));
    assert.equal((await raw('/content-factory/preview/r1/index.html', 'DELETE')).status, 405, 'previews are read-only');
    const noRegistry = await startLocalServer({ workspace: {}, root: f.web, bootstrap, previews: null });
    try {
      const l2 = await fetch(noRegistry.origin + '/local/bootstrap', { redirect: 'manual', headers: { 'X-Banana-Bootstrap': bootstrap } });
      const r = await fetch(noRegistry.origin + '/content-factory/preview/r1/index.html', { headers: { Cookie: l2.headers.get('set-cookie').split(';')[0] } });
      assert.equal(r.status, 404);
    } finally { await noRegistry.close(); }
  } finally { if (local) await local.close(); f.cleanup(); }
});
