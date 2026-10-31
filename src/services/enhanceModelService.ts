/** Fork: the Enhance text model chosen per place (lib/prompts/enhanceModel).
 * One in-memory state is the single source for the badges and the Enhance
 * handlers, so the badge can never show a model Enhance does not use.
 * Mac app: saved in the local store, because the WebView storage is
 * non-persistent and the local server port changes every launch.
 * Web build: browser storage, which persists there; no database change. */
import { useEffect, useSyncExternalStore } from 'react';
import { supabase } from './authService';
import { isLocalWorkspace } from '../lib/config/runtimeConfig';
import { DEFAULT_GEMINI_THINKING, resolveTextModelPreferences, type TextModelPreferences } from '../lib/prompts/textModels';
import { DEFAULT_OPENROUTER_REASONING } from '../lib/prompts/openrouterText';
import {
  getEnhanceModelOption, isEnhanceModelSlot, isEnhanceTextModel, sanitizeEnhanceTextModels,
  type EnhanceModelSlot, type EnhanceTextModels,
} from '../lib/prompts/enhanceModel';
import type { AIProvider } from '../lib/providers';
import type { TextModelId } from '../types';

/** In the Mac app this is only a cache for the current session. */
export const ENHANCE_MODEL_CACHE_KEY = 'banana-enhance-text-models-v1';
export type EnhanceModelState = {
  models: Readonly<EnhanceTextModels>;
  /** Set when the saved choices could not be read; the session keeps the cached/default value. */
  loadError: string | null;
  /** Per place: the choice applies in this session but could not be saved. */
  saveErrors: Readonly<Partial<Record<EnhanceModelSlot, string>>>;
};

const readCache = (): EnhanceTextModels => {
  try { return sanitizeEnhanceTextModels(JSON.parse(localStorage.getItem(ENHANCE_MODEL_CACHE_KEY) || '{}')); }
  catch { return sanitizeEnhanceTextModels(null); }
};
const writeCache = (models: EnhanceTextModels) => localStorage.setItem(ENHANCE_MODEL_CACHE_KEY, JSON.stringify(models));
const messageOf = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;

let state: EnhanceModelState = { models: readCache(), loadError: null, saveErrors: {} };
const listeners = new Set<() => void>();
const update = (next: Partial<EnhanceModelState>) => { state = { ...state, ...next }; listeners.forEach(listener => listener()); };

let hydrated = false;
let loading: Promise<void> | null = null;
/** Places changed before the saved values arrived; the late read must not undo them. */
const changedBeforeLoad = new Set<EnhanceModelSlot>();
const saveRevisions: Partial<Record<EnhanceModelSlot, number>> = {};
let saveChain: Promise<unknown> = Promise.resolve();

/** Reads the saved choices once; never rejects (a failure is kept in `loadError` and retried next time). */
export function loadEnhanceTextModels(): Promise<void> {
  if (hydrated) return Promise.resolve();
  loading ??= (async () => {
    try {
      let saved = readCache();
      if (isLocalWorkspace()) {
        const { data, error } = await supabase.rpc('get_enhance_text_models');
        if (error) throw new Error(error.message || 'The local store did not answer.');
        saved = sanitizeEnhanceTextModels(data);
      }
      const models = { ...saved };
      for (const slot of changedBeforeLoad) models[slot] = state.models[slot];
      hydrated = true;
      changedBeforeLoad.clear();
      update({ models, loadError: null });
      if (isLocalWorkspace()) { try { writeCache(models); } catch { /* Cache only. */ } }
    } catch (error) {
      loading = null;
      update({ loadError: `Kayıtlı Enhance seçimi okunamadı (${messageOf(error, 'bilinmeyen hata')}). Bu oturumda gösterilen model kullanılır.` });
    }
  })();
  return loading;
}

/** Drops the loaded values and reads them again (account change, tests). */
export function reloadEnhanceTextModels(): Promise<void> {
  hydrated = false; loading = null; changedBeforeLoad.clear();
  update({ models: readCache(), loadError: null, saveErrors: {} });
  return loadEnhanceTextModels();
}

const persist = async (slot: EnhanceModelSlot, model: TextModelId) => {
  if (!isLocalWorkspace()) { writeCache(state.models); return; }
  const { error } = await supabase.rpc('save_enhance_text_model', { p_slot: slot, p_model: model });
  if (error) throw new Error(error.message || 'The local store did not answer.');
  try { writeCache(state.models); } catch { /* Cache only. */ }
};

/** Applies the choice for this place at once (badge and Enhance read the same value)
 * and saves it. Resolves false when saving failed; the reason is in `saveErrors`. */
export async function selectEnhanceTextModel(slot: EnhanceModelSlot, model: TextModelId): Promise<boolean> {
  if (!isEnhanceModelSlot(slot) || !isEnhanceTextModel(model)) throw new Error('Unsupported Enhance model.');
  if (!hydrated) changedBeforeLoad.add(slot);
  const revision = (saveRevisions[slot] ?? 0) + 1;
  saveRevisions[slot] = revision;
  const { [slot]: _cleared, ...saveErrors } = state.saveErrors;
  update({ models: { ...state.models, [slot]: model }, saveErrors });
  // Saves run one at a time so an older choice can never land after a newer one.
  const run = saveChain.then(() => persist(slot, model));
  saveChain = run.catch(() => undefined);
  try { await run; return true; }
  catch (error) {
    if (saveRevisions[slot] === revision) {
      update({ saveErrors: { ...state.saveErrors, [slot]: `Seçim bu oturumda geçerli ama kaydedilemedi (${messageOf(error, 'bilinmeyen hata')}). Yeniden seçmeyi dene.` } });
    }
    return false;
  }
}

export const getEnhanceTextModel = (slot: EnhanceModelSlot): TextModelId => state.models[slot];

/** Replaces only the model (and pins its route) on the resolved global preferences.
 * A different model never inherits the global model's level: Claude's effort and
 * Gemini's thinking are separate settings, so it gets its own default instead. */
export function withEnhanceTextModel<T extends TextModelPreferences>(preferences: T, model: TextModelId): T & { providerChoice: AIProvider } {
  const option = getEnhanceModelOption(model);
  const levels: Partial<TextModelPreferences> = preferences.model === option.model ? {}
    : { reasoningEffort: DEFAULT_OPENROUTER_REASONING, thinkingLevel: DEFAULT_GEMINI_THINKING };
  return { ...preferences, ...levels, model: option.model, providerChoice: option.provider };
}

/** Text options for one place's Enhance button: the global preferences with that place's model. */
export async function resolveEnhanceTextOptions(slot: EnhanceModelSlot) {
  const [preferences] = await Promise.all([resolveTextModelPreferences(), loadEnhanceTextModels()]);
  return withEnhanceTextModel(preferences, getEnhanceTextModel(slot));
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => state;
export const getEnhanceModelState = snapshot;
/** Re-renders on any change; starts reading the saved values on first use. */
export function useEnhanceModelState(): EnhanceModelState {
  useEffect(() => { void loadEnhanceTextModels(); }, []);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
