import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalWorkspace } from '../desktop/server/store.mjs';
import { setWorkspace } from '../desktop/server/context.mjs';
import { PROJECTS } from '../desktop/server/contentFactory/projects.mjs';
import { readProject } from '../desktop/server/contentFactory/planStore.mjs';
import { budgetOverage, getBudgetCapUsd, isValidBudgetCap, normalizeStoredBudgetCap, parseBudgetCapInput } from '../src/lib/contentFactory/budget.ts';
import { migrateProject, sanitizeDraftPatch } from '../src/lib/contentFactory/project.ts';
import { estimatePlanCost } from '../src/lib/contentFactory/planReview.ts';

// Fork: Content Factory budget cap (`budgetCapUsd: number | null`). Local store only, no network.

test('custom amount input: parsing and inline validation', () => {
  assert.deepEqual(parseBudgetCapInput('15'), { ok: true, value: 15 });
  assert.deepEqual(parseBudgetCapInput(' 12,5 '), { ok: true, value: 12.5 });
  assert.deepEqual(parseBudgetCapInput('$7.25'), { ok: true, value: 7.25 });
  assert.deepEqual(parseBudgetCapInput('0.5'), { ok: true, value: 0.5 });
  assert.deepEqual(parseBudgetCapInput('1000'), { ok: true, value: 1000 });
  assert.deepEqual(parseBudgetCapInput(''), { ok: false, error: 'empty' });
  assert.deepEqual(parseBudgetCapInput('on'), { ok: false, error: 'not_number' });
  assert.deepEqual(parseBudgetCapInput('-3'), { ok: false, error: 'not_number' });
  assert.deepEqual(parseBudgetCapInput('0.49'), { ok: false, error: 'too_small' });
  assert.deepEqual(parseBudgetCapInput('1000.01'), { ok: false, error: 'too_large' });
  assert.deepEqual(parseBudgetCapInput('3.333'), { ok: false, error: 'decimals' });
});

test('stored value validation: null or 0.5–1000 with at most 2 decimals', () => {
  for (const good of [null, 0.5, 10, 20, 12.34, 1000]) assert.equal(isValidBudgetCap(good), true, String(good));
  for (const bad of [0, 0.49, 1000.5, 1.005, NaN, Infinity, '10', 'none', undefined]) assert.equal(isValidBudgetCap(bad), false, String(bad));
  assert.deepEqual(sanitizeDraftPatch({ budgetCapUsd: 37.5 }), { ok: true, patch: { budgetCapUsd: 37.5 } });
  assert.deepEqual(sanitizeDraftPatch({ budgetCapUsd: null }), { ok: true, patch: { budgetCapUsd: null } });
  assert.equal(sanitizeDraftPatch({ budgetCapUsd: 2000 }).ok, false);
});

test('older stored shapes are migrated on read', () => {
  assert.equal(normalizeStoredBudgetCap('10'), 10);
  assert.equal(normalizeStoredBudgetCap('20'), 20);
  assert.equal(normalizeStoredBudgetCap('$15'), 15);
  assert.equal(normalizeStoredBudgetCap('none'), null);
  assert.equal(normalizeStoredBudgetCap('Yok'), null);
  assert.equal(normalizeStoredBudgetCap(0), null);
  assert.equal(normalizeStoredBudgetCap(5000), 1000);
  assert.equal(normalizeStoredBudgetCap(undefined), 10, 'a record without a cap gets the default');
  assert.equal(normalizeStoredBudgetCap({ weird: 1 }), 10);
  const row = { id: 'p', budgetCapUsd: 20 };
  assert.equal(migrateProject(row), row, 'current rows are returned unchanged');
  assert.equal(getBudgetCapUsd({ budgetCapUsd: '20' }), 20);
  assert.equal(getBudgetCapUsd(null), null);
  // The server reads raw records: a missing or unreadable cap is the default cap the panel shows, never "no cap".
  for (const raw of [{}, { budgetCapUsd: '$abc' }, { budgetCapUsd: { weird: 1 } }]) assert.equal(getBudgetCapUsd(raw), migrateProject({ id: 'p', ...raw }).budgetCapUsd ?? 10);
  assert.equal(getBudgetCapUsd({}), 10);
  assert.equal(getBudgetCapUsd({ budgetCapUsd: null }), null, 'an explicit "Yok" stays no cap');
});

test('server: a project saved with a text cap reads back numeric, saves and validates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-cf-budget-'));
  const store = new LocalWorkspace(dir);
  setWorkspace(store);
  try {
    const rpc = (name, args) => store.execute({ rpc: name, args }, false);
    const created = rpc('create_content_factory_project', { p_draft: { topic: 'Çay vs Kahve', budgetCapUsd: 42.5 } }).data;
    assert.equal(created.budgetCapUsd, 42.5);
    store.put(PROJECTS, created.id, { ...created, budgetCapUsd: 'none' });
    assert.equal(rpc('get_content_factory_project', { p_id: created.id }).data.budgetCapUsd, null);
    assert.equal(readProject(store, created.id).budgetCapUsd, null);
    store.put(PROJECTS, created.id, { ...created, budgetCapUsd: '20' });
    assert.equal(rpc('list_content_factory_projects', {}).error, null);
    assert.equal(getBudgetCapUsd(readProject(store, created.id)), 20);
    const updated = rpc('update_content_factory_project', { p_id: created.id, p_revision: created.revision, p_patch: { title: 'Bölüm 1' } }).data;
    assert.equal(updated.budgetCapUsd, 20, 'an update writes the migrated number');
    const refused = rpc('update_content_factory_project', { p_id: created.id, p_revision: updated.revision, p_patch: { budgetCapUsd: 0.1 } });
    assert.equal(refused.error?.code, 'CF_INVALID');
    assert.equal(rpc('update_content_factory_project', { p_id: created.id, p_revision: updated.revision, p_patch: { budgetCapUsd: 7.77 } }).data.budgetCapUsd, 7.77);
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('over-cap check: the overage in USD, and the plan estimate flag', () => {
  assert.equal(budgetOverage(12.3456, 10), 2.35);
  assert.equal(budgetOverage(10, 10), null);
  assert.equal(budgetOverage(9.99, 10), null);
  assert.equal(budgetOverage(500, null), null);
  const plan = { scenes: Array.from({ length: 10 }, (_, i) => ({ kind: i < 4 ? 'video' : 'still' })), characters: [{}, {}] };
  const prices = { imageUsd: 0.1, videoClipUsd: 1 };
  const cost = estimatePlanCost(plan, prices, 4.5);
  assert.equal(cost.totalUsd, 5.2);
  assert.equal(cost.overBudget, true);
  assert.equal(budgetOverage(cost.totalUsd, 4.5), 0.7);
  assert.equal(estimatePlanCost(plan, prices, 5.2).overBudget, false);
});
