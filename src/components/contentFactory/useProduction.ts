import { useCallback, useEffect, useRef, useState } from 'react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { t } from '../../lib/contentFactory/i18n';
import { approvalRequest, withoutLines, type CartQuote, type ProductionPhase, type ProductionView } from '../../lib/contentFactory/production';
import { requestErrorText } from '../../services/contentFactoryPlanService';
import {
  ProductionRequestError, approveProduction, cancelProductionItem, getProduction, lockProductionItem, quoteProduction, resumeOverCap,
  retryProductionItem, selectProductionVersion,
} from '../../services/contentFactoryProductionService';

const POLL_MS = 2000;

/** Fork: one episode's production (generation core), polled while anything is queued or running. */
export function useProduction(projectId: string | null, language: FactoryLanguage, planRevision: number | null) {
  const [view, setView] = useState<ProductionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const projectRef = useRef(projectId); projectRef.current = projectId;
  const languageRef = useRef(language); languageRef.current = language;

  useEffect(() => { setView(null); setError(null); setNotice(null); }, [projectId]);

  const active = !!view?.active;
  useEffect(() => {
    if (!projectId) return;
    const abort = new AbortController();
    let timer = 0;
    const load = async () => {
      try {
        const next = await getProduction(projectId, abort.signal);
        if (abort.signal.aborted || projectRef.current !== projectId) return;
        setView(next); setError(null);
        if (next.active) timer = window.setTimeout(load, POLL_MS);
      } catch (reason) {
        if (abort.signal.aborted) return;
        // No plan yet is a normal state for this screen, not an error.
        if (reason instanceof ProductionRequestError && reason.code === 'no_plan') { setView(null); return; }
        setError(requestErrorText(reason, languageRef.current, t(languageRef.current, 'frames.error')));
        timer = window.setTimeout(load, POLL_MS * 3);
      }
    };
    void load();
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [projectId, active, planRevision, nonce]);

  const refresh = useCallback(() => setNonce(n => n + 1), []);
  /** Runs an action and adopts the view it returns; errors become the banner text. */
  const act = useCallback(async (run: (id: string) => Promise<ProductionView | null | void>) => {
    const id = projectRef.current;
    if (!id) return;
    try {
      const next = await run(id);
      if (next && projectRef.current === id) setView(next);
      setError(null);
    } catch (reason) {
      setError(requestErrorText(reason, languageRef.current, t(languageRef.current, 'frames.error')));
    }
  }, []);

  const lock = useCallback((itemId: string, locked: boolean) => act(id => lockProductionItem(id, itemId, locked, languageRef.current)), [act]);
  const select = useCallback((itemId: string, n: number) => act(id => selectProductionVersion(id, itemId, n, languageRef.current)), [act]);
  const cancel = useCallback((itemId: string) => act(async id => {
    const result = await cancelProductionItem(id, itemId, languageRef.current);
    setNotice(result.outcome.cancelled ? null : result.outcome.reason === 'already_sent' ? t(languageRef.current, 'frames.cancelSent') : null);
    return result.production;
  }), [act]);
  const dismissNotice = useCallback(() => setNotice(null), []);

  return { view, error, notice, dismissNotice, refresh, setView, lock, select, cancel };
}
export type ProductionController = ReturnType<typeof useProduction>;

export interface CartRequest { items?: string[]; phases?: ProductionPhase[] }
type CartStatus = 'closed' | 'loading' | 'ready' | 'approving';

/**
 * Fork: the cart and its approval dialog. In "Sepet" mode regenerate actions
 * collect here (extras) and go out with one approval; in "Adım adım" mode each
 * action opens the dialog for its own step. The server prices every line and
 * records the approval; the dialog only shows and confirms.
 */
/** Sepet extras per episode for this app session: they survive closing the panel and switching episodes. */
const savedExtras = new Map<string, ReadonlyMap<string, string | null>>();

export function useCart(projectId: string | null, language: FactoryLanguage, onApproved: (view: ProductionView) => void) {
  const [status, setStatus] = useState<CartStatus>('closed');
  const [quote, setQuote] = useState<CartQuote | null>(null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [extras, setExtrasState] = useState<ReadonlyMap<string, string | null>>(() => (projectId && savedExtras.get(projectId)) || new Map());
  const projectRef = useRef(projectId); projectRef.current = projectId;
  const setExtras = useCallback((change: (current: ReadonlyMap<string, string | null>) => ReadonlyMap<string, string | null>) => setExtrasState(current => {
    const next = change(current);
    const id = projectRef.current;
    if (id) { if (next.size) savedExtras.set(id, next); else savedExtras.delete(id); }
    return next;
  }), []);
  const [error, setError] = useState<string | null>(null);
  const [overAck, setOverAck] = useState(false);
  /** Paused-at-cap mode: an extra approval for these items instead of a new cart. */
  const [resume, setResume] = useState<{ itemIds: string[]; totalUsd: number } | null>(null);
  const request = useRef<CartRequest>({});
  const approved = useRef(onApproved); approved.current = onApproved;

  useEffect(() => { setStatus('closed'); setQuote(null); setExtrasState((projectId && savedExtras.get(projectId)) || new Map()); setResume(null); }, [projectId]);

  const open = useCallback(async (next: CartRequest = {}) => {
    if (!projectId) return;
    request.current = next;
    setResume(null); setRemoved(new Set()); setOverAck(false); setError(null); setStatus('loading');
    try { setQuote(await quoteProduction(projectId, next, language)); setStatus('ready'); }
    catch (reason) { setError(requestErrorText(reason, language, t(language, 'frames.error'))); setStatus('ready'); setQuote(null); }
  }, [projectId, language]);
  const openResume = useCallback((itemIds: string[], totalUsd: number) => {
    setResume({ itemIds, totalUsd }); setQuote(null); setError(null); setOverAck(false); setStatus('ready');
  }, []);
  const close = useCallback(() => { setStatus('closed'); setQuote(null); setResume(null); setError(null); }, []);

  const shown = quote ? withoutLines(quote, removed) : null;
  const toggleLine = useCallback((itemId: string) => setRemoved(current => {
    const next = new Set(current);
    if (next.has(itemId)) next.delete(itemId); else next.add(itemId);
    return next;
  }), []);
  const restore = useCallback(() => setRemoved(new Set()), []);

  const approve = useCallback(async () => {
    if (!projectId) return;
    setStatus('approving'); setError(null);
    try {
      if (resume) {
        const result = await resumeOverCap(projectId, resume.itemIds, resume.totalUsd, language);
        approved.current(result.production);
      } else {
        if (!shown || !shown.lines.length) { setStatus('ready'); return; }
        const prompts = Object.fromEntries([...extras].filter(([, prompt]) => !!prompt)) as Record<string, string>;
        const result = await approveProduction(projectId, { ...approvalRequest(shown, prompts), allowOverCap: shown.budget.exceeds && overAck }, language);
        approved.current(result.production);
        setExtras(current => { const next = new Map(current); for (const line of shown.lines) next.delete(line.itemId); return next; });
      }
      close();
    } catch (reason) {
      // The server answers a stale or over-cap approval with the fresh quote: show it, ask again.
      if (reason instanceof ProductionRequestError && reason.quote) { setQuote(reason.quote); setRemoved(new Set()); }
      setError(reason instanceof ProductionRequestError && reason.code === 'quote_changed' ? t(language, 'cart.changed') : requestErrorText(reason, language, t(language, 'frames.error')));
      setStatus('ready');
    }
  }, [projectId, resume, shown, extras, overAck, language, close]);

  const addExtra = useCallback((itemId: string, prompt: string | null = null) => setExtras(current => new Map(current).set(itemId, prompt)), []);
  const removeExtra = useCallback((itemId: string) => setExtras(current => { const next = new Map(current); next.delete(itemId); return next; }), []);

  return { status, quote: shown, fullQuote: quote, removed, toggleLine, restore, extras, addExtra, removeExtra, error, overAck, setOverAck, resume, open, openResume, close, approve, request };
}
export type CartController = ReturnType<typeof useCart>;

/** Retry never sends: it returns whether the item is still out, done, or needs a new approval (then the dialog opens). */
export async function retryItem(projectId: string, itemId: string, language: FactoryLanguage, cart: CartController, production: ProductionController) {
  try {
    const result = await retryProductionItem(projectId, itemId, language);
    production.setView(result.production);
    if (result.retry.status === 'needs_approval') await cart.open({ items: [itemId], phases: [] });
  } catch { production.refresh(); }
}
