/** Fork: Content Factory production client (the generation core's small API).
 * Every call goes to the desktop server (/api/content-factory-production);
 * the server prices the cart, records approvals, enforces the budget cap and
 * runs the app's own image queue and Seedance route. Nothing paid starts from
 * here without an approval the server recorded for exactly these lines and total.
 * The Video, Ses and Montaj steps reuse these functions.
 * Documented in docs/fork/content-factory/11-uretim-cekirdegi.md. */
import { FactoryRequestError } from './contentFactoryPlanService';
import type { FactoryLanguage } from '../lib/contentFactory/formats';
import type { Approval, ApprovalLine, CartQuote, ProductionPhase, ProductionView } from '../lib/contentFactory/production';

const PATH = '/api/content-factory-production';

/** A refused approval carries the fresh quote (prices changed, over the cap…) so the dialog can show it. */
export class ProductionRequestError extends FactoryRequestError {
  quote: CartQuote | null;
  constructor(base: FactoryRequestError, quote: CartQuote | null) { super(base.status, base.code, base.message, base.messages); this.name = 'ProductionRequestError'; this.quote = quote; }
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
    throw new ProductionRequestError(base, data?.quote ?? null);
  }
  return data as T;
}

/** Items, attempts, budget and the default cart of one episode. Poll it while `active`. */
export const getProduction = (projectId: string, signal?: AbortSignal) =>
  send<{ production: ProductionView }>({ method: 'GET', query: `projectId=${encodeURIComponent(projectId)}`, signal }).then(data => data.production);

/** Prices a cart. No request → the payment mode's default (cart: everything needed; stepwise: the next step). */
export const quoteProduction = (projectId: string, request: { items?: string[]; phases?: ProductionPhase[] } = {}, lang?: FactoryLanguage) =>
  send<{ quote: CartQuote }>({ method: 'POST', body: { action: 'quote', projectId, request, lang } }).then(data => data.quote);

/** Records the approval of exactly these lines at this total and starts them. Over the cap needs allowOverCap. */
export const approveProduction = (projectId: string, input: { lines: ApprovalLine[]; totalUsd: number; allowOverCap?: boolean }, lang?: FactoryLanguage) =>
  send<{ approval: Approval; production: ProductionView }>({ method: 'POST', body: { action: 'approve', projectId, ...input, lang } });

/** Extra approval for attempts the budget cap paused at send time. */
export const resumeOverCap = (projectId: string, itemIds: string[], totalUsd: number, lang?: FactoryLanguage) =>
  send<{ approval: Approval; production: ProductionView }>({ method: 'POST', body: { action: 'resume', projectId, itemIds, totalUsd, lang } });

export const cancelProductionItem = (projectId: string, itemId: string, lang?: FactoryLanguage) =>
  send<{ outcome: { cancelled: boolean; reason?: string }; production: ProductionView }>({ method: 'POST', body: { action: 'cancel', projectId, itemId, lang } });

/** Never sends: an attempt already out is observed; a failed one comes back with a one-line quote to approve. */
export const retryProductionItem = (projectId: string, itemId: string, lang?: FactoryLanguage) =>
  send<{ retry: { status: 'in_flight' | 'done' | 'needs_approval'; n?: number; quote?: CartQuote }; production: ProductionView }>({ method: 'POST', body: { action: 'retry', projectId, itemId, lang } });

export const selectProductionVersion = (projectId: string, itemId: string, n: number, lang?: FactoryLanguage) =>
  send<{ production: ProductionView }>({ method: 'POST', body: { action: 'select', projectId, itemId, n, lang } }).then(data => data.production);

/** Lock a character sheet / approve a still (a locked result feeds the next step and cannot be replaced). */
export const lockProductionItem = (projectId: string, itemId: string, locked: boolean, lang?: FactoryLanguage) =>
  send<{ production: ProductionView }>({ method: 'POST', body: { action: 'lock', projectId, itemId, locked, lang } }).then(data => data.production);
