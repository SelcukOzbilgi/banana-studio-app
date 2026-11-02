/** Fork: each Enhance button keeps its own text model choice, per place.
 * It is deliberately independent of the global text model in AI settings;
 * Brainstorm and variations keep using that global value.
 * Pure module: the desktop store imports it directly, so no runtime imports. */
import type { TextModelId } from '../../types';
import type { AIProvider, ProviderAvailability } from '../providers';

export interface EnhanceModelOption {
  model: TextModelId;
  /** Enhance is pinned to this route so the label never hides a paid fallback. */
  provider: AIProvider;
  label: string;
  detail: string;
  logo: string;
}

export const ENHANCE_MODEL_OPTIONS: readonly EnhanceModelOption[] = [
  { model: 'anthropic/claude-opus-5.5', provider: 'claude-cli', label: 'Claude Opus 5.5', detail: 'abonelik', logo: 'brand-logos/claude.png' },
  { model: 'gemini-3.8-flash', provider: 'gemini', label: 'Gemini 3.8 Flash', detail: 'AI Studio anahtarı', logo: 'brand-logos/gemini.png' },
];
export const DEFAULT_ENHANCE_MODEL: TextModelId = 'anthropic/claude-opus-5.5';
/** Badge text language: the app is Turkish; the Content Factory panel can switch to English. */
export type BadgeLanguage = 'tr' | 'en';
const DETAIL_EN: Record<string, string> = { 'claude-cli': 'subscription', gemini: 'AI Studio key' };
/** The option's short "how it is paid" note in the badge language. */
export const enhanceOptionDetail = (option: EnhanceModelOption, lang: BadgeLanguage = 'tr'): string => (lang === 'en' ? DETAIL_EN[option.provider] ?? option.detail : option.detail);

/** Places with their own Enhance button; each one remembers its own choice. */
/** `contentFactory` covers the Content Factory text jobs (topic and scene Enhance, plan, critic). */
export const ENHANCE_MODEL_SLOTS = ['composer', 'galleryEditor', 'contentFactory'] as const;
export type EnhanceModelSlot = typeof ENHANCE_MODEL_SLOTS[number];
export type EnhanceTextModels = Record<EnhanceModelSlot, TextModelId>;

const findOption = (model: unknown): EnhanceModelOption | undefined => ENHANCE_MODEL_OPTIONS.find(option => option.model === model);
export const isEnhanceTextModel = (model: unknown): model is TextModelId => !!findOption(model);
export const isEnhanceModelSlot = (slot: unknown): slot is EnhanceModelSlot => ENHANCE_MODEL_SLOTS.includes(slot as EnhanceModelSlot);

export const getEnhanceModelOption = (model: unknown): EnhanceModelOption => findOption(model) ?? findOption(DEFAULT_ENHANCE_MODEL)!;

/** Every slot with a valid model; unknown slots and values fall back to the default. */
export const sanitizeEnhanceTextModels = (value: unknown): EnhanceTextModels => {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return Object.fromEntries(ENHANCE_MODEL_SLOTS.map(slot => [slot, isEnhanceTextModel(source[slot]) ? source[slot] : DEFAULT_ENHANCE_MODEL])) as EnhanceTextModels;
};

/**
 * The Content Factory choice is also kept under its own settings key: a build
 * without that slot (same workspace.sqlite) rewrites `enhanceTextModels` with
 * only its own slots, which would silently drop it.
 */
export const CONTENT_FACTORY_MODEL_KEY = 'contentFactoryTextModel';
export const readEnhanceTextModels = (stored: unknown, factoryModel: unknown): EnhanceTextModels => {
  const models = sanitizeEnhanceTextModels(stored);
  return isEnhanceTextModel(factoryModel) ? { ...models, contentFactory: factoryModel } : models;
};

/** Why an option cannot be used right now, or null when it can.
 * Unknown availability (status check failed) never blocks a choice: the request
 * itself checks the route again before anything is submitted. */
export function enhanceModelUnavailableReason(option: EnhanceModelOption, available: ProviderAvailability | null, lang: BadgeLanguage = 'tr'): string | null {
  if (!available || available[option.provider]) return null;
  if (lang === 'en') return option.provider === 'claude-cli' ? 'Claude CLI not found' : 'No Gemini key';
  return option.provider === 'claude-cli' ? 'Claude CLI bulunamadı' : 'Gemini anahtarı yok';
}

/** Error for a pinned Enhance route that is not available; points at the badge, not AI settings. */
export function pinnedProviderUnavailableMessage(provider: AIProvider): string | null {
  if (provider === 'claude-cli') return 'Claude CLI bulunamadı — Claude Code\'u kurup giriş yap ya da rozetten Gemini seç.';
  if (provider === 'gemini') return 'Gemini anahtarı yok — Provider keys\'e ekle ya da rozetten Claude seç.';
  return null;
}
