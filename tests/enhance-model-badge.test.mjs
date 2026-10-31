import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// Fork: the Enhance model badge's keyboard, selection, aria-disabled and live-region
// logic. The repo has no DOM test environment, so the pure helpers are tested here and
// the component source is checked for the wiring that the helpers cannot prove.
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const outdir = path.join(root, '.build/test-bundles'); fs.mkdirSync(outdir, { recursive: true });
const outfile = path.join(outdir, `enhance-model-badge-${process.pid}.mjs`);
await build({ stdin: { resolveDir: root, loader: 'ts', contents: `
export * from './src/components/enhanceModelBadgeState.ts';
export { ENHANCE_MODEL_OPTIONS, enhanceModelUnavailableReason } from './src/lib/prompts/enhanceModel.ts';` },
  outfile, platform: 'node', target: 'node22', format: 'esm', bundle: true, logLevel: 'silent' });
test.after(() => fs.rmSync(outfile, { force: true }));
const m = await import(pathToFileURL(outfile).href);
const component = fs.readFileSync(path.join(root, 'src/components/EnhanceModelBadge.tsx'), 'utf8');

test('arrow keys wrap around the menu, Home and End jump to the ends', () => {
  const count = m.ENHANCE_MODEL_OPTIONS.length;
  assert.equal(count, 2);
  assert.equal(m.nextMenuIndex('ArrowDown', 0, count), 1);
  assert.equal(m.nextMenuIndex('ArrowDown', 1, count), 0);
  assert.equal(m.nextMenuIndex('ArrowUp', 0, count), 1);
  assert.equal(m.nextMenuIndex('ArrowUp', 1, count), 0);
  assert.equal(m.nextMenuIndex('Home', 1, count), 0);
  assert.equal(m.nextMenuIndex('End', 0, count), 1);
  assert.equal(m.nextMenuIndex('ArrowDown', 0, 5), 1);
  assert.equal(m.nextMenuIndex('ArrowUp', 0, 5), 4);
});

test('focus outside the items starts from the first item; other keys do not move focus', () => {
  assert.equal(m.nextMenuIndex('ArrowDown', -1, 3), 1);
  assert.equal(m.nextMenuIndex('ArrowUp', -1, 3), 2);
  for (const key of ['Enter', ' ', 'a', 'Tab', 'Escape', 'ArrowLeft']) assert.equal(m.nextMenuIndex(key, 0, 3), null, key);
  assert.equal(m.nextMenuIndex('ArrowDown', 0, 0), null);
});

test('opening focuses the current choice, or the first usable one when it is unavailable', () => {
  assert.equal(m.initialMenuIndex(1, [0, 1]), 1);
  assert.equal(m.initialMenuIndex(0, [1]), 1);
  // Nothing usable (both routes missing): stay on the current choice so its reason is read.
  assert.equal(m.initialMenuIndex(1, []), 1);
  const options = m.ENHANCE_MODEL_OPTIONS;
  const enabled = available => options.flatMap((option, index) => m.enhanceModelUnavailableReason(option, available) ? [] : [index]);
  assert.equal(m.initialMenuIndex(0, enabled({ 'claude-cli': false, gemini: true })), 1);
  assert.equal(m.initialMenuIndex(0, enabled(null)), 0, 'a failed status check never locks an option');
});

test('a choice is ignored while unavailable, saving or while Enhance runs', () => {
  assert.equal(m.canChooseOption(null, false, false), true);
  assert.equal(m.canChooseOption('Claude CLI bulunamadı', false, false), false);
  assert.equal(m.canChooseOption(null, true, false), false);
  assert.equal(m.canChooseOption(null, false, true), false);
});

test('aria-disabled is true while Enhance runs and omitted otherwise', () => {
  assert.equal(m.ariaDisabled(true), true);
  assert.equal(m.ariaDisabled(false), undefined);
  // The trigger uses aria-disabled (stays focusable), never the native disabled attribute.
  assert.match(component, /aria-disabled=\{ariaDisabled\(disabled\)\}/);
  assert.match(component, /aria-disabled=\{ariaDisabled\(!!reason \|\| isSaving\)\}/);
  assert.doesNotMatch(component, /\sdisabled=\{/);
  // Enhance starting with the menu open closes it, returning focus only if it was inside.
  assert.match(component, /if \(!disabled \|\| !isOpen\) return;\s*close\(!!panelRef\.current\?\.contains\(document\.activeElement\)\)/);
});

test('the live region announces saving, errors and provider status in order', () => {
  assert.deepEqual(m.badgeStatusMessages({ isSaving: false, availability: { status: 'ready' } }), []);
  assert.deepEqual(m.badgeStatusMessages({ isSaving: false, availability: { status: 'loading' } }), ['Sağlayıcı durumu kontrol ediliyor…']);
  assert.deepEqual(m.badgeStatusMessages({ isSaving: true, saveError: 'Kaydedilemedi.', loadError: 'Okunamadı.', availability: { status: 'error', message: 'Zaman aşımı.' } }), [
    'Kaydediliyor…', 'Kaydedilemedi.', 'Okunamadı.',
    'Sağlayıcı durumu okunamadı: Zaman aşımı. Yine de seçebilirsin; Enhance göndermeden önce yeniden kontrol eder.',
  ]);
  assert.deepEqual(m.badgeStatusMessages({ isSaving: false, saveError: null, loadError: null, availability: { status: 'ready' } }), []);
});

test('the live region is a polite status outside role="menu", linked to the menu when it has text', () => {
  const menuAt = component.indexOf('role="menu"'), statusAt = component.indexOf('role="status"');
  assert.ok(menuAt > 0 && statusAt > menuAt);
  assert.match(component, /<div id=\{statusId\} role="status" aria-live="polite"/);
  assert.match(component, /aria-describedby=\{statusMessages\.length \? statusId : undefined\}/);
  assert.match(component, /const statusMessages = badgeStatusMessages\(/);
});

test('the trigger label names the place, the model and any warning', () => {
  const [claude] = m.ENHANCE_MODEL_OPTIONS;
  assert.equal(m.badgeTriggerLabel('Enhance modeli', claude, null), 'Enhance modeli: Claude Opus 5.5 · abonelik. Değiştirmek için aç.');
  assert.equal(m.badgeTriggerLabel('Enhance modeli', claude, 'Claude CLI bulunamadı'), 'Enhance modeli: Claude Opus 5.5 · abonelik (Claude CLI bulunamadı). Değiştirmek için aç.');
});
