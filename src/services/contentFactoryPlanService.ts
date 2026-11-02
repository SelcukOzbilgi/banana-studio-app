/** Fork: Content Factory plan client. Topic Enhance and plan runs go to the
 * desktop server (desktop/server/contentFactory/routes.mjs), which picks the
 * provider from the contentFactory badge slot and runs the subscription CLI or
 * Gemini there; plan edits are a local store RPC. No key reaches the WebView. */
import { supabase } from './authService';
import { ContentFactoryError, type FactoryErrorCode } from './contentFactoryService';
import type { FactoryLanguage } from '../lib/contentFactory/formats';
import { wiroFixedPrice, type EpisodePlan, type PlanRunView, type PlanState, type TopicEnhanceResult, type UnitPrices } from '../lib/contentFactory/planReview';

export class FactoryRequestError extends Error {
  code: string;
  status: number;
  messages: { tr: string; en: string } | null;
  /** The server's answer body (e.g. `estimateUsd` of a paid call that needs confirming). */
  data: Record<string, unknown> | null;
  constructor(status: number, code: string, message: string, messages: { tr: string; en: string } | null, data: Record<string, unknown> | null = null) {
    super(message); this.name = 'FactoryRequestError'; this.status = status; this.code = code; this.messages = messages; this.data = data;
  }
}

/** The message in the panel language, falling back to whatever the server said. */
export const requestErrorText = (error: unknown, language: FactoryLanguage, fallback: string): string => {
  if (error instanceof FactoryRequestError) return error.messages?.[language] || error.message || fallback;
  if (error instanceof DOMException && error.name === 'AbortError') return fallback;
  return error instanceof Error && error.message ? error.message : fallback;
};

async function send<T>(path: string, init: { method: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method, cache: 'no-store', credentials: 'same-origin', signal: init.signal,
      headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new FactoryRequestError(0, 'network', 'The local server did not answer.', { tr: 'Yerel sunucu yanıt vermedi.', en: 'The local server did not answer.' });
  }
  let data: any = null;
  try { data = await response.json(); } catch { /* handled below */ }
  if (!response.ok) throw new FactoryRequestError(response.status, String(data?.code ?? response.status), String(data?.error ?? `HTTP ${response.status}`), data?.messages && typeof data.messages.tr === 'string' ? data.messages : null, data && typeof data === 'object' ? data : null);
  return data as T;
}

/** `previousSuggestion` + `instruction` make it an enhance-again round on the current suggestion. */
export const enhanceFactoryTopic = (input: { topic: string; formatId: string | null; projectId: string | null; lang: FactoryLanguage; outputLang?: FactoryLanguage; previousSuggestion?: string; instruction?: string }, signal?: AbortSignal) =>
  send<{ result: TopicEnhanceResult }>('/api/content-factory-enhance', { method: 'POST', body: input, signal }).then(data => data.result);

/** A paid (Gemini) run answers 402 `paid_confirm` with `estimateUsd` until it is sent again with `confirmUsd` equal to it. */
/** `revise` applies the user's "Ne değişsin?" note (`instruction`, ≤ 1000 chars) to the saved plan. */
export const startFactoryPlan = (projectId: string, lang: FactoryLanguage, mode: 'plan' | 'critique' | 'revise' = 'plan', confirmUsd?: number, instruction?: string) =>
  send<{ run: PlanRunView }>('/api/content-factory-plan', { method: 'POST', body: { projectId, lang, mode, ...(confirmUsd !== undefined ? { confirmUsd } : {}), ...(instruction !== undefined ? { instruction } : {}) } }).then(data => data.run);

export const getFactoryPlanRun = (projectId: string, signal?: AbortSignal) =>
  send<{ run: PlanRunView | null }>(`/api/content-factory-plan?projectId=${encodeURIComponent(projectId)}`, { method: 'GET', signal }).then(data => data.run);

export const cancelFactoryPlan = (projectId: string) =>
  send<{ run: PlanRunView | null; cancelled: boolean }>('/api/content-factory-plan-cancel', { method: 'POST', body: { projectId } });

const KNOWN_CODES = new Set<FactoryErrorCode>(['CF_CONFLICT', 'CF_NOT_FOUND', 'CF_INVALID', 'CF_LIMIT']);
export async function saveFactoryPlan(projectId: string, plan: EpisodePlan, planRevision: number): Promise<PlanState> {
  const { data, error } = await supabase.rpc('update_content_factory_plan', { p_id: projectId, p_plan: plan, p_plan_revision: planRevision });
  if (error) throw new ContentFactoryError(KNOWN_CODES.has(error.code as FactoryErrorCode) ? error.code as FactoryErrorCode : 'generic', error.message || 'The local store did not answer.');
  return data as PlanState;
}

/** Wiro image model the factory uses for scene stills and character sheets (04, 10 §2.4). */
export const FACTORY_IMAGE_SLUG = 'google/nano-banana-2-1';
let pricesRead: Promise<UnitPrices> | null = null;
/** Prices the app already knows: the saved Wiro catalog. Seedance clips have no Wiro catalog price, so they stay "≈". */
export function loadFactoryUnitPrices(): Promise<UnitPrices> {
  pricesRead ??= send<{ models?: { slug: string; prices?: { price: number; method: string; inputs?: Record<string, string> }[] }[] }>('/api/wiro-models', { method: 'GET' })
    .then(data => ({ imageUsd: wiroFixedPrice(data.models?.find(model => model.slug === FACTORY_IMAGE_SLUG)?.prices, { resolution: '1K' }), videoClipUsd: null }))
    .catch(() => { pricesRead = null; return { imageUsd: null, videoClipUsd: null }; });
  return pricesRead;
}

/** Draft preview: the server composes the saved plan with local placeholder frames (no image calls) and returns the player URL. */
export interface DraftPreview {
  url: string; runId: string; durationSec: number; sceneCount: number; planRevision: number | null;
  warnings: { sceneId: string | null; code: string; en: string; tr: string }[];
  cues: { sceneId: string; startSec: number; kind: 'sfx' | 'music'; name: string }[];
}
export const composeFactoryPreview = (projectId: string, lang: FactoryLanguage, signal?: AbortSignal) =>
  send<{ preview: DraftPreview }>('/api/content-factory-preview', { method: 'POST', body: { projectId, lang }, signal }).then(data => data.preview);
