/** Fork: Content Factory style modes client. Saved styles are local store RPCs;
 * suggestions and reel extraction go to the desktop server
 * (desktop/server/contentFactory/styles/routes.mjs), which runs the text
 * runner, ffmpeg or Apify there. No key reaches the WebView. */
import { supabase } from './authService';
import { ContentFactoryError, type FactoryErrorCode } from './contentFactoryService';
import { FactoryRequestError } from './contentFactoryPlanService';
import { uploadVideoBlobToPublicUrl } from './storageService';
import type { FactoryLanguage } from '../lib/contentFactory/formats';
import type { CustomStyle, SavedStyle } from '../lib/contentFactory/styles';

export interface StyleStatus {
  provider: 'claude' | 'gemini';
  providerPaid: boolean;
  geminiEstimateUsd: number;
  ffmpeg: { present: boolean };
  apify: { configured: boolean };
  maxReelFiles: number;
}

export interface ReelQuote { platform: 'instagram' | 'tiktok' | 'youtube'; url: string; actor: string; maxCostUsd: number; budgetCapUsd?: number | null; committedUsd?: number; overBudget?: boolean }
export interface ReelMetadata {
  platform: ReelQuote['platform']; author: string; caption: string; hashtags: string[]; durationSec: number | null;
  music: { title: string; artist: string; original: boolean } | null;
  stats: { views: number | null; likes: number | null; comments: number | null; shares: number | null };
}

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

export const getStyleStatus = (signal?: AbortSignal) => send<StyleStatus>('/api/content-factory-style-status', { method: 'GET', signal });

/** What a paid style call costs before it runs: the estimate and the episode cap check (projectId, or an unsaved draft's cap). */
export interface StyleCallQuote { provider: 'claude' | 'gemini'; paid: boolean; estimateUsd: number; budgetCapUsd?: number | null; committedUsd?: number; overBudget: boolean }
interface EpisodeRef { projectId: string | null; budgetCapUsd?: number | null }

export const quoteStyleSuggest = (input: { topic: string; lang: FactoryLanguage } & EpisodeRef) =>
  send<{ quote: StyleCallQuote }>('/api/content-factory-style-suggest', { method: 'POST', body: { ...input, quoteOnly: true } }).then(data => data.quote);
/** `confirmUsd`: the estimate the user approved (a Gemini call runs only with it). */
export const suggestFactoryStyles = (input: { topic: string; lang: FactoryLanguage; confirmUsd?: number } & EpisodeRef, signal?: AbortSignal) =>
  send<{ result: { styles: CustomStyle[]; provider: 'claude' | 'gemini' } }>('/api/content-factory-style-suggest', { method: 'POST', body: input, signal }).then(data => data.result);
export const quoteStyleFromFiles = (input: { lang: FactoryLanguage } & EpisodeRef) =>
  send<{ quote: StyleCallQuote }>('/api/content-factory-style-reel', { method: 'POST', body: { ...input, quoteOnly: true } }).then(data => data.quote);

/** Uploads the picked files as `cf_reel_*` media (the server deletes them after measuring), then extracts the style. */
export async function extractStyleFromFiles(input: { files: File[]; lang: FactoryLanguage; confirmUsd?: number } & EpisodeRef, signal?: AbortSignal) {
  const mediaUrls: string[] = [];
  for (const file of input.files) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const url = await uploadVideoBlobToPublicUrl(file, file.type || 'video/mp4', 'cf_reel', 'mp4');
    if (!url) throw new FactoryRequestError(0, 'upload', 'The video could not be uploaded.', { tr: 'Video yerel klasöre yüklenemedi.', en: 'The video could not be copied to the local folder.' });
    mediaUrls.push(url);
  }
  return send<{ result: { style: CustomStyle; provider: 'claude' | 'gemini'; evidence: { sceneCount: number; durations: number[]; sceneSec: { min: number; average: number; max: number } } } }>(
    '/api/content-factory-style-reel', { method: 'POST', body: { mediaUrls, lang: input.lang, projectId: input.projectId, budgetCapUsd: input.budgetCapUsd, ...(input.confirmUsd !== undefined ? { confirmUsd: input.confirmUsd } : {}) }, signal },
  ).then(data => data.result);
}

/** Without `approvedCostUsd` the server only quotes; with it (equal to the quote) it runs the paid Apify lookup. */
export const quoteReelUrl = (input: { url: string; lang: FactoryLanguage; projectId: string | null; budgetCapUsd?: number | null }) =>
  send<{ quote: ReelQuote }>('/api/content-factory-style-reel-url', { method: 'POST', body: input }).then(data => data.quote);
export const fetchReelUrl = (input: { url: string; lang: FactoryLanguage; projectId: string | null; budgetCapUsd?: number | null; approvedCostUsd: number }, signal?: AbortSignal) =>
  send<{ result: { style: CustomStyle; metadata: ReelMetadata; quote: ReelQuote } }>('/api/content-factory-style-reel-url', { method: 'POST', body: input, signal }).then(data => data.result);

const KNOWN_CODES = new Set<FactoryErrorCode>(['CF_CONFLICT', 'CF_NOT_FOUND', 'CF_INVALID', 'CF_LIMIT']);
async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new ContentFactoryError(KNOWN_CODES.has(error.code as FactoryErrorCode) ? error.code as FactoryErrorCode : 'generic', error.message || 'The local store did not answer.');
  return data as T;
}
export const listSavedStyles = () => rpc<SavedStyle[]>('list_content_factory_styles');
export const saveStyle = (style: CustomStyle) => rpc<SavedStyle>('save_content_factory_style', { p_style: style });
export const renameSavedStyle = (id: string, name: string) => rpc<SavedStyle>('rename_content_factory_style', { p_id: id, p_name: name });
export const deleteSavedStyle = (id: string) => rpc<boolean>('delete_content_factory_style', { p_id: id });
