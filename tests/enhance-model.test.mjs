import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { LocalWorkspace } from '../desktop/server/store.mjs';

// Fork: each Enhance place (composer, gallery editor, Content Factory) has its own text model,
// independent of the global text model, saved in the local store and sent with
// its pinned route. No network, keys or real models are used.
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const outdir = path.join(root, '.build/test-bundles'); fs.mkdirSync(outdir, { recursive: true });
const outfile = path.join(outdir, `enhance-model-${process.pid}.mjs`);

// authService builds a Supabase client from the page at import time; replace it
// with a stable signed-in session whose RPCs go to a fake local store.
const AUTH_STUB = `
const session = { access_token: 'synthetic-test-token', user: { id: 'user-1' } };
export const SUPABASE_URL = 'http://localhost';
export const supabase = { auth: { getSession: async () => ({ data: { session } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
  rpc: async (name, args) => globalThis.__fakeRpc(name, args), from: () => { throw new Error('Database is not used in this test.'); } };
export const logUsage = async () => {};
export const getSession = async () => session;
export const getCurrentUserId = async () => session.user.id;
export const getProfile = async () => null;
export const isUserAuthorized = async () => true;
export const onAuthStateChange = () => () => {};
export const signInWithGoogle = async () => {};
export const signOut = async () => {};`;

await build({ stdin: { resolveDir: root, loader: 'js', contents: `
export * from './src/lib/prompts/enhanceModel.ts';
export * from './src/services/enhanceModelService.ts';
export { resolveTextModelPreferences, setTextModel, getTextModel, setGeminiThinkingLevel, setOpenAIReasoningEffort } from './src/lib/prompts/textModels.ts';
export { enhancePrompt, enhanceVideoPrompt } from './src/services/geminiService.ts';` },
  outfile, platform: 'node', target: 'node22', format: 'esm', bundle: true, packages: 'bundle', external: ['sharp'], logLevel: 'silent',
  banner: { js: "import { createRequire as __r } from 'node:module'; const require = __r(import.meta.url);" },
  plugins: [{ name: 'auth-stub', setup(b) {
    b.onResolve({ filter: /(^|\/)authService(\.ts)?$/ }, () => ({ path: 'auth-stub', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: AUTH_STUB, loader: 'js' }));
  } }] });
test.after(() => fs.rmSync(outfile, { force: true }));

const store = new Map();
let failWrites = false;
globalThis.localStorage = { getItem: key => store.has(key) ? store.get(key) : null,
  setItem: (key, value) => { if (failWrites) throw new Error('QuotaExceededError'); store.set(key, String(value)); }, removeItem: key => store.delete(key), clear: () => store.clear() };
globalThis.window ??= new EventTarget();
globalThis.window.location ??= { origin: 'http://localhost', hostname: 'localhost' };
const setMode = mode => { globalThis.window.__BANANA_STUDIO_CONFIG__ = { mode }; };

// Fake local store: the real LocalWorkspace RPC on a temporary database.
let workspaceDir, workspace, rpcCalls = [], rpcFailure = null;
const openWorkspace = () => { workspace = new LocalWorkspace(workspaceDir); };
globalThis.__fakeRpc = async (name, args) => {
  rpcCalls.push({ name, args });
  if (rpcFailure?.(name)) return { data: null, error: { message: 'Local workspace operation could not be completed.' } };
  return workspace.execute({ rpc: name, args }, false);
};
const m = await import(pathToFileURL(outfile).href);

const CLAUDE = 'anthropic/claude-opus-5.5', GEMINI = 'gemini-3.8-flash', GPT = 'gpt-6.1-sol';
test.beforeEach(async () => {
  store.clear(); failWrites = false; rpcCalls = []; rpcFailure = null;
  workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-enhance-model-'));
  openWorkspace();
  setMode('local');
  await m.reloadEnhanceTextModels();
});
test.afterEach(() => { workspace.close?.(); fs.rmSync(workspaceDir, { recursive: true, force: true }); });

test('every place defaults to Claude Opus 5.5', () => {
  assert.deepEqual(m.getEnhanceModelState().models, { composer: CLAUDE, galleryEditor: CLAUDE, contentFactory: CLAUDE });
  assert.equal(m.getEnhanceTextModel('composer'), CLAUDE);
  assert.equal(m.getEnhanceTextModel('galleryEditor'), CLAUDE);
});

test('a choice is saved in the local store and survives a restart (fresh WebView, empty storage)', async () => {
  assert.equal(await m.selectEnhanceTextModel('composer', GEMINI), true);
  assert.deepEqual(rpcCalls.at(-1), { name: 'save_enhance_text_model', args: { p_slot: 'composer', p_model: GEMINI } });
  // Restart: new database handle, empty localStorage, state read again.
  workspace.close?.(); openWorkspace(); store.clear();
  await m.reloadEnhanceTextModels();
  assert.equal(m.getEnhanceTextModel('composer'), GEMINI);
  assert.equal(m.getEnhanceTextModel('galleryEditor'), CLAUDE, 'the gallery editor keeps its own choice');
  assert.equal(m.getEnhanceModelState().loadError, null);
});

test('Content Factory has its own saved choice, separate from the other places', async () => {
  assert.equal(await m.selectEnhanceTextModel('contentFactory', GEMINI), true);
  assert.deepEqual(rpcCalls.at(-1), { name: 'save_enhance_text_model', args: { p_slot: 'contentFactory', p_model: GEMINI } });
  assert.equal(m.getEnhanceTextModel('composer'), CLAUDE);
  assert.equal(m.getEnhanceTextModel('galleryEditor'), CLAUDE);
  store.clear(); await m.reloadEnhanceTextModels();
  assert.equal(m.getEnhanceTextModel('contentFactory'), GEMINI, 'survives a fresh WebView');
  assert.equal((await m.resolveEnhanceTextOptions('contentFactory')).providerChoice, 'gemini');
});

test('the composer and gallery editor choices are separate', async () => {
  await m.selectEnhanceTextModel('galleryEditor', GEMINI);
  assert.equal(m.getEnhanceTextModel('galleryEditor'), GEMINI);
  assert.equal(m.getEnhanceTextModel('composer'), CLAUDE);
  await m.selectEnhanceTextModel('composer', GEMINI);
  await m.selectEnhanceTextModel('galleryEditor', CLAUDE);
  store.clear(); await m.reloadEnhanceTextModels();
  assert.deepEqual(m.getEnhanceModelState().models, { composer: GEMINI, galleryEditor: CLAUDE, contentFactory: CLAUDE });
});

test('a failed save keeps one visible state: badge and Enhance use the new model and the error is shown', async () => {
  rpcFailure = name => name === 'save_enhance_text_model';
  assert.equal(await m.selectEnhanceTextModel('composer', GEMINI), false);
  const state = m.getEnhanceModelState();
  assert.equal(state.models.composer, GEMINI, 'the badge reads this value');
  assert.match(state.saveErrors.composer, /kaydedilemedi/);
  assert.equal((await m.resolveEnhanceTextOptions('composer')).model, GEMINI, 'Enhance reads the same value');
  // A later successful save clears the error.
  rpcFailure = null;
  assert.equal(await m.selectEnhanceTextModel('composer', GEMINI), true);
  assert.equal(m.getEnhanceModelState().saveErrors.composer, undefined);
});

test('a failed read is shown and the session keeps working with the cached value', async () => {
  await m.selectEnhanceTextModel('composer', GEMINI);
  rpcFailure = name => name === 'get_enhance_text_models';
  await m.reloadEnhanceTextModels();
  assert.match(m.getEnhanceModelState().loadError, /okunamadı/);
  assert.equal(m.getEnhanceTextModel('composer'), GEMINI, 'session cache still applies');
  rpcFailure = null;
  await m.loadEnhanceTextModels();
  assert.equal(m.getEnhanceModelState().loadError, null, 'the next use retries');
});

test('a choice made before the saved values arrive is not undone by them', async () => {
  await workspace.execute({ rpc: 'save_enhance_text_model', args: { p_slot: 'composer', p_model: GEMINI } }, false);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const original = globalThis.__fakeRpc;
  globalThis.__fakeRpc = async (name, args) => { if (name === 'get_enhance_text_models') await gate; return original(name, args); };
  try {
    const loading = m.reloadEnhanceTextModels();
    const saving = m.selectEnhanceTextModel('composer', CLAUDE);
    release();
    await loading; await saving;
    assert.equal(m.getEnhanceTextModel('composer'), CLAUDE);
  } finally { globalThis.__fakeRpc = original; }
});

test('web build: no local RPC, browser storage persists, and a storage failure is visible', async () => {
  setMode('cloud'); rpcCalls = [];
  await m.reloadEnhanceTextModels();
  assert.equal(await m.selectEnhanceTextModel('galleryEditor', GEMINI), true);
  assert.equal(rpcCalls.filter(call => call.name.includes('enhance')).length, 0);
  assert.equal(JSON.parse(store.get(m.ENHANCE_MODEL_CACHE_KEY)).galleryEditor, GEMINI);
  await m.reloadEnhanceTextModels();
  assert.equal(m.getEnhanceTextModel('galleryEditor'), GEMINI);
  failWrites = true;
  assert.equal(await m.selectEnhanceTextModel('galleryEditor', CLAUDE), false);
  assert.equal(m.getEnhanceTextModel('galleryEditor'), CLAUDE);
  assert.match(m.getEnhanceModelState().saveErrors.galleryEditor, /QuotaExceededError/);
});

test('unsupported models and places are refused by the client and the server', async () => {
  await assert.rejects(m.selectEnhanceTextModel('composer', GPT), /Unsupported/);
  await assert.rejects(m.selectEnhanceTextModel('brainstorm', GEMINI), /Unsupported/);
  assert.equal(rpcCalls.filter(call => call.name === 'save_enhance_text_model').length, 0);
  for (const args of [{ p_slot: 'composer', p_model: GPT }, { p_slot: 'other', p_model: GEMINI }, { p_slot: 'composer' }, {}]) {
    assert.ok(workspace.execute({ rpc: 'save_enhance_text_model', args }, false).error, JSON.stringify(args));
  }
  assert.deepEqual(m.sanitizeEnhanceTextModels({ composer: 'nope', galleryEditor: GEMINI, extra: GEMINI }), { composer: CLAUDE, galleryEditor: GEMINI, contentFactory: CLAUDE });
  for (const value of [null, 'x', [GEMINI], 3]) assert.deepEqual(m.sanitizeEnhanceTextModels(value), { composer: CLAUDE, galleryEditor: CLAUDE, contentFactory: CLAUDE });
});

test('the local store RPC saves per place, survives a reopen and ignores corrupt values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banana-enhance-store-'));
  const local = new LocalWorkspace(dir);
  try {
    assert.deepEqual(local.execute({ rpc: 'get_enhance_text_models' }, false).data, { composer: CLAUDE, galleryEditor: CLAUDE, contentFactory: CLAUDE });
    const saved = local.execute({ rpc: 'save_enhance_text_model', args: { p_slot: 'galleryEditor', p_model: GEMINI } }, false);
    assert.equal(saved.error, null);
    assert.deepEqual(saved.data, { composer: CLAUDE, galleryEditor: GEMINI, contentFactory: CLAUDE });
    local.close?.();
    const reopened = new LocalWorkspace(dir);
    assert.deepEqual(reopened.execute({ rpc: 'get_enhance_text_models' }, false).data, { composer: CLAUDE, galleryEditor: GEMINI, contentFactory: CLAUDE });
    reopened.setting('enhanceTextModels', { composer: 'bogus', galleryEditor: GEMINI });
    assert.deepEqual(reopened.execute({ rpc: 'get_enhance_text_models' }, false).data, { composer: CLAUDE, galleryEditor: GEMINI, contentFactory: CLAUDE });
    reopened.close?.();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Enhance and the global text model never write each other', async () => {
  setMode('cloud'); await m.reloadEnhanceTextModels();
  m.setTextModel(GPT);
  await m.selectEnhanceTextModel('composer', GEMINI);
  assert.equal(m.getTextModel(), GPT);
  const global = m.resolveTextModelPreferences();
  assert.equal(global.model, GPT);
  const enhance = await m.resolveEnhanceTextOptions('composer');
  assert.equal(enhance.model, GEMINI);
  assert.equal(enhance.providerChoice, 'gemini');
  assert.equal(global.model, GPT, 'the resolved global preferences are not mutated');
  m.setTextModel(CLAUDE);
  assert.equal(m.getEnhanceTextModel('composer'), GEMINI);
});

test('a different Enhance model uses its own default level; the same model keeps the global level', () => {
  const global = { model: GPT, thinkingLevel: 'HIGH', reasoningEffort: 'xhigh' };
  assert.deepEqual(m.withEnhanceTextModel(global, CLAUDE), { model: CLAUDE, providerChoice: 'claude-cli', thinkingLevel: 'MEDIUM', reasoningEffort: 'medium' });
  assert.deepEqual(m.withEnhanceTextModel(global, GEMINI), { model: GEMINI, providerChoice: 'gemini', thinkingLevel: 'MEDIUM', reasoningEffort: 'medium' });
  const claudeGlobal = { model: CLAUDE, thinkingLevel: 'LOW', reasoningEffort: 'max' };
  assert.deepEqual(m.withEnhanceTextModel(claudeGlobal, CLAUDE), { ...claudeGlobal, providerChoice: 'claude-cli' });
  const geminiGlobal = { model: GEMINI, thinkingLevel: 'HIGH', reasoningEffort: 'low' };
  assert.deepEqual(m.withEnhanceTextModel(geminiGlobal, GEMINI), { ...geminiGlobal, providerChoice: 'gemini' });
});

test('unavailable providers explain why; an unknown status never locks a choice', () => {
  const [claude, gemini] = m.ENHANCE_MODEL_OPTIONS;
  assert.equal(m.enhanceModelUnavailableReason(claude, { 'claude-cli': true }), null);
  assert.match(m.enhanceModelUnavailableReason(claude, { openrouter: true }), /Claude CLI/);
  assert.match(m.enhanceModelUnavailableReason(gemini, { openrouter: true }), /Gemini anahtarı/);
  assert.equal(m.enhanceModelUnavailableReason(gemini, { gemini: true }), null);
  assert.equal(m.enhanceModelUnavailableReason(claude, null), null);
  assert.equal(m.enhanceModelUnavailableReason(gemini, null), null);
});

/** Fake server: answers provider status, records every text request. */
const withFakeFetch = async (providers, fn, routePreferences = {}) => {
  const calls = [], original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const endpoint = String(url);
    if (endpoint === '/api/gemini-status') return new Response(JSON.stringify({ providers }), { headers: { 'content-type': 'application/json' } });
    calls.push({ endpoint, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ text: 'A synthetic enhanced prompt.', candidates: null, usageMetadata: null }), { headers: { 'content-type': 'application/json' } });
  };
  store.set('banana-provider-routes-v1:user-1', JSON.stringify(routePreferences));
  try { await fn(); return calls; } finally { globalThis.fetch = original; }
};
const settings = { imageModel: 'gemini-nano-banana-2.1', aspectRatio: '1:1', resolution: '1K', mode: 'image' };
const ALL = { gemini: true, 'claude-cli': true, openai: true, openrouter: true };

test('image Enhance sends each place\'s model to its pinned route, not the global model', async () => {
  setMode('cloud'); await m.reloadEnhanceTextModels();
  m.setTextModel(GPT);
  const sunburst = { ...settings, imageModel: 'gpt-image-2.5-sunburst' };
  for (const slot of m.ENHANCE_MODEL_SLOTS) {
    for (const [model, endpoint, imageSettings] of [[GEMINI, '/api/gemini-generate', settings], [CLAUDE, '/api/claude-cli-text-generate', settings],
      [GEMINI, '/api/gemini-generate', sunburst], [CLAUDE, '/api/claude-cli-text-generate', sunburst]]) {
      await m.selectEnhanceTextModel(slot, model);
      let provider;
      const calls = await withFakeFetch(ALL, async () => {
        const out = await m.enhancePrompt('a red bicycle by the sea', [], imageSettings, { ...await m.resolveEnhanceTextOptions(slot), onProvider: value => { provider = value; } });
        assert.ok(out.includes('synthetic enhanced prompt'), out);
      });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].endpoint, endpoint, `${slot} ${model}`);
      assert.equal(calls[0].body.model, model);
      assert.equal(provider, model === GEMINI ? 'gemini' : 'claude-cli');
    }
  }
});

test('Claude Enhance under a GPT global model sends Claude\'s own default effort, not GPT\'s', async () => {
  setMode('cloud'); await m.reloadEnhanceTextModels();
  m.setTextModel(GPT); m.setOpenAIReasoningEffort('xhigh'); m.setGeminiThinkingLevel('HIGH');
  await m.selectEnhanceTextModel('composer', CLAUDE);
  const claudeCalls = await withFakeFetch(ALL, async () => { await m.enhancePrompt('a lighthouse', [], settings, await m.resolveEnhanceTextOptions('composer')); });
  assert.equal(claudeCalls[0].body.reasoningEffort, 'medium');
  await m.selectEnhanceTextModel('composer', GEMINI);
  const geminiCalls = await withFakeFetch(ALL, async () => { await m.enhancePrompt('a lighthouse', [], settings, await m.resolveEnhanceTextOptions('composer')); });
  assert.equal(geminiCalls[0].body.config.thinkingConfig.thinkingLevel, 'MEDIUM');
});

test('a pinned Enhance route ignores an OpenRouter route saved in AI settings', async () => {
  setMode('cloud'); await m.reloadEnhanceTextModels();
  const calls = await withFakeFetch({ 'claude-cli': true, openrouter: true }, async () => {
    await m.enhancePrompt('a lighthouse at dusk', [], settings, await m.resolveEnhanceTextOptions('composer'));
  }, { [CLAUDE]: 'openrouter' });
  assert.deepEqual(calls.map(call => call.endpoint), ['/api/claude-cli-text-generate']);
});

test('a missing Enhance provider fails before any text request and points at the badge, not AI settings', async () => {
  setMode('cloud'); await m.reloadEnhanceTextModels();
  for (const slot of m.ENHANCE_MODEL_SLOTS) {
    await m.selectEnhanceTextModel(slot, CLAUDE);
    const calls = await withFakeFetch({ openrouter: true, gemini: true }, async () => {
      await assert.rejects(m.enhancePrompt('a quiet forest', [], settings, await m.resolveEnhanceTextOptions(slot)),
        error => /Claude CLI bulunamadı/.test(error.message) && /rozetten Gemini seç/.test(error.message) && !/Auto/.test(error.message));
    });
    assert.equal(calls.length, 0);
    await m.selectEnhanceTextModel(slot, GEMINI);
    const geminiCalls = await withFakeFetch({ openrouter: true, 'claude-cli': true }, async () => {
      await assert.rejects(m.enhancePrompt('a quiet forest', [], settings, await m.resolveEnhanceTextOptions(slot)),
        error => /Gemini anahtarı yok/.test(error.message) && /rozetten Claude seç/.test(error.message) && !/Auto/.test(error.message));
    });
    assert.equal(geminiCalls.length, 0);
  }
});

test('video Enhance uses the composer model too', async () => {
  setMode('cloud'); await m.reloadEnhanceTextModels();
  m.setTextModel(GPT);
  await m.selectEnhanceTextModel('composer', GEMINI);
  const calls = await withFakeFetch(ALL, async () => {
    await m.enhanceVideoPrompt('a drone shot over a canyon', [], 8, 'seedance-2.0', 'generate', [], [], await m.resolveEnhanceTextOptions('composer'));
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].endpoint, '/api/gemini-generate');
  assert.equal(calls[0].body.model, GEMINI);
});

test('H3 Max video Enhance uses the composer model and its pinned route', async () => {
  setMode('cloud'); await m.reloadEnhanceTextModels();
  m.setTextModel(GPT);
  for (const [model, endpoint] of [[CLAUDE, '/api/claude-cli-text-generate'], [GEMINI, '/api/gemini-generate']]) {
    await m.selectEnhanceTextModel('composer', model);
    const calls = await withFakeFetch(ALL, async () => {
      await m.enhanceVideoPrompt('a slow pan across a misty harbour', [], 6, 'minimax-h3', 'generate', [], [], await m.resolveEnhanceTextOptions('composer'), { mode: 'text_to_video' });
    }, { [CLAUDE]: 'openrouter', [GEMINI]: 'openrouter' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].endpoint, endpoint);
    assert.equal(calls[0].body.model, model);
  }
});

test('without the Enhance override the global model and AI settings route still apply', async () => {
  setMode('cloud'); await m.reloadEnhanceTextModels();
  m.setTextModel(GPT);
  await m.selectEnhanceTextModel('composer', GEMINI);
  const calls = await withFakeFetch({ gemini: true, openai: true, openrouter: true }, async () => {
    await m.enhancePrompt('a city at night', [], settings, m.resolveTextModelPreferences());
  });
  assert.equal(calls[0].body.model, GPT);
  assert.equal(calls[0].endpoint, '/api/openai-text-generate');
});

// The handlers live in large components; check that they read the badge's place
// through the shared helper and that the badge is mounted with the same place.
test('the composer and gallery editor Enhance handlers read their own badge choice', () => {
  const controls = fs.readFileSync(path.join(root, 'src/components/Controls.tsx'), 'utf8');
  const handler = controls.slice(controls.indexOf('const handleEnhance = async'), controls.indexOf('const handleEnhance = async') + 4000);
  assert.match(handler, /const textOptions = \{ \.\.\.await resolveEnhanceTextOptions\('composer'\)/);
  assert.match(handler, /enhanceVideoPrompt\([\s\S]*?textOptions,/);
  assert.match(handler, /enhancePrompt\(config\.prompt, config\.referenceImages, config, textOptions\)/);
  assert.match(controls, /<EnhanceModelBadge slot="composer" /);
  const editor = fs.readFileSync(path.join(root, 'src/components/GalleryImageEditor.tsx'), 'utf8');
  const editHandler = editor.slice(editor.indexOf('const handleEnhance = async'), editor.indexOf('const handleEnhance = async') + 1500);
  assert.match(editHandler, /\.\.\.await resolveEnhanceTextOptions\('galleryEditor'\)/);
  assert.match(editHandler, /enhancePrompt\(brief, config\.referenceImages, config, textOptions\)/);
  assert.match(editor, /<EnhanceModelBadge slot="galleryEditor" /);
});
