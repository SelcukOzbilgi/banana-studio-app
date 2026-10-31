import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// Fork: the shared Apify actor runner that Content Factory's reel-link lookup
// reuses. Fake fetch only; no paid run is made.
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const outdir = path.join(root, '.build/test-bundles'); fs.mkdirSync(outdir, { recursive: true });
const outfile = path.join(outdir, `apify-actor-${process.pid}.mjs`);
await build({ stdin: { resolveDir: root, loader: 'js', contents: "export { runApifyActor, clearApifyCache } from './api/_lib/apifyYouTube.ts';" },
  outfile, platform: 'node', target: 'node22', format: 'esm', bundle: true, packages: 'bundle', logLevel: 'silent' });
const api = await import(pathToFileURL(outfile).href);
test.after(() => fs.rmSync(outfile, { force: true }));
test.beforeEach(() => api.clearApifyCache());

test('runApifyActor: actor URL, charge cap and token header; items returned unfiltered', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url: String(url), init }); return new Response(JSON.stringify([{ caption: 'x' }]), { status: 200 }); };
  const items = await api.runApifyActor({ actor: 'apify~instagram-scraper', token: 'secret-token', input: { directUrls: ['https://www.instagram.com/reel/AbC_123/'] }, maxItems: 1, maxChargeUsd: 0.05, subject: 'reel metadata', fetchImpl });
  assert.deepEqual(items, [{ caption: 'x' }]);
  const url = new URL(seen[0].url);
  assert.equal(url.pathname, '/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items');
  assert.equal(url.searchParams.get('maxTotalChargeUsd'), '0.05');
  assert.equal(url.searchParams.get('maxItems'), '1');
  assert.ok(!seen[0].url.includes('secret-token'), 'the token is never in the URL');
  assert.equal(seen[0].init.headers.Authorization, 'Bearer secret-token');
});

test('runApifyActor: bad actor ids and Apify errors are refused with the subject in the message', async () => {
  await assert.rejects(api.runApifyActor({ actor: '../x', token: 't', input: {}, maxItems: 1, maxChargeUsd: 0.05, fetchImpl: async () => { throw new Error('must not run'); } }), /Unsupported Apify actor/);
  const failing = async () => new Response(JSON.stringify({ error: { message: 'nope' } }), { status: 400 });
  await assert.rejects(api.runApifyActor({ actor: 'a~b', token: 't', input: {}, maxItems: 1, maxChargeUsd: 0.05, subject: 'reel metadata', fetchImpl: failing }), /could not fetch reel metadata \(400\): nope/);
});
