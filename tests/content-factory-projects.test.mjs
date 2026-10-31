import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalWorkspace } from '../desktop/server/store.mjs';

// Fork: Content Factory drafts go through the same untrusted RPC path the
// WebView uses (/local/query → execute(plan, false)). No network, keys or models.
let dir, store;
test.beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-cf-')); store = new LocalWorkspace(dir); });
test.afterEach(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const rpc = (name, args = {}) => store.execute({ rpc: name, args }, false);
const ok = (name, args) => { const result = rpc(name, args); assert.equal(result.error, null, `${name}: ${result.error?.code}`); return result.data; };
const code = (name, args) => rpc(name, args).error?.code;
const TOPIC = 'Poyraz vs Lodos, köprüde gün batımı düellosu';

test('create → list → get → update → delete round trip', () => {
  assert.deepEqual(ok('list_content_factory_projects'), []);
  const created = ok('create_content_factory_project', { p_draft: { topic: TOPIC, formatId: 'bogaz-duellosu' } });
  assert.equal(created.topic, TOPIC);
  assert.equal(created.seriesTitle, 'Boğaz Düellosu', 'a new series takes the format title');
  assert.equal(created.episodeNumber, 1);
  assert.equal(created.step, 'setup');
  assert.equal(created.status, 'draft');
  assert.equal(created.revision, 1);
  assert.deepEqual(created.planner, { strategy: 'single', critic: true }, 'the critic pass is on by default');
  assert.equal(created.paymentMode, 'cart', 'one cart payment is the default');

  const [summary] = ok('list_content_factory_projects');
  assert.equal(summary.id, created.id);
  assert.equal(summary.title, 'Boğaz Düellosu #1');
  assert.equal(summary.topicPreview, TOPIC);

  assert.deepEqual(ok('get_content_factory_project', { p_id: created.id }), created);

  const updated = ok('update_content_factory_project', { p_id: created.id, p_revision: 1, p_patch: { durationSec: 45, planner: { strategy: 'compare', critic: false }, paymentMode: 'stepwise' } });
  assert.equal(updated.durationSec, 45);
  assert.deepEqual(updated.planner, { strategy: 'compare', critic: false });
  assert.equal(updated.paymentMode, 'stepwise');
  assert.equal(updated.topic, TOPIC, 'fields not in the patch are kept');
  assert.equal(updated.revision, 2);
  assert.ok(updated.updatedAt > created.updatedAt);

  assert.equal(ok('delete_content_factory_project', { p_id: created.id }), true);
  assert.equal(ok('get_content_factory_project', { p_id: created.id }), null);
  assert.deepEqual(ok('list_content_factory_projects'), []);
});

test('drafts survive a restart of the store', () => {
  const created = ok('create_content_factory_project', { p_draft: { topic: TOPIC } });
  store.close(); store = new LocalWorkspace(dir);
  assert.equal(ok('get_content_factory_project', { p_id: created.id }).topic, TOPIC);
});

test('a stale revision is refused instead of overwriting another window', () => {
  const created = ok('create_content_factory_project', { p_draft: { topic: TOPIC } });
  ok('update_content_factory_project', { p_id: created.id, p_revision: 1, p_patch: { topic: 'first' } });
  assert.equal(code('update_content_factory_project', { p_id: created.id, p_revision: 1, p_patch: { topic: 'second' } }), 'CF_CONFLICT');
  assert.equal(ok('get_content_factory_project', { p_id: created.id }).topic, 'first');
  assert.equal(code('update_content_factory_project', { p_id: created.id, p_patch: { topic: 'x' } }), 'CF_INVALID', 'the revision is required');
});

test('a new episode can join an existing series', () => {
  const first = ok('create_content_factory_project', { p_draft: { topic: TOPIC, seriesTitle: 'Boğaz' } });
  const second = ok('create_content_factory_project', { p_draft: { topic: 'Galata vs Kız Kulesi', seriesTitle: 'ignored' }, p_series_id: first.seriesId });
  assert.equal(second.seriesId, first.seriesId);
  assert.equal(second.seriesTitle, 'Boğaz');
  assert.equal(second.episodeNumber, 2);
  assert.equal(code('create_content_factory_project', { p_draft: { topic: TOPIC }, p_series_id: 'missing-series' }), 'CF_NOT_FOUND');
});

test('clearing the series name keeps the current one', () => {
  const created = ok('create_content_factory_project', { p_draft: { topic: TOPIC, seriesTitle: '' } });
  assert.equal(created.seriesTitle, 'Boğaz Düellosu');
  assert.equal(ok('update_content_factory_project', { p_id: created.id, p_revision: 1, p_patch: { seriesTitle: '' } }).seriesTitle, 'Boğaz Düellosu');
});

test('free mode drops the format card', () => {
  const created = ok('create_content_factory_project', { p_draft: { topic: TOPIC, styleMode: 'free', formatId: null } });
  assert.equal(created.formatId, null);
  assert.equal(created.seriesTitle, 'Content Factory');
  const back = ok('update_content_factory_project', { p_id: created.id, p_revision: 1, p_patch: { styleMode: 'preset' } });
  assert.equal(back.formatId, 'bogaz-duellosu', 'leaving free mode restores a format');
});

test('invalid input is rejected with a code and nothing is written', () => {
  for (const draft of [
    {}, { topic: '   ' }, { topic: TOPIC, extra: 1 }, { topic: TOPIC, durationSec: 31 }, { topic: TOPIC, formatId: 'unknown' },
    { topic: TOPIC, planner: { strategy: 'single' } }, { topic: TOPIC, paymentMode: 'later' }, { topic: TOPIC, budgetCapUsd: 0.25 }, { topic: TOPIC, budgetCapUsd: '10' },
    { topic: 'x'.repeat(2001) }, { topic: TOPIC, title: 'x'.repeat(121) }, { topic: TOPIC, styleMode: 'free', formatId: 'bogaz-duellosu' }, 'text',
  ]) assert.equal(code('create_content_factory_project', { p_draft: draft }), 'CF_INVALID', JSON.stringify(draft).slice(0, 60));
  assert.deepEqual(ok('list_content_factory_projects'), []);
  for (const id of [undefined, '', '../x', 'a'.repeat(81), 42]) assert.equal(code('get_content_factory_project', { p_id: id }), 'CF_INVALID');
  assert.equal(code('delete_content_factory_project', { p_id: 'missing' }), 'CF_NOT_FOUND');
  assert.equal(code('update_content_factory_project', { p_id: 'missing', p_revision: 1, p_patch: {} }), 'CF_NOT_FOUND');
});

test('control characters are stripped and titles are kept on one line', () => {
  const created = ok('create_content_factory_project', { p_draft: { topic: 'a\u0000b\nc', title: '  Bölüm\n  bir  ' } });
  assert.equal(created.topic, 'ab\nc');
  assert.equal(created.title, 'Bölüm bir');
});

test('drafts are not reachable through generic table plans', () => {
  ok('create_content_factory_project', { p_draft: { topic: TOPIC } });
  assert.ok(store.execute({ table: 'content_factory_projects' }, false).error);
});

test('panel settings default to Turkish and persist the language', () => {
  assert.deepEqual(ok('get_content_factory_settings'), { language: 'tr' });
  assert.deepEqual(ok('save_content_factory_settings', { p_settings: { language: 'en' } }), { language: 'en' });
  store.close(); store = new LocalWorkspace(dir);
  assert.deepEqual(ok('get_content_factory_settings'), { language: 'en' });
  for (const settings of [{ language: 'de' }, { language: 'en', x: 1 }, null, []]) assert.equal(code('save_content_factory_settings', { p_settings: settings }), 'CF_INVALID');
});

test('the list is newest first', () => {
  const a = ok('create_content_factory_project', { p_draft: { topic: 'A' } });
  const b = ok('create_content_factory_project', { p_draft: { topic: 'B' } });
  while (Date.now() <= b.updatedAt) { /* let the clock move past b's save */ }
  ok('update_content_factory_project', { p_id: a.id, p_revision: 1, p_patch: { topic: 'A2' } });
  assert.deepEqual(ok('list_content_factory_projects').map(row => row.id), [a.id, b.id]);
});
