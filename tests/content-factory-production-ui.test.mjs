import test from 'node:test';
import assert from 'node:assert/strict';
import {
  approvalRequest, cartGroups, framesBlocker, itemState, meterShares, phaseProgress, railNumbers, shownAttempt, stillsKey, withoutLines,
} from '../src/lib/contentFactory/production.ts';
import { MESSAGES } from '../src/lib/contentFactory/i18n.ts';

// Fork: pure helpers behind the Kareler screen, the cart dialog and the rail cost box.

const attempt = (n, status, extra = {}) => ({ n, status, estimateUsd: 0.063, verified: false, actualUsd: null, charged: null, basePrompt: null, createdAt: 1, submittedAt: null, finishedAt: null, waitReason: null, error: null, planGeneration: 1, asset: null, ...extra });
const asset = id => ({ generationId: id, storagePath: `p/${id}.png`, mediaType: 'image', url: `http://127.0.0.1/${id}.png` });
const item = (id, attempts, extra = {}) => ({ id, kind: id.startsWith('char:') ? 'character' : 'still', ref: id.split(':')[1], phase: id.startsWith('char:') ? 'characters' : 'stills', label: id, deps: [], locked: false, selected: null, stale: false, attempts, ...extra });
const budget = { capUsd: 1, spentUsd: 0.2, inFlightUsd: 0.1, pendingUsd: 0.05, committedUsd: 0.3, spentApprox: false };
const line = (itemId, phase, usd, verified = false) => ({ itemId, n: 1, kind: phase === 'characters' ? 'character' : 'still', phase, ref: itemId, label: itemId, estimateUsd: usd, verified, regenerate: false });

test('item state and shown version', () => {
  assert.equal(itemState(undefined), 'empty');
  assert.equal(itemState(item('still:s01', [attempt(1, 'queued', { waitReason: 'needs_locked_sheet' })])), 'waiting');
  assert.equal(itemState(item('still:s01', [attempt(1, 'queued')])), 'queued');
  assert.equal(itemState(item('still:s01', [attempt(1, 'running')])), 'running');
  assert.equal(itemState(item('still:s01', [attempt(1, 'paused_budget')])), 'paused');
  assert.equal(itemState(item('still:s01', [attempt(1, 'failed')])), 'failed');
  const twice = item('still:s01', [attempt(1, 'done', { asset: asset('a') }), attempt(2, 'failed')]);
  assert.equal(itemState(twice), 'done', 'a failed retry keeps the older good version');
  assert.equal(shownAttempt(twice).n, 1);
  const chosen = item('still:s01', [attempt(1, 'done', { asset: asset('a') }), attempt(2, 'done', { asset: asset('b') })], { selected: 1 });
  assert.equal(shownAttempt(chosen).n, 1);
  assert.equal(stillsKey({ items: [chosen] }), 's01:a');
});

test('cart groups, removing lines and the approval request', () => {
  const quote = { mode: 'cart', phase: null, lines: [line('char:a', 'characters', 0.063), line('still:s01', 'stills', 0.04, true), line('still:s02', 'stills', 0.04, true)], totalUsd: 0.143, approximate: true, skipped: [], unavailable: [],
    budget: { ...budget, afterUsd: 0.493, exceeds: false } };
  const groups = cartGroups(quote.lines);
  assert.deepEqual(groups.map(g => [g.phase, g.lines.length, g.subtotalUsd, g.approximate]), [['characters', 1, 0.063, true], ['stills', 2, 0.08, false]]);
  const trimmed = withoutLines(quote, new Set(['char:a']));
  assert.equal(trimmed.totalUsd, 0.08); assert.equal(trimmed.approximate, false); assert.equal(trimmed.budget.afterUsd, 0.43);
  assert.deepEqual(approvalRequest(trimmed, { 'still:s02': 'Edited' }), { lines: [{ itemId: 'still:s01', n: 1 }, { itemId: 'still:s02', n: 1, prompt: 'Edited' }], totalUsd: 0.08 });
  const over = withoutLines({ ...quote, budget: { ...quote.budget, capUsd: 0.4 } }, new Set());
  assert.equal(over.budget.exceeds, true);
  const shares = meterShares(over.budget);
  assert.ok(Math.abs(shares.spent + shares.approved + shares.cart - 1) < 1e-9, 'over the cap the bar is full');
});

test('rail numbers, progress and the frames blocker', () => {
  const view = {
    items: [item('char:a', [attempt(1, 'done', { asset: asset('a') })], { locked: true }), item('still:s01', [attempt(1, 'running')]), item('still:s02', [])],
    budget: { capUsd: 1, spentUsd: 0.06, inFlightUsd: 0.06, pendingUsd: 0, committedUsd: 0.12, spentApprox: false, approvedUsd: 0.06, remainingUsd: 0.95, remainingApprox: true },
    available: { image: true, video: true, audio: false }, wiroConfigured: true, cart: { lines: [] },
  };
  assert.deepEqual(railNumbers(view), { spentUsd: 0.06, approvedUsd: 0.06, remainingUsd: 0.95, approximate: true, overCap: true });
  assert.deepEqual(phaseProgress(view, 'characters'), { done: 1, total: 1, running: 0, locked: 1 });
  assert.deepEqual(phaseProgress(view, 'stills'), { done: 0, total: 2, running: 1, locked: 0 });
  assert.equal(framesBlocker(view, false), 'no_plan');
  assert.equal(framesBlocker({ ...view, wiroConfigured: false }, true), 'no_wiro');
  assert.equal(framesBlocker(view, true), 'busy');
  assert.equal(framesBlocker({ ...view, items: [] }, true), 'nothing');
  assert.equal(framesBlocker({ ...view, cart: { lines: [line('still:s02', 'stills', 0.06)] } }, true), null);
});

test('every frames and cart string exists in Turkish and English', () => {
  const keys = Object.keys(MESSAGES.tr).filter(key => key.startsWith('frames.') || key.startsWith('cart.'));
  assert.ok(keys.length > 80);
  for (const key of keys) assert.ok(MESSAGES.en[key], key);
  for (const blocker of ['no_plan', 'no_wiro', 'no_image_path', 'busy', 'nothing']) assert.ok(MESSAGES.tr[`frames.blocker.${blocker}`]);
  for (const state of ['empty', 'waiting', 'queued', 'running', 'unknown', 'paused', 'done', 'failed', 'cancelled']) assert.ok(MESSAGES.tr[`frames.state.${state}`]);
  assert.match(MESSAGES.tr['cart.unverified'], /doğrulanmamış/);
});
