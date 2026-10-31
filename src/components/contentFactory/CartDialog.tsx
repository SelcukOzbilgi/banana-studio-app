import React, { useEffect, useRef } from 'react';
import { AlertTriangle, Loader2, RotateCcw, ShieldCheck, X } from 'lucide-react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { formatSeconds, formatUsd, t } from '../../lib/contentFactory/i18n';
import { cartGroups, meterShares, type CartBudget } from '../../lib/contentFactory/production';
import { BlockerHint } from './ui';
import type { CartController } from './useProduction';

/** Live meter: spent (emerald), approved and running (violet), this cart (lime, amber over the cap), with the cap line. */
function CartMeter({ language, budget, totalUsd, approximate }: { language: FactoryLanguage; budget: CartBudget; totalUsd: number; approximate: boolean }) {
  const shares = meterShares(budget);
  const capAt = budget.capUsd != null ? Math.min(1, budget.capUsd / shares.scale) : null;
  const usd = (value: number) => formatUsd(language, value);
  return <div className="rounded-xl border border-white/[0.07] bg-black/25 p-3">
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-gray-500">{t(language, 'cart.total')}</span>
      <span key={totalUsd} className={`cf-pop text-[22px] font-bold tabular-nums ${budget.exceeds ? 'text-amber-300' : 'text-lime-200'}`}>{approximate ? '≈ ' : ''}{usd(totalUsd)}</span>
    </div>
    <div className="relative mt-2 flex h-2.5 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden="true">
      <span className="cf-motion-safe bg-emerald-400/70 transition-[flex-grow] duration-300" style={{ flexGrow: shares.spent, flexBasis: 0 }} />
      <span className="cf-motion-safe bg-violet-500/70 transition-[flex-grow] duration-300" style={{ flexGrow: shares.approved, flexBasis: 0 }} />
      <span className={`cf-motion-safe transition-[flex-grow] duration-300 ${budget.exceeds ? 'bg-amber-400/80' : 'bg-lime-300/80'}`} style={{ flexGrow: shares.cart, flexBasis: 0 }} />
      <span style={{ flexGrow: Math.max(0, 1 - shares.spent - shares.approved - shares.cart), flexBasis: 0 }} />
      {capAt != null && <span className="absolute inset-y-0 w-0.5 bg-white/60" style={{ left: `calc(${capAt * 100}% - 1px)` }} />}
    </div>
    <dl className="mt-2.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[11.5px]">
      <dt className="flex items-center gap-1.5 text-gray-500"><i className="h-2 w-2 rounded-sm bg-emerald-400/70" />{t(language, 'cart.spent')}</dt><dd className="text-right tabular-nums text-gray-300">{budget.spentApprox ? '≈ ' : ''}{usd(budget.spentUsd)}</dd>
      <dt className="flex items-center gap-1.5 text-gray-500"><i className="h-2 w-2 rounded-sm bg-violet-500/70" />{t(language, 'cart.approved')}</dt><dd className="text-right tabular-nums text-gray-300">{usd(budget.inFlightUsd + budget.pendingUsd)}</dd>
      <dt className="text-gray-500">{t(language, 'cart.after')}</dt><dd className={`text-right font-semibold tabular-nums ${budget.exceeds ? 'text-amber-300' : 'text-gray-100'}`}>{usd(budget.afterUsd)}</dd>
      <dt className="text-gray-500">{t(language, 'cart.cap')}</dt><dd className="text-right tabular-nums text-gray-300">{budget.capUsd == null ? t(language, 'cart.noCap') : usd(budget.capUsd)}</dd>
    </dl>
  </div>;
}

/** Fork: the approval dialog (10 §2.5 "Onay kuyruğu", G4/G14). Nothing paid starts without it. */
export function CartDialog({ language, cart }: { language: FactoryLanguage; cart: CartController }) {
  const panel = useRef<HTMLDivElement>(null);
  const ackRef = useRef<HTMLInputElement>(null);
  const open = cart.status !== 'closed';
  useEffect(() => { if (open) panel.current?.focus(); }, [open]);
  if (!open) return null;
  const quote = cart.quote;
  const busy = cart.status === 'approving';
  const groups = quote ? cartGroups(quote.lines) : [];
  const exceeds = !!quote?.budget.exceeds;
  const resume = cart.resume;
  const blocker = cart.status === 'loading' ? t(language, 'cart.loading')
    : resume ? null
    : !quote?.lines.length ? t(language, 'cart.empty')
    : exceeds && !cart.overAck ? t(language, 'cart.needsAck') : null;
  const title = resume ? t(language, 'cart.resumeTitle')
    : quote?.mode === 'stepwise' && quote.phase ? t(language, 'cart.title.stepwise', { phase: t(language, `cart.phase.${quote.phase}` as const) }) : t(language, 'cart.title.cart');
  const total = resume ? resume.totalUsd : quote?.totalUsd ?? 0;

  return <div className="fixed inset-0 z-[210] grid place-items-center bg-black/60 p-4" onMouseDown={event => { if (event.target === event.currentTarget && !busy) cart.close(); }}>
    <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); cart.close(); } }}
      className="cf-step-in flex max-h-[min(720px,90vh)] w-[min(560px,100%)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#11161d] text-[12px] text-gray-200 shadow-2xl outline-none">
      <header className="flex items-start justify-between gap-3 border-b border-white/[0.07] px-4 py-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-[15px] font-bold text-white"><ShieldCheck size={16} className="text-lime-300" />{title}</h2>
          <p className="mt-0.5 text-[11.5px] leading-snug text-gray-400">{resume ? t(language, 'cart.resumeBody', { count: resume.itemIds.length }) : t(language, 'cart.lead')}</p>
        </div>
        <button type="button" onClick={cart.close} disabled={busy} aria-label={t(language, 'cart.cancel')} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-gray-400 hover:bg-white/5 hover:text-white disabled:opacity-40"><X size={16} /></button>
      </header>

      <div className="cf-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {cart.status === 'loading' && <p className="flex items-center gap-2 py-6 text-gray-400"><Loader2 size={14} className="cf-spin" />{t(language, 'cart.loading')}</p>}
        {quote && !resume && <CartMeter language={language} budget={quote.budget} totalUsd={quote.totalUsd} approximate={quote.approximate} />}
        {groups.map(group => <section key={group.phase} aria-label={t(language, `cart.phase.${group.phase}` as const)}>
          <h3 className="mb-1 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.06em] text-gray-500">
            <span>{t(language, `cart.phase.${group.phase}` as const)} · {group.lines.length}</span>
            <span className="tabular-nums text-gray-400">{group.approximate ? '≈ ' : ''}{formatUsd(language, group.subtotalUsd)}</span>
          </h3>
          <ul className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06] bg-black/15">
            {group.lines.map(line => <li key={line.itemId} className="flex items-center gap-2 px-2.5 py-1.5">
              <span className="min-w-0 flex-1 truncate text-gray-200">{line.label}{line.seconds ? <span className="ml-1.5 text-[10.5px] tabular-nums text-cyan-300/80">{formatSeconds(language, line.seconds)}</span> : null}{line.regenerate && <span className="ml-1.5 text-[10.5px] text-violet-300">{t(language, 'cart.regenerate')} · v{line.n}</span>}</span>
              <span className={`shrink-0 text-[10px] ${line.verified ? 'text-emerald-300/80' : 'text-amber-300/80'}`}>{t(language, line.verified ? 'cart.verified' : 'cart.unverified')}</span>
              <span className="w-[60px] shrink-0 text-right tabular-nums text-gray-300">{formatUsd(language, line.estimateUsd)}</span>
              <button type="button" onClick={() => cart.toggleLine(line.itemId)} disabled={busy} aria-label={t(language, 'cart.remove', { label: line.label })} className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-gray-500 hover:bg-white/5 hover:text-gray-200"><X size={12} /></button>
            </li>)}
          </ul>
        </section>)}
        {cart.removed.size > 0 && <button type="button" onClick={cart.restore} className="flex items-center gap-1.5 text-[11px] text-violet-300 hover:text-violet-200"><RotateCcw size={11} />{t(language, 'cart.restore')} ({cart.removed.size})</button>}
        {quote?.mode === 'stepwise' && quote.skipped.some(entry => entry.reason === 'next_step') && <p className="text-[11px] text-gray-500">{t(language, 'cart.nextStepNote')}</p>}
        {!!quote?.unavailable.length && <details className="text-[11px] text-gray-500">
          <summary className="cursor-pointer select-none">{t(language, 'cart.unavailable')} · {quote.unavailable.length}</summary>
          <ul className="mt-1 space-y-0.5">{quote.unavailable.map(entry => <li key={entry.itemId}>{entry.itemId} · {entry[language]}</li>)}</ul>
        </details>}
        {exceeds && !resume && quote && <div role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/[0.08] p-2.5 text-[11.5px] text-amber-200">
          <p className="flex items-start gap-1.5"><AlertTriangle size={13} className="mt-px shrink-0" />{t(language, 'cart.over', { after: formatUsd(language, quote.budget.afterUsd), cap: formatUsd(language, quote.budget.capUsd ?? 0) })}</p>
          <label className="mt-2 flex cursor-pointer items-center gap-2"><input ref={ackRef} type="checkbox" checked={cart.overAck} onChange={event => cart.setOverAck(event.target.checked)} className="accent-amber-400" />{t(language, 'cart.overAck')}</label>
        </div>}
        {cart.error && <p role="alert" className="flex items-start gap-1.5 text-[11.5px] text-amber-300"><AlertTriangle size={12} className="mt-px shrink-0" />{cart.error}</p>}
        <p className="text-[10.5px] leading-snug text-gray-600">{t(language, 'cart.note')}</p>
      </div>

      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-white/[0.07] px-4 py-3">
        {blocker && cart.status !== 'loading' && <BlockerHint text={blocker} onFix={exceeds && !cart.overAck ? () => ackRef.current?.focus() : null} className="mr-auto" />}
        <button type="button" onClick={cart.close} disabled={busy} className="h-9 rounded-xl border border-white/10 px-3 text-[12px] text-gray-300 hover:bg-white/[0.05] disabled:opacity-40">{t(language, 'cart.cancel')}</button>
        <button type="button" onClick={() => void cart.approve()} disabled={busy || !!blocker} title={blocker ?? undefined}
          className={`flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[12.5px] font-bold text-gray-900 disabled:cursor-not-allowed disabled:bg-gray-800/80 disabled:text-gray-500 ${exceeds || resume ? 'bg-amber-300 hover:bg-amber-200' : 'bg-lime-300 hover:bg-lime-200'}`}>
          {busy ? <><Loader2 size={14} className="cf-spin" />{t(language, 'cart.approving')}</>
            : t(language, resume ? 'cart.resume' : exceeds ? 'cart.approveOver' : 'cart.approve', { total: `${quote?.approximate && !resume ? '≈ ' : ''}${formatUsd(language, total)}` })}
        </button>
      </footer>
    </div>
  </div>;
}
