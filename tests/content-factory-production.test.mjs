import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalWorkspace } from '../desktop/server/store.mjs';
import { LOCAL_AUTH, setWorkspace } from '../desktop/server/context.mjs';
import { SUBMIT_GRACE_MS, createGenerationCore } from '../desktop/server/contentFactory/generate/core.mjs';
import { buildQuote, budgetView, emptyProduction, itemNeed, planItems, STATUS, DESIGN_PRICES } from '../desktop/server/contentFactory/generate/model.mjs';
import { setSceneKind } from '../src/lib/contentFactory/planReview.ts';
import { PROJECTS, selectedStillFiles } from '../desktop/server/contentFactory/generate/store.mjs';
import { createImageAdapter } from '../desktop/server/contentFactory/generate/adapters.mjs';
import { createProductionRoutes } from '../desktop/server/contentFactory/generate/routes.mjs';
import { composePreviewDraft } from '../desktop/server/contentFactory/previewDraft.mjs';
import { createPreviewRegistry } from '../desktop/server/contentFactory/hyperframes/preview.mjs';
import { gradientPng } from '../desktop/server/contentFactory/previewDraft.mjs';
import { validPlan } from './fixtures/content-factory-plan.mjs';

// Fork: Content Factory generation core with fake adapters only. No Wiro, no
// queue worker, no network: every provider answer below is canned.

let dir, store;
test.beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-cf-production-')); store = new LocalWorkspace(dir); setWorkspace(store); });
test.afterEach(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const PNG = gradientPng({ width: 4, height: 4, top: '#112233', bottom: '#000000' });

function newProject({ cap = 10, payment = 'cart' } = {}) {
  const created = store.execute({ rpc: 'create_content_factory_project', args: { p_draft: { topic: 'Poyraz vs Lodos', formatId: 'bogaz-duellosu', paymentMode: payment } } }, false);
  assert.equal(created.error, null, created.error?.message);
  const project = created.data;
  store.put(PROJECTS, project.id, { ...project, budgetCapUsd: cap, step: 'plan', planState: { formatId: 'bogaz-duellosu', lang: 'tr', plan: validPlan(), planRevision: 1, generation: 1 } });
  return project.id;
}
const read = id => store.get(PROJECTS, id);
const attempts = (id, itemId) => read(id).production?.items?.[itemId]?.attempts ?? [];

/** Fake provider: every submit is accepted; poll answers from `results` (default running). */
function fakeAdapter({ answer = () => ({ status: 'accepted' }), cancellable = false } = {}) {
  const calls = { submit: [], poll: [], cancel: [] };
  const results = new Map();
  return {
    calls, results,
    finish(generationId, { usd = null, file = null } = {}) {
      const key = `cf-test/${generationId}.png`;
      fs.mkdirSync(path.dirname(store.mediaPath(key)), { recursive: true });
      fs.writeFileSync(store.mediaPath(key), file ?? PNG);
      results.set(generationId, { status: 'done', asset: { generationId, storagePath: key, mediaType: 'image' }, actualUsd: usd });
    },
    adapter: {
      async submit(job) { calls.submit.push(job); return answer(job); },
      async poll(job) { calls.poll.push(job); return results.get(job.generationId) ?? { status: 'running' }; },
      async cancel(job) { calls.cancel.push(job); return { cancelled: cancellable }; },
    },
  };
}
const core = (adapters, extra = {}) => createGenerationCore({ workspace: store, adapters, prices: () => ({ imageUsd: null, videoClipUsd: null }), pollMs: 0, ...extra });
const quoteLines = quote => quote.lines.map(({ itemId, n }) => ({ itemId, n }));

test('cart math: items, design estimates marked unverified, stepwise and unavailable audio', () => {
  const plan = validPlan();
  const items = planItems(plan);
  assert.equal(items.filter(i => i.kind === 'character').length, 3);
  assert.equal(items.filter(i => i.kind === 'still').length, 12);
  assert.equal(items.filter(i => i.kind === 'video').length, 3);
  assert.deepEqual(items.find(i => i.id === 'still:s01').deps, ['char:char_poyraz', 'char:char_lodos']);
  assert.deepEqual(items.find(i => i.id === 'video:s01').deps, ['still:s01']);
  const available = { image: true, video: true, audio: false };
  const cart = buildQuote({ plan, production: emptyProduction(), prices: {}, paymentMode: 'cart', capUsd: 10, available });
  assert.equal(cart.lines.length, 18);
  assert.equal(cart.totalUsd, Math.round((15 * DESIGN_PRICES.imageUsd + 3 * DESIGN_PRICES.videoClipUsd) * 10000) / 10000);
  assert.equal(cart.approximate, true);
  assert.ok(cart.lines.every(line => line.verified === false && line.n === 1));
  // One audio item per Ses track: the narration line, every sound cue, the music bed.
  assert.deepEqual(cart.unavailable.map(u => u.itemId).sort(), ['audio:music', 'audio:sfx-s01-1', 'audio:sfx-s02-1', 'audio:sfx-s03-1', 'audio:sfx-s04-1', 'audio:sfx-s05-1', 'audio:sfx-s06-1',
    'audio:sfx-s07-1', 'audio:sfx-s08-1', 'audio:sfx-s09-1', 'audio:sfx-s10-1', 'audio:sfx-s11-1', 'audio:sfx-s12-1', 'audio:vo-s01']);
  assert.equal(cart.unavailable[0].code, 'no_audio_path');
  assert.equal(cart.budget.exceeds, false);
  // A known catalog price is used and marked verified; the clip stays an estimate.
  const known = buildQuote({ plan, production: emptyProduction(), prices: { imageUsd: 0.04 }, paymentMode: 'cart', capUsd: 1, available });
  assert.ok(known.lines.filter(l => l.kind !== 'video').every(l => l.verified && l.estimateUsd === 0.04));
  assert.equal(known.totalUsd, 4.35);
  assert.equal(known.budget.exceeds, true, 'over a $1 cap');
  // Stepwise: one step at a time, characters first.
  const step = buildQuote({ plan, production: emptyProduction(), prices: {}, paymentMode: 'stepwise', capUsd: null, available });
  assert.equal(step.phase, 'characters');
  assert.deepEqual(step.lines.map(l => l.itemId), ['char:char_poyraz', 'char:char_lodos', 'char:char_golge']);
});

test('still → video round trip: the finished paid clip is current again, nothing new is quoted', () => {
  const plan = validPlan();
  const generation = 3;
  const production = emptyProduction();
  production.items['video:s01'] = { id: 'video:s01', kind: 'video', ref: 's01', locked: false, selected: 1, attempts: [{
    n: 1, status: STATUS.DONE, approvalId: 'a1', estimateUsd: 1.25, actualUsd: 1.25, charged: true, verified: false, basePrompt: plan.scenes[0].videoPrompt,
    planGeneration: generation, asset: { generationId: 'g1', storagePath: 'x/clip.mp4', mediaType: 'video' },
  }] };
  const available = { image: true, video: true, audio: false };
  const spent = budgetView(production, null).spentUsd;
  const motions = ['ken-burns-in', 'parallax'];
  const still = setSceneKind(plan, 's01', 'still', { motions });
  assert.ok(!planItems(still).some(item => item.id === 'video:s01'), 'a still asks for no clip');
  assert.ok(!buildQuote({ plan: still, planGeneration: generation, production, prices: {}, paymentMode: 'cart', capUsd: null, available }).lines.some(line => line.itemId === 'video:s01'));
  const back = setSceneKind(JSON.parse(JSON.stringify(still)), 's01', 'video', { motions });
  assert.equal(back.scenes[0].videoPrompt, plan.scenes[0].videoPrompt, 'the motion prompt comes back');
  assert.ok(planItems(back).some(item => item.id === 'video:s01'));
  assert.equal(itemNeed(production.items['video:s01'], generation), 'done', 'plan edits keep the generation, so the old clip stays current');
  const quote = buildQuote({ plan: back, planGeneration: generation, production, prices: {}, paymentMode: 'cart', capUsd: null, available });
  assert.ok(!quote.lines.some(line => line.itemId === 'video:s01'), 'no new paid attempt for the restored clip');
  assert.equal(production.items['video:s01'].attempts.length, 1);
  assert.equal(budgetView(production, null).spentUsd, spent);
});

test('approval enforcement: no recorded approval, a wrong total or a stale line never reaches the adapter', async () => {
  const id = newProject();
  const image = fakeAdapter();
  const c = core({ image: image.adapter });
  // A queued attempt written without any approval is refused at send time.
  const production = { ...emptyProduction(), items: { 'char:char_poyraz': { id: 'char:char_poyraz', kind: 'character', ref: 'char_poyraz', locked: false, selected: null,
    attempts: [{ n: 1, status: STATUS.QUEUED, approvalId: 'forged', estimateUsd: 0.063, generationId: 'cf_forged', createdAt: 0 }] } } };
  store.put(PROJECTS, id, { ...read(id), production });
  await c.tick();
  assert.equal(image.calls.submit.length, 0);
  assert.equal(attempts(id, 'char:char_poyraz')[0].status, STATUS.FAILED);
  assert.equal(attempts(id, 'char:char_poyraz')[0].error.code, 'not_authorized');

  const id2 = newProject();
  const quote = c.quote(id2, { items: ['char:char_lodos'] });
  assert.throws(() => c.approve(id2, { lines: quoteLines(quote), totalUsd: quote.totalUsd - 0.01 }), e => e.code === 'quote_changed');
  assert.throws(() => c.approve(id2, { lines: [{ itemId: 'char:char_lodos', n: 2 }], totalUsd: quote.totalUsd }), e => e.code === 'quote_changed');
  assert.throws(() => c.approve(id2, { lines: [{ itemId: 'audio:vo-s01', n: 1 }], totalUsd: 0 }), e => e.code === 'unavailable');
  assert.equal(read(id2).production, undefined, 'nothing recorded');
  await c.tick();
  assert.equal(image.calls.submit.length, 0);

  // The exact approval goes through once.
  const approval = c.approve(id2, { lines: quoteLines(quote), totalUsd: quote.totalUsd });
  assert.equal(approval.lines.length, 1);
  await c.tick();
  assert.equal(image.calls.submit.length, 1);
  assert.match(image.calls.submit[0].prompt, /character design sheet/i);
  assert.equal(image.calls.submit[0].folderId, `cf-episode-${id2}`);
  assert.equal(store.get('folders', `cf-episode-${id2}`).parent_id, `cf-series-${read(id2).seriesId}`);
  assert.equal(store.get('folders', `cf-series-${read(id2).seriesId}`).name, 'Boğaz Düellosu');
  assert.equal(read(id2).step, 'frames');
});

test('a rewritten plan cancels approved jobs not sent yet (queued or paused), never sends them against the new plan', async () => {
  const id = newProject();
  const image = fakeAdapter();
  const c = core({ image: image.adapter }, { limits: { image: 1 } });
  const quote = c.quote(id, { items: ['char:char_poyraz', 'char:char_lodos'] });
  c.approve(id, { lines: quoteLines(quote), totalUsd: quote.totalUsd });
  // Lodos is paused at the cap, then the plan is rewritten (generation 2) before anything is sent.
  const production = read(id).production;
  production.items['char:char_lodos'].attempts[0].status = STATUS.PAUSED;
  store.put(PROJECTS, id, { ...read(id), production, planState: { ...read(id).planState, generation: 2, planRevision: 2 } });
  await c.tick(); // finishes the pass approve() started
  await c.tick();
  assert.equal(image.calls.submit.length, 0, 'nothing sent');
  for (const itemId of ['char:char_poyraz', 'char:char_lodos']) {
    const [attempt] = attempts(id, itemId);
    assert.deepEqual([attempt.status, attempt.charged, attempt.error?.code], [STATUS.CANCELLED, false, 'plan_changed'], itemId);
  }
  assert.equal(c.view(id).budget.pendingUsd, 0);
});

test('budget: a failure with an unknown charge counts as spent at its estimate', () => {
  const production = { ...emptyProduction(), items: { 'still:s01': { id: 'still:s01', kind: 'still', ref: 's01', locked: false, selected: null, attempts: [
    { n: 1, status: STATUS.FAILED, charged: null, estimateUsd: 0.1, submittedAt: 5 },
    { n: 2, status: STATUS.FAILED, charged: false, estimateUsd: 0.1, submittedAt: 6 },
    { n: 3, status: STATUS.FAILED, charged: null, estimateUsd: 0.1, submittedAt: null },
  ] } } };
  const money = budgetView(production, 1);
  assert.equal(money.spentUsd, 0.1);
  assert.equal(money.spentApprox, true);
});

test('stepwise mode refuses an approval that spans two steps', () => {
  const id = newProject({ payment: 'stepwise' });
  const c = core({ image: fakeAdapter().adapter, video: fakeAdapter().adapter });
  const cart = c.quote(id, { phases: ['characters', 'stills'] });
  assert.ok(cart.lines.every(l => l.phase === 'characters'), 'the stepwise quote stops at the first step');
  const full = buildQuote({ plan: validPlan(), production: emptyProduction(), prices: {}, paymentMode: 'cart', capUsd: 10, available: { image: true } });
  const mixed = full.lines.filter(l => l.itemId === 'char:char_poyraz' || l.itemId === 'still:s02');
  assert.throws(() => c.approve(id, { lines: mixed.map(({ itemId, n }) => ({ itemId, n })), totalUsd: mixed.reduce((s, l) => s + l.estimateUsd, 0) }), e => e.code === 'stepwise_one_phase');
});

test('budget cap: over the cap needs an extra approval, at approval time and at send time', async () => {
  const id = newProject({ cap: 1 });
  const image = fakeAdapter(), video = fakeAdapter();
  const c = core({ image: image.adapter, video: video.adapter }, { limits: { image: 1 } });
  const cart = c.quote(id);
  assert.equal(cart.budget.exceeds, true);
  assert.throws(() => c.approve(id, { lines: quoteLines(cart), totalUsd: cart.totalUsd }), e => e.code === 'over_budget' && e.status === 402);
  const approved = c.approve(id, { lines: quoteLines(cart), totalUsd: cart.totalUsd, allowOverCap: true });
  assert.equal(approved.allowOverCap, true);
  // One core serves the whole workspace; drop this episode so its queue does not hold the lane below.
  assert.equal(store.execute({ rpc: 'delete_content_factory_project', args: { p_id: id } }, false).error, null);

  // Send-time check: two sheets fit a $0.50 cap by estimate, but the first one costs more than estimated.
  const id2 = newProject({ cap: 0.5 });
  const sheets = fakeAdapter();
  const c2 = core({ image: sheets.adapter }, { limits: { image: 1 } });
  const q = c2.quote(id2, { items: ['char:char_poyraz', 'char:char_lodos'] });
  assert.equal(q.budget.exceeds, false);
  c2.approve(id2, { lines: quoteLines(q), totalUsd: q.totalUsd });
  await c2.tick();
  assert.equal(sheets.calls.submit.length, 1, 'one image lane');
  sheets.finish(sheets.calls.submit[0].generationId, { usd: 0.45 });
  await c2.tick();
  assert.equal(attempts(id2, 'char:char_poyraz')[0].status, STATUS.DONE);
  assert.equal(attempts(id2, 'char:char_poyraz')[0].actualUsd, 0.45);
  await c2.tick();
  const lodos = attempts(id2, 'char:char_lodos')[0];
  assert.equal(lodos.status, STATUS.PAUSED, '0.45 spent + 0.063 > 0.50');
  assert.equal(sheets.calls.submit.length, 1, 'the paused sheet was not sent');
  assert.throws(() => c2.approveOverCap(id2, { itemIds: ['char:char_lodos'], totalUsd: 0.01 }), e => e.code === 'quote_changed');
  c2.approveOverCap(id2, { itemIds: ['char:char_lodos'], totalUsd: lodos.estimateUsd });
  await c2.tick();
  assert.equal(sheets.calls.submit[1]?.generationId, lodos.generationId, 'sent after the extra approval');
  const view = c2.view(id2);
  assert.equal(view.budget.spentUsd, 0.45);
  assert.equal(view.budget.capUsd, 0.5);
});

test('parallel sends: six image lanes by default, and the budget cap still holds when many stills are sent at once', async () => {
  const id = newProject({ cap: 1 });
  const image = fakeAdapter();
  const c = core({ image: image.adapter });
  const items = planItems(validPlan());
  const sheets = items.filter(i => i.kind === 'character').map(i => i.id), stills = items.filter(i => i.kind === 'still').map(i => i.id);
  const q = c.quote(id, { items: [...sheets, ...stills] });
  assert.equal(q.budget.exceeds, false, '15 × $0.063 fits a $1 cap by estimate');
  c.approve(id, { lines: quoteLines(q), totalUsd: q.totalUsd });
  await c.tick();
  assert.equal(image.calls.submit.length, 3, 'stills wait for the sheets');
  // The sheets cost more than estimated: $0.75 spent leaves room for three $0.063 stills under the cap.
  for (const job of image.calls.submit) image.finish(job.generationId, { usd: 0.25 });
  await c.tick();
  for (const sheet of sheets) c.lock(id, sheet, true);
  // All twelve stills are ready at once; six lanes try them in parallel, the cap lets three through.
  for (let round = 0; round < 4; round += 1) await c.tick();
  const sentStills = image.calls.submit.filter(job => job.kind === 'still');
  assert.equal(sentStills.length, 3, 'only what fits the cap is sent, however many lanes are free');
  const paused = stills.filter(itemId => attempts(id, itemId)[0].status === STATUS.PAUSED);
  assert.equal(paused.length, 9);
  const view = c.view(id);
  assert.ok(view.budget.spentUsd + view.budget.inFlightUsd <= 1 + 1e-9, 'committed stays under the cap');
  // The user approves going over the cap: the image lanes fill up to six, never more.
  const total = Math.round(paused.reduce((sum, itemId) => sum + attempts(id, itemId)[0].estimateUsd, 0) * 10000) / 10000;
  c.approveOverCap(id, { itemIds: paused, totalUsd: total });
  await c.tick();
  assert.equal(image.calls.submit.filter(job => job.kind === 'still').length, 6, 'six image requests in flight at most');
  assert.equal(stills.filter(itemId => attempts(id, itemId)[0].status === STATUS.QUEUED).length, 6);
  assert.equal(new Set(image.calls.submit.map(job => job.generationId)).size, image.calls.submit.length, 'no attempt was sent twice');
});

test('idempotent retry: a sent attempt is observed, never sent again, also after a restart', async () => {
  const id = newProject();
  const image = fakeAdapter();
  const c = core({ image: image.adapter });
  const q = c.quote(id, { items: ['char:char_poyraz'] });
  c.approve(id, { lines: quoteLines(q), totalUsd: q.totalUsd });
  // Approving the same line twice is refused: n is no longer the next attempt.
  assert.throws(() => c.approve(id, { lines: quoteLines(q), totalUsd: q.totalUsd }), e => e.code === 'quote_changed');
  await c.tick();
  assert.equal(image.calls.submit.length, 1);
  assert.deepEqual(c.retry(id, 'char:char_poyraz'), { status: 'in_flight', n: 1 });
  await c.tick(); await c.tick();
  assert.equal(image.calls.submit.length, 1, 'polled, not resubmitted');
  assert.ok(image.calls.poll.length >= 1);

  // Crash between the durable marker and the provider's answer.
  const record = read(id);
  Object.assign(record.production.items['char:char_poyraz'].attempts[0], { status: STATUS.SUBMITTING, submittedAt: Date.now() });
  store.put(PROJECTS, id, record);
  // A young marker may be another live app build still sending: a starting build leaves it alone.
  const other = core({ image: image.adapter });
  other.recover();
  assert.equal(attempts(id, 'char:char_poyraz')[0].status, STATUS.SUBMITTING, 'a send in progress elsewhere is not marked interrupted');
  // Once it is older than any send can take, it is observed (never sent again).
  const late = core({ image: image.adapter }, { clock: { now: () => Date.now() + SUBMIT_GRACE_MS + 1 } });
  await late.tick();
  assert.equal(attempts(id, 'char:char_poyraz')[0].status, STATUS.UNKNOWN, 'the tick takes over an orphaned marker');
  assert.equal(image.calls.submit.length, 1);
  const again = read(id);
  Object.assign(again.production.items['char:char_poyraz'].attempts[0], { status: STATUS.SUBMITTING, submittedAt: Date.now() - SUBMIT_GRACE_MS - 1 });
  store.put(PROJECTS, id, again);
  const restarted = core({ image: image.adapter });
  restarted.recover();
  assert.equal(attempts(id, 'char:char_poyraz')[0].status, STATUS.UNKNOWN);
  await restarted.tick();
  assert.equal(image.calls.submit.length, 1, 'never sent again after the restart');
  image.finish(attempts(id, 'char:char_poyraz')[0].generationId, { usd: 0.05 });
  await restarted.tick();
  assert.equal(attempts(id, 'char:char_poyraz')[0].status, STATUS.DONE);

  // A failed attempt needs a new approval for a new attempt number.
  const id2 = newProject();
  const rejecting = fakeAdapter({ answer: () => ({ status: 'rejected', error: 'Open Provider keys and add your Wiro API key and secret.' }) });
  const c2 = core({ image: rejecting.adapter });
  const q2 = c2.quote(id2, { items: ['char:char_lodos'] });
  c2.approve(id2, { lines: quoteLines(q2), totalUsd: q2.totalUsd });
  await c2.tick();
  const failed = attempts(id2, 'char:char_lodos')[0];
  assert.equal(failed.status, STATUS.FAILED); assert.equal(failed.charged, false);
  const retry = c2.retry(id2, 'char:char_lodos');
  assert.equal(retry.status, 'needs_approval');
  assert.deepEqual(quoteLines(retry.quote), [{ itemId: 'char:char_lodos', n: 2 }]);
  await c2.tick();
  assert.equal(rejecting.calls.submit.length, 1, 'retry alone sends nothing');
});

test('cancel: queued attempts stop for free; sent ones only if the adapter can still stop them', async () => {
  const id = newProject();
  const image = fakeAdapter();
  const c = core({ image: image.adapter }, { limits: { image: 1 } });
  const q = c.quote(id, { items: ['char:char_poyraz', 'char:char_lodos'] });
  c.approve(id, { lines: quoteLines(q), totalUsd: q.totalUsd });
  assert.deepEqual(await c.cancel(id, 'char:char_lodos'), { cancelled: true });
  await c.tick();
  assert.equal(image.calls.submit.length, 1);
  assert.equal(image.calls.submit[0].itemId, 'char:char_poyraz');
  assert.equal(attempts(id, 'char:char_lodos')[0].status, STATUS.CANCELLED);
  assert.deepEqual(await c.cancel(id, 'char:char_poyraz'), { cancelled: false, reason: 'already_sent' });
  assert.equal(attempts(id, 'char:char_poyraz')[0].status, STATUS.RUNNING);
  const stoppable = fakeAdapter({ cancellable: true });
  const c2 = core({ image: stoppable.adapter });
  const id2 = newProject();
  const q2 = c2.quote(id2, { items: ['char:char_golge'] });
  c2.approve(id2, { lines: quoteLines(q2), totalUsd: q2.totalUsd });
  await c2.tick();
  assert.deepEqual(await c2.cancel(id2, 'char:char_golge'), { cancelled: true });
  assert.equal(attempts(id2, 'char:char_golge')[0].status, STATUS.CANCELLED);
  assert.equal(attempts(id2, 'char:char_golge')[0].charged, false);
  assert.equal(budgetView(read(id2).production, 10).spentUsd, 0);
});

test('persistence and order: stills wait for locked sheets, use them as references, and survive a new core', async () => {
  const id = newProject();
  const image = fakeAdapter(), video = fakeAdapter();
  const first = core({ image: image.adapter, video: video.adapter }, { limits: { image: 5 } });
  const q = first.quote(id, { items: ['char:char_poyraz', 'char:char_lodos', 'still:s02', 'video:s01', 'still:s01'] });
  first.approve(id, { lines: quoteLines(q), totalUsd: q.totalUsd });
  await first.tick();
  assert.deepEqual(image.calls.submit.map(j => j.itemId).sort(), ['char:char_lodos', 'char:char_poyraz']);
  assert.equal(attempts(id, 'still:s02')[0].waitReason, 'needs_locked_sheet');

  // A second core over a reopened workspace sees the same state.
  store.close(); store = new LocalWorkspace(dir); setWorkspace(store);
  const second = core({ image: image.adapter, video: video.adapter }, { limits: { image: 5 } });
  assert.equal(second.view(id).items.find(i => i.id === 'char:char_poyraz').attempts[0].status, STATUS.RUNNING);
  for (const job of image.calls.submit) image.finish(job.generationId, { usd: 0.06 });
  await second.tick();
  assert.equal(attempts(id, 'still:s02')[0].status, STATUS.QUEUED, 'done but not locked yet');
  assert.throws(() => second.lock(id, 'still:s02', true), e => e.code === 'not_done');
  second.lock(id, 'char:char_poyraz', true); second.lock(id, 'char:char_lodos', true);
  await second.tick();
  const still = image.calls.submit.find(j => j.itemId === 'still:s02');
  assert.ok(still, 'sent once both sheets are locked');
  assert.deepEqual(still.references.map(r => [r.personId, r.personName]), [[1, 'POYRAZ'], [2, 'LODOS']]);
  assert.match(still.references[0].storagePath, /^cf-test\//);
  assert.match(still.prompt, /Scene 2/);
  assert.equal(still.aspectRatio, '9:16');
  // The clip waits for its still to be approved (locked).
  assert.equal(video.calls.submit.length, 0);
  const s01 = image.calls.submit.find(j => j.itemId === 'still:s01');
  image.finish(s01.generationId, { usd: 0.06 });
  await second.tick();
  second.lock(id, 'still:s01', true);
  await second.tick();
  assert.equal(video.calls.submit.length, 1);
  assert.equal(video.calls.submit[0].firstFrame.storagePath, `cf-test/${s01.generationId}.png`);
  assert.equal(video.calls.submit[0].durationSec, 5);
  // Regenerate: a still in flight is not offered again; a finished one can be bought again as attempt 2.
  assert.deepEqual(second.quote(id, { items: ['still:s02'] }).lines, []);
  image.finish(still.generationId);
  await second.tick();
  const regen = second.quote(id, { items: ['still:s02'] });
  assert.deepEqual(quoteLines(regen), [{ itemId: 'still:s02', n: 2 }]);
  second.approve(id, { lines: [{ itemId: 'still:s02', n: 2, prompt: 'Edited: POYRAZ alone at dawn.' }], totalUsd: regen.totalUsd });
  await second.tick();
  const again = image.calls.submit.filter(j => j.itemId === 'still:s02');
  assert.equal(again.length, 2);
  assert.match(again[1].prompt, /Edited: POYRAZ alone at dawn\./);
  image.finish(again[0].generationId); image.finish(again[1].generationId);
  await second.tick();
  assert.equal(read(id).production.items['still:s02'].selected, 2);
  second.select(id, 'still:s02', 1);
  assert.equal(read(id).production.items['still:s02'].selected, 1);
  // The animatic picks the selected stills.
  const files = selectedStillFiles(store, read(id));
  assert.deepEqual(Object.keys(files).sort(), ['s01', 's02']);
  assert.ok(files.s02.endsWith(`${again[0].generationId}.png`));
});

test('draft preview swaps placeholders for generated stills', () => {
  const runtime = path.join(dir, 'runtime', 'hyperframe.runtime.iife.js');
  fs.mkdirSync(path.dirname(runtime), { recursive: true });
  fs.writeFileSync(runtime, '/* fake runtime */');
  const real = path.join(dir, 'real.png');
  fs.writeFileSync(real, PNG);
  const previews = createPreviewRegistry({ token: () => 'tok0123456789abcdef' });
  const result = composePreviewDraft({ project: { id: 'proj_2', planState: { plan: validPlan() } }, dataDir: dir, runtimeScriptPath: runtime, previews, stills: { s03: real } });
  assert.equal(result.stillCount, 1);
  const copied = path.join(dir, 'content-factory', 'previews', 'proj_2', 'frames', '03.png');
  assert.deepEqual(fs.readFileSync(copied), PNG);
});

test('image adapter: the queue keys jobs by generation id, and only an unclaimed job can be cancelled', async () => {
  let enqueued = 0;
  const enqueue = async (req, res) => {
    assert.equal(req[LOCAL_AUTH], true);
    assert.equal(req.body.model, 'gemini-nano-banana-2.1');
    assert.equal(req.body.provider, 'wiro');
    const result = store.workerRpc('enqueue_image_job', { p_id: req.body.id, p_payload: { ...req.body, referenceImages: [] }, p_metadata: {} });
    enqueued += 1;
    if (result.error === 'exists') return res.status(409).json({ code: 'GENERATION_EXISTS' });
    return res.status(202).json({ id: req.body.id, queued: true });
  };
  const adapter = createImageAdapter({ workspace: store, enqueue });
  const job = { generationId: 'cf_test_1', prompt: 'p', aspectRatio: '9:16', references: [], folderId: null, label: 'x' };
  assert.deepEqual(await adapter.submit(job), { status: 'accepted' });
  assert.deepEqual(await adapter.submit(job), { status: 'accepted' }, 'the same id again is the same job');
  assert.equal(store.pendingJobs().length, 1);
  assert.deepEqual(await adapter.poll(job), { status: 'running' });
  assert.deepEqual(await adapter.cancel(job), { cancelled: true });
  const polled = await adapter.poll(job);
  assert.equal(polled.status, 'failed'); assert.equal(polled.charged, false);
  assert.deepEqual(await adapter.poll({ generationId: 'cf_never' }), { status: 'missing' });
  assert.equal(enqueued, 2);
});

test('production route: GET view, approve and typed errors', async () => {
  const id = newProject();
  const image = fakeAdapter();
  const c = core({ image: image.adapter });
  const { routes } = createProductionRoutes({ core: c, workspace: store });
  const call = async (method, payload) => {
    let status = 200, body;
    const res = { setHeader() {}, status(code) { status = code; return res; }, json(value) { body = value; return res; } };
    await routes['content-factory-production']({ method, [LOCAL_AUTH]: true, query: method === 'GET' ? payload : {}, body: method === 'POST' ? payload : undefined }, res);
    return { status, body };
  };
  const view = await call('GET', { projectId: id });
  assert.equal(view.status, 200);
  assert.equal(view.body.production.cart.lines.length, 15, 'no video adapter in this core: clips are unavailable');
  assert.equal(view.body.production.wiroConfigured, false);
  const over = await call('POST', { action: 'approve', projectId: id, lines: [{ itemId: 'char:char_poyraz', n: 1 }], totalUsd: 9 });
  assert.equal(over.status, 409); assert.equal(over.body.code, 'quote_changed'); assert.ok(over.body.messages.tr);
  const ok = await call('POST', { action: 'approve', projectId: id, lines: [{ itemId: 'char:char_poyraz', n: 1 }], totalUsd: DESIGN_PRICES.imageUsd });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.production.budget.approvedUsd, DESIGN_PRICES.imageUsd);
  const missing = await call('GET', { projectId: 'nope' });
  assert.equal(missing.status, 404);
});

/** The plan rewritten (generation 2): same ids, new content. */
function rewritePlan(id) {
  const project = read(id);
  const plan = validPlan();
  plan.scenes[0].imagePrompt = 'A completely different scene one.';
  store.put(PROJECTS, id, { ...project, planState: { ...project.planState, plan, planRevision: project.planState.planRevision + 1, generation: 2 } });
}

test('a rewritten plan: sheets and stills locked under the old plan are not current, not references and not first frames', async () => {
  const id = newProject();
  const image = fakeAdapter(), video = fakeAdapter();
  const c = core({ image: image.adapter, video: video.adapter }, { limits: { image: 5 } });
  const q = c.quote(id, { items: ['char:char_poyraz', 'char:char_lodos', 'still:s01'] });
  c.approve(id, { lines: quoteLines(q), totalUsd: q.totalUsd });
  await c.tick();
  for (const job of image.calls.submit) image.finish(job.generationId);
  await c.tick();
  c.lock(id, 'char:char_poyraz', true); c.lock(id, 'char:char_lodos', true);
  await c.tick();
  image.finish(image.calls.submit.find(j => j.itemId === 'still:s01').generationId);
  await c.tick();
  c.lock(id, 'still:s01', true);
  assert.deepEqual(c.quote(id, { items: ['char:char_poyraz', 'still:s01'] }).skipped.map(s => s.reason), ['locked', 'locked']);

  rewritePlan(id);
  // The cart offers them again; the view marks them as older plan.
  const fresh = c.quote(id, { items: ['char:char_poyraz', 'still:s01', 'video:s01'] });
  assert.deepEqual(quoteLines(fresh).map(l => l.itemId), ['char:char_poyraz', 'still:s01', 'video:s01']);
  assert.equal(c.view(id).items.find(i => i.id === 'still:s01').stale, true);
  // A clip approved now waits for a still of this plan instead of starting from the old one.
  const clip = c.quote(id, { items: ['video:s01'] });
  c.approve(id, { lines: quoteLines(clip), totalUsd: clip.totalUsd });
  await c.tick(); await c.tick();
  assert.equal(video.calls.submit.length, 0, 'never sent with the old still as first frame');
  assert.equal(attempts(id, 'video:s01')[0].waitReason, 'needs_locked_still');
  // The old media is not this plan's media (montage, animatic).
  assert.deepEqual(Object.keys(selectedStillFiles(store, read(id))), []);

  // Locking the shown sheet again accepts it for the new plan (no new charge).
  c.lock(id, 'char:char_poyraz', true);
  assert.deepEqual(c.quote(id, { items: ['char:char_poyraz'] }).skipped.map(s => s.reason), ['locked']);
  // A new still for the new plan replaces the old lock: shown, unlocked until the user approves it.
  const still = c.quote(id, { items: ['still:s01'] });
  c.approve(id, { lines: quoteLines(still), totalUsd: still.totalUsd });
  c.lock(id, 'char:char_lodos', true);
  await c.tick(); await c.tick();
  assert.equal(image.calls.submit.filter(j => j.itemId === 'still:s01').length, 2);
  const sent = image.calls.submit.filter(j => j.itemId === 'still:s01').at(-1);
  assert.match(sent.prompt, /completely different scene one/);
  assert.equal(sent.references.length, 2, 'only sheets accepted for this plan are references');
  image.finish(sent.generationId);
  await c.tick();
  const item = read(id).production.items['still:s01'];
  assert.deepEqual([item.selected, item.locked], [2, false]);
  c.lock(id, 'still:s01', true);
  await c.tick();
  assert.equal(video.calls.submit.length, 1);
  assert.equal(video.calls.submit[0].firstFrame.storagePath, `cf-test/${sent.generationId}.png`);
});

test('a send answered after another build marked it interrupted still decides the attempt', async () => {
  const id = newProject();
  let release;
  const image = fakeAdapter({ answer: () => new Promise(resolve => { release = resolve; }) });
  const c = core({ image: image.adapter });
  const q = c.quote(id, { items: ['char:char_poyraz'] });
  c.approve(id, { lines: quoteLines(q), totalUsd: q.totalUsd });
  const ticking = c.tick();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(attempts(id, 'char:char_poyraz')[0].status, STATUS.SUBMITTING);
  // Another app build (old marker logic) flips it while this one waits for the provider.
  const record = read(id);
  Object.assign(record.production.items['char:char_poyraz'].attempts[0], { status: STATUS.UNKNOWN, error: { code: 'interrupted', message: 'x' } });
  store.put(PROJECTS, id, record);
  release({ status: 'deferred', retryAfterMs: 1000 });
  await ticking;
  const attempt = attempts(id, 'char:char_poyraz')[0];
  assert.deepEqual([attempt.status, attempt.submittedAt, attempt.waitReason], [STATUS.QUEUED, null, 'provider_busy'], 'nothing was sent: back in the queue, never "may have been charged"');
});

test('side costs: Gemini and Apify calls count as spent, also in the cap check', () => {
  const production = { ...emptyProduction(), sideCosts: [{ kind: 'apify_reel', usd: 0.05, approx: false, at: 1, label: 'x' }, { kind: 'gemini_plan', usd: 0.02, approx: true, at: 2, label: 'y' }, { kind: 'bad', usd: -1 }] };
  const money = budgetView({ ...production, sideCosts: production.sideCosts.filter(e => e.usd >= 0) }, 0.1);
  assert.deepEqual([money.spentUsd, money.sideUsd, money.spentApprox, money.committedUsd], [0.07, 0.07, true, 0.07]);
  const quote = buildQuote({ plan: validPlan(), production: { ...production, sideCosts: production.sideCosts.slice(0, 2) }, prices: {}, paymentMode: 'cart', capUsd: 0.1, available: { image: true }, request: { items: ['char:char_poyraz'], phases: [] } });
  assert.equal(quote.budget.exceeds, true, '$0.07 already spent + one sheet crosses a $0.10 cap');
});

test('deleting an episode with a sent paid job is refused; queued-only jobs do not block it', () => {
  const id = newProject();
  const project = read(id);
  store.put(PROJECTS, id, { ...project, production: { ...emptyProduction(), items: { 'char:char_poyraz': { id: 'char:char_poyraz', kind: 'character', ref: 'char_poyraz', locked: false, selected: null,
    attempts: [{ n: 1, status: STATUS.RUNNING, estimateUsd: 0.063, generationId: 'cf_x', submittedAt: 1 }] } } } });
  const refused = store.execute({ rpc: 'delete_content_factory_project', args: { p_id: id } }, false);
  assert.equal(refused.error?.code, 'CF_BUSY');
  assert.ok(read(id), 'still there');
  const record = read(id);
  record.production.items['char:char_poyraz'].attempts[0].status = STATUS.QUEUED;
  store.put(PROJECTS, id, record);
  assert.equal(store.execute({ rpc: 'delete_content_factory_project', args: { p_id: id } }, false).error, null);
  assert.equal(read(id), null);
});
