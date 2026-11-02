import test from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGES, t, formatSeconds, formatUsd, formatSavedAt, isFactoryLanguage } from '../src/lib/contentFactory/i18n.ts';
import { BOGAZ_DUELLOSU, estimateSceneCount, findFormat, videoBeatCount } from '../src/lib/contentFactory/formats.ts';
import {
  applyDraftPatch, defaultDraftFields, diffDraft, draftIssues, episodeLabel, rebaseDraft, sameDraft, sanitizeDraftPatch, summarizeProject,
} from '../src/lib/contentFactory/project.ts';
import { LAUNCHER_DONE_MS, stepViews, launcherView, nextStep, IMPLEMENTED_STEPS, productionActivity, reachedStep, recordProgress } from '../src/lib/contentFactory/steps.ts';
import { factoryKeyAction } from '../src/lib/contentFactory/shortcutScope.ts';
import { placeholderOverlay, previewScenes, sceneIndexAt } from '../src/lib/contentFactory/preview.ts';

// Fork: pure Content Factory helpers shared by the panel and the local store.

test('Turkish and English have the same keys and the same placeholders', () => {
  const tr = Object.keys(MESSAGES.tr).sort(), en = Object.keys(MESSAGES.en).sort();
  assert.deepEqual(en, tr);
  const vars = text => [...text.matchAll(/\{([a-zA-Z0-9_.]+)\}/g)].map(m => m[1]).sort();
  for (const key of tr) {
    assert.deepEqual(vars(MESSAGES.en[key]), vars(MESSAGES.tr[key]), key);
    assert.ok(MESSAGES.tr[key].trim() && MESSAGES.en[key].trim(), `${key} is empty`);
  }
});

test('t fills placeholders and leaves unknown ones visible', () => {
  assert.equal(t('tr', 'launcher.drafts', { count: 2 }), '2 taslak');
  assert.equal(t('en', 'launcher.drafts', { count: 2 }), '2 drafts');
  assert.equal(t('en', 'setup.chars', { count: 3 }), '3 / {max}');
  assert.equal(t('tr', 'step.setup'), 'Kurulum');
  assert.equal(isFactoryLanguage('tr'), true);
  assert.equal(isFactoryLanguage('de'), false);
});

test('numbers use each language\'s decimal mark', () => {
  assert.equal(formatSeconds('tr', 2.5), '2,5 sn');
  assert.equal(formatSeconds('en', 2.5), '2.5 s');
  assert.equal(formatUsd('tr', 4.7), '$4,70');
  assert.equal(formatUsd('en', 4.7), '$4.70');
  const now = new Date(2026, 9, 31, 18, 0).getTime();
  assert.match(formatSavedAt('tr', new Date(2026, 9, 31, 14, 5).getTime(), now), /^14[:.]05$/);
  assert.match(formatSavedAt('en', new Date(2026, 9, 2, 9, 0).getTime(), now), /2 Oct/);
});

test('the Boğaz Düellosu card matches the format notes', () => {
  assert.equal(findFormat('bogaz-duellosu'), BOGAZ_DUELLOSU);
  assert.equal(BOGAZ_DUELLOSU.beats.length, 12);
  assert.equal(BOGAZ_DUELLOSU.beats.at(-1).end, BOGAZ_DUELLOSU.totalSeconds);
  for (let i = 1; i < BOGAZ_DUELLOSU.beats.length; i++) assert.equal(BOGAZ_DUELLOSU.beats[i].start, BOGAZ_DUELLOSU.beats[i - 1].end, `beat ${i} is contiguous`);
  assert.equal(videoBeatCount(BOGAZ_DUELLOSU), 3);
  assert.equal(estimateSceneCount(30, BOGAZ_DUELLOSU), 12);
  assert.equal(estimateSceneCount(60, BOGAZ_DUELLOSU), 24);
  assert.equal(estimateSceneCount(15, null), 6);
  assert.equal(estimateSceneCount(0, BOGAZ_DUELLOSU), 0);
});

test('draft defaults: Claude-written plan with the critic on, paid once from a cart', () => {
  const draft = defaultDraftFields();
  assert.equal(draft.formatId, 'bogaz-duellosu');
  assert.equal(draft.styleMode, 'preset');
  assert.equal(draft.durationSec, 30);
  assert.deepEqual(draft.planner, { strategy: 'single', critic: true });
  assert.equal(draft.paymentMode, 'cart');
  assert.deepEqual(draftIssues(draft), ['topic-empty']);
  assert.deepEqual(draftIssues({ ...draft, topic: 'Çay vs Kahve' }), []);
});

test('patch validation refuses unknown fields and wrong values', () => {
  assert.deepEqual(sanitizeDraftPatch({ topic: 'x', durationSec: 45 }), { ok: true, patch: { topic: 'x', durationSec: 45 } });
  for (const bad of [null, [], { nope: 1 }, { durationSec: '30' }, { budgetCapUsd: 1001 }, { budgetCapUsd: 1.005 }, { budgetCapUsd: 'none' }, { planner: { strategy: 'x', critic: true } }, { planner: { strategy: 'single', critic: true, extra: 1 } }, { title: 5 }])
    assert.equal(sanitizeDraftPatch(bad).ok, false, JSON.stringify(bad));
});

test('style mode and format stay consistent', () => {
  const free = applyDraftPatch(defaultDraftFields(), { styleMode: 'free' });
  assert.equal(free.formatId, null);
  assert.equal(applyDraftPatch(free, { styleMode: 'preset' }).formatId, 'bogaz-duellosu');
  const planner = applyDraftPatch(defaultDraftFields(), { planner: { strategy: 'merge', critic: false } });
  assert.deepEqual(planner.planner, { strategy: 'merge', critic: false });
});

test('diff sends only changed fields; rebase keeps edits made during a save', () => {
  const saved = { ...defaultDraftFields(), topic: 'A' };
  assert.deepEqual(diffDraft(saved, { ...saved }), {});
  assert.deepEqual(diffDraft(saved, { ...saved, topic: 'B', planner: { strategy: 'single', critic: false } }), { topic: 'B', planner: { strategy: 'single', critic: false } });
  assert.equal(sameDraft(saved, { ...saved, planner: { ...saved.planner } }), true);
  // The server filled the series name; the user typed more topic text meanwhile.
  const sent = { ...saved, seriesTitle: '' };
  const stored = { ...sent, seriesTitle: 'Boğaz Düellosu' };
  const current = { ...sent, topic: 'A and more' };
  const rebased = rebaseDraft(sent, stored, current);
  assert.equal(rebased.seriesTitle, 'Boğaz Düellosu');
  assert.equal(rebased.topic, 'A and more');
  assert.deepEqual(diffDraft(stored, rebased), { topic: 'A and more' }, 'the next autosave does not clear the series name');
});

test('episode labels and summaries', () => {
  const project = { ...defaultDraftFields(), id: 'p1', schemaVersion: 1, seriesId: 's1', seriesTitle: 'Boğaz Düellosu', episodeNumber: 2, step: 'setup', status: 'draft', createdAt: 1, updatedAt: 2, revision: 1, topic: 'x'.repeat(200) };
  assert.equal(episodeLabel(project), 'Boğaz Düellosu #2');
  assert.equal(episodeLabel({ ...project, title: 'Final' }), 'Final');
  const summary = summarizeProject(project);
  assert.equal(summary.topicPreview.length, 140);
  assert.ok(summary.topicPreview.endsWith('…'));
});

test('step rail: setup is current; every step is built', () => {
  const views = stepViews(null, 'plan');
  assert.deepEqual(views.map(v => v.progress), ['current', 'todo', 'todo', 'todo', 'todo', 'todo', 'todo']);
  assert.equal(views.find(v => v.selected).id, 'plan');
  assert.deepEqual([...IMPLEMENTED_STEPS], ['setup', 'plan', 'frames', 'video', 'audio', 'montage', 'done']);
  assert.deepEqual(stepViews('video', 'setup').map(v => v.progress), ['done', 'done', 'done', 'current', 'todo', 'todo', 'todo']);
  assert.equal(nextStep('setup', -1), 'setup');
  assert.equal(nextStep('montage', 1), 'done');
  assert.equal(nextStep('done', 1), 'done');
});

test('launcher counts drafts and picks the latest', () => {
  assert.deepEqual(launcherView(null), { tone: 'idle', draftCount: 0, latest: null, count: 0, target: null, targetStep: null });
  const a = { id: 'a', status: 'draft', updatedAt: 1 }, b = { id: 'b', status: 'draft', updatedAt: 5 };
  const view = launcherView([a, b]);
  assert.equal(view.draftCount, 2);
  assert.equal(view.latest.id, 'b');
});

test('launcher states: planning, waiting at the cap, error, running, done', () => {
  const p = (id, extra) => ({ id, status: 'draft', updatedAt: 1, step: 'frames', ...extra });
  assert.equal(launcherView([p('a', { activity: { running: 2, waiting: 0, failed: 0 } })], true).tone, 'planning');
  assert.deepEqual(launcherView([p('a', { activity: { running: 2, waiting: 1, failed: 1 } })]).tone, 'waiting');
  assert.equal(launcherView([p('a', { activity: { running: 2, waiting: 0, failed: 1 } })]).tone, 'error');
  const running = launcherView([p('a', { activity: { running: 2, waiting: 0, failed: 0 } }), p('b', { activity: { running: 1, waiting: 0, failed: 0 } })]);
  assert.deepEqual([running.tone, running.count], ['running', 3]);
  assert.equal(launcherView([p('a', { step: 'done' })]).tone, 'done');
  assert.deepEqual(productionActivity({ items: {
    'still:s1': { attempts: [{ status: 'failed' }, { status: 'running' }] },
    'still:s2': { attempts: [{ status: 'paused_budget' }] },
    'still:s3': { attempts: [{ status: 'failed' }] },
    'still:s4': { attempts: [{ status: 'done' }] },
  } }), { running: 1, waiting: 1, failed: 1, blocked: 0, focus: 'frames' });
  assert.deepEqual(productionActivity(null), { running: 0, waiting: 0, failed: 0, blocked: 0, focus: null });
  // With the plan: an item the plan dropped (s4 became a still) and a failed retry of a shown version are not errors.
  const plan = { characters: [{ id: 'c1' }], scenes: [{ id: 's1', kind: 'still' }, { id: 's4', kind: 'still' }] };
  assert.deepEqual(productionActivity({ items: {
    'video:s4': { attempts: [{ status: 'failed' }] },
    'still:s1': { attempts: [{ status: 'done' }, { status: 'failed' }] },
    'char:c1': { attempts: [{ status: 'failed' }] },
  } }, plan), { running: 0, waiting: 0, failed: 1, blocked: 0, focus: 'frames' });
  // "Bölüm bitti" returns to idle after a few seconds.
  const finished = [p('a', { step: 'done', updatedAt: 1_000 })];
  assert.equal(launcherView(finished, false, 1_000 + LAUNCHER_DONE_MS - 1).tone, 'done');
  assert.equal(launcherView(finished, false, 1_000 + LAUNCHER_DONE_MS).tone, 'idle');
});

test('launcher: jobs held for a sheet lock are not "running", and a click opens the episode on that step', () => {
  const activity = productionActivity({ items: {
    'char:c1': { attempts: [{ status: 'done' }] },
    'still:s1': { attempts: [{ status: 'queued', waitReason: 'needs_locked_sheet' }] },
    'video:s2': { attempts: [{ status: 'queued', waitReason: 'needs_locked_still' }] },
  } });
  assert.deepEqual(activity, { running: 0, waiting: 0, failed: 0, blocked: 2, focus: 'frames' });
  const p = (id, updatedAt, extra) => ({ id, status: 'draft', updatedAt, step: 'frames', ...extra });
  const view = launcherView([p('a', 9, {}), p('b', 2, { activity })]);
  assert.deepEqual([view.tone, view.count, view.target.id, view.targetStep], ['waiting', 2, 'b', 'frames']);
  // While something really runs, the spinner wins; the held jobs follow once it is done.
  const busy = launcherView([p('b', 2, { activity: { ...activity, running: 1 } })]);
  assert.deepEqual([busy.tone, busy.count, busy.targetStep], ['running', 1, null]);
  const paused = launcherView([p('c', 1, { activity: { running: 0, waiting: 1, failed: 0, blocked: 0, focus: 'video' } }), p('d', 5, {})]);
  assert.deepEqual([paused.target.id, paused.targetStep], ['c', 'video']);
});

test('the rail follows real progress: plan, every still, every clip', () => {
  const plan = { scenes: [{ id: 's1', kind: 'still' }, { id: 's2', kind: 'video' }] };
  const done = { attempts: [{ status: 'done' }] };
  assert.equal(reachedStep(recordProgress({ step: 'setup' })), 'setup');
  assert.equal(reachedStep(recordProgress({ step: 'setup', planState: { plan } })), 'plan');
  assert.equal(reachedStep(recordProgress({ step: 'frames', planState: { plan }, production: { items: { 'still:s1': done } } })), 'frames');
  assert.equal(reachedStep(recordProgress({ step: 'frames', planState: { plan }, production: { items: { 'still:s1': done, 'still:s2': done } } })), 'video');
  assert.equal(reachedStep(recordProgress({ step: 'frames', planState: { plan }, production: { items: { 'still:s1': done, 'still:s2': done, 'video:s2': done } } })), 'audio');
  const slideshow = { scenes: [{ id: 's1', kind: 'still' }] };
  assert.equal(reachedStep(recordProgress({ step: 'frames', planState: { plan: slideshow }, production: { items: { 'still:s1': done } } })), 'audio', 'no video scene: Video is skipped');
  assert.equal(reachedStep(recordProgress({ step: 'done', planState: { plan } })), 'done', 'never moves back');
});

test('keyboard scope: Escape closes, ⌘S saves, everything else is contained; foreign menus keep their keys', () => {
  assert.equal(factoryKeyAction({ key: 'Escape' }, 'panel'), 'close');
  assert.equal(factoryKeyAction({ key: 'Escape' }, 'panel-text'), 'close');
  assert.equal(factoryKeyAction({ key: 'Escape', repeat: true }, 'panel'), 'contain');
  assert.equal(factoryKeyAction({ key: 'Escape', isComposing: true }, 'panel-text'), 'contain', 'IME composition owns Escape');
  assert.equal(factoryKeyAction({ key: 's', metaKey: true }, 'panel-text'), 'save');
  assert.equal(factoryKeyAction({ key: 'S', ctrlKey: true }, 'background'), 'save');
  // These would reach the gallery/composer underneath (undo deletion, Enhance, search, viewer arrows).
  for (const key of [{ key: 'z', metaKey: true }, { key: 'E', metaKey: true, shiftKey: true }, { key: 'k', metaKey: true }, { key: 'ArrowLeft' }, { key: '/' }, { key: 'c' }])
    assert.equal(factoryKeyAction(key, 'background'), 'contain', JSON.stringify(key));
  assert.equal(factoryKeyAction({ key: 'Escape' }, 'foreign'), 'pass');
  assert.equal(factoryKeyAction({ key: 'z', metaKey: true }, 'foreign'), 'pass');
  // Inside the panel ⌘⇧E is the factory's own topic Enhance; on the background it stays contained.
  assert.equal(factoryKeyAction({ key: 'E', metaKey: true, shiftKey: true }, 'panel-text'), 'enhance');
  assert.equal(factoryKeyAction({ key: 'e', ctrlKey: true, shiftKey: true }, 'panel'), 'enhance');
  assert.equal(factoryKeyAction({ key: 'e', metaKey: true, shiftKey: true, repeat: true }, 'panel'), 'contain');
});

test('preview scenes follow the format, stretch to the length, and hide raw placeholders', () => {
  const scenes = previewScenes(BOGAZ_DUELLOSU, 30);
  assert.equal(scenes.length, 12);
  assert.equal(scenes[0].overlay, 'HOOK');
  assert.equal(scenes[1].overlay, 'A · AVRUPA');
  assert.equal(scenes[3].overlay, 'A vs B');
  assert.equal(placeholderOverlay(null), null);
  const long = previewScenes(BOGAZ_DUELLOSU, 60);
  assert.equal(long.at(-1).end, 60);
  assert.equal(long[4].start, 18);
  const free = previewScenes(null, 15);
  assert.equal(free.length, 6);
  assert.equal(free.at(-1).end, 15);
  assert.deepEqual(previewScenes(BOGAZ_DUELLOSU, 0), []);
  assert.equal(sceneIndexAt(scenes, 0), 0);
  assert.equal(sceneIndexAt(scenes, 2), 1);
  assert.equal(sceneIndexAt(scenes, 29.99), 11);
  assert.equal(sceneIndexAt(scenes, 30), 11);
  assert.equal(sceneIndexAt([], 3), -1);
});
