/** Fork: Content Factory Montaj/Bitti client. Every call goes to the desktop
 * server (/api/content-factory-montage), which edits the montage, renders it
 * locally with HyperFrames, opens Studio, runs the critic (Claude free; Gemini
 * only with the estimate the panel showed) and saves the final MP4 into the
 * gallery. Documented in docs/fork/content-factory/12-montaj-bitti.md. */
import { FactoryRequestError } from './contentFactoryPlanService';
import type { FactoryLanguage } from '../lib/contentFactory/formats';
import type { FactoryProject } from '../lib/contentFactory/project';
import type { FinalSummary, MontageEdits, MontageView, RenderQuality, RenderSource } from '../lib/contentFactory/montage';

const PATH = '/api/content-factory-montage';

/** A refused request with the server's detail (missing scenes, the Gemini estimate, the Studio download link). */
export class MontageRequestError extends FactoryRequestError {
  detail: unknown;
  constructor(base: FactoryRequestError, detail: unknown) { super(base.status, base.code, base.message, base.messages); this.name = 'MontageRequestError'; this.detail = detail; }
}

async function send<T>(init: { method: 'GET' | 'POST'; query?: string; body?: Record<string, unknown>; signal?: AbortSignal }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(init.query ? `${PATH}?${init.query}` : PATH, {
      method: init.method, cache: 'no-store', credentials: 'same-origin', signal: init.signal,
      headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new FactoryRequestError(0, 'network', 'The local server did not answer.', { tr: 'Yerel sunucu yanıt vermedi.', en: 'The local server did not answer.' });
  }
  let data: any = null;
  try { data = await response.json(); } catch { /* handled below */ }
  if (!response.ok) {
    const base = new FactoryRequestError(response.status, String(data?.code ?? response.status), String(data?.error ?? `HTTP ${response.status}`), data?.messages && typeof data.messages.tr === 'string' ? data.messages : null);
    throw new MontageRequestError(base, data?.detail ?? null);
  }
  return data as T;
}

type Lang = FactoryLanguage;
const post = <T>(action: string, projectId: string, lang: Lang, extra: Record<string, unknown> = {}) => send<T>({ method: 'POST', body: { action, projectId, lang, ...extra } });

export const getMontage = (projectId: string, signal?: AbortSignal) =>
  send<{ montage: MontageView }>({ method: 'GET', query: `projectId=${encodeURIComponent(projectId)}`, signal }).then(data => data.montage);
/** Saves the light timeline edits made on top of `revision` (a stale revision answers 409 conflict). */
export const saveMontageEdits = (projectId: string, edits: MontageEdits, revision: number, lang: Lang) =>
  post<{ montage: MontageView }>('save', projectId, lang, { edits, revision }).then(data => data.montage);
export const composeMontagePreview = (projectId: string, lang: Lang, signal?: AbortSignal) =>
  send<{ preview: { url: string; revision: number; durationSec: number; placeholders: number } }>({ method: 'POST', body: { action: 'preview', projectId, lang }, signal }).then(data => data.preview);
export const startMontageRender = (projectId: string, quality: RenderQuality, source: RenderSource, lang: Lang) =>
  post<{ montage: MontageView }>('render', projectId, lang, { quality, source }).then(data => data.montage);
export const cancelMontageRender = (projectId: string, lang: Lang) => post<{ montage: MontageView }>('cancel', projectId, lang).then(data => data.montage);
export const openInStudio = (projectId: string, reset: boolean, lang: Lang) => post<{ montage: MontageView }>('studio', projectId, lang, { reset }).then(data => data.montage);
/** Gemini needs `confirmUsd`: the estimate the user saw and confirmed. */
export const startMontageCritique = (projectId: string, provider: 'claude' | 'gemini', confirmUsd: number | null, lang: Lang) =>
  post<{ montage: MontageView }>('critique', projectId, lang, { provider, ...(confirmUsd != null ? { confirmUsd } : {}) }).then(data => data.montage);
export const cancelMontageCritique = (projectId: string, lang: Lang) => post<{ montage: MontageView }>('critique_cancel', projectId, lang).then(data => data.montage);
export const finishEpisode = (projectId: string, renderId: string, lang: Lang) => post<{ final: FinalSummary; montage: MontageView }>('finish', projectId, lang, { renderId });
export const newSeriesEpisode = (projectId: string, topic: string, lang: Lang) => post<{ project: FactoryProject }>('new_episode', projectId, lang, { topic }).then(data => data.project);
export const duplicateEpisode = (projectId: string, lang: Lang) => post<{ project: FactoryProject }>('duplicate', projectId, lang).then(data => data.project);
export const exportEpisodeFolder = (projectId: string, lang: Lang) => post<{ export: { path: string } }>('export', projectId, lang).then(data => data.export);
export const revealFinalVideo = (projectId: string, lang: Lang) => post<{ revealed: boolean }>('reveal', projectId, lang);
