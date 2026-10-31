import { budgetOverage } from '../../lib/contentFactory/budget';
import React, { useEffect, useRef, useState } from 'react';
import { CircleDollarSign } from 'lucide-react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { formatUsd, t } from '../../lib/contentFactory/i18n';
import type { PlanCostEstimate } from '../../lib/contentFactory/planReview';
import { Badge, CARD_CLASS } from './ui';

/** Number that slides to its new value in 400 ms (10 §5); instant with reduced motion. */
function useTween(value: number): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { from.current = value; setShown(value); return; }
    const start = performance.now(), origin = from.current;
    let frame = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / 400), eased = 1 - (1 - k) ** 3;
      const next = origin + (value - origin) * eased;
      from.current = next; setShown(next);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return shown;
}

/** Fork: live cost estimate for the plan (images + clips), with the budget cap. */
export function CostMeter({ language, cost, budgetCapUsd, planPaid = false }: { language: FactoryLanguage; cost: PlanCostEstimate; budgetCapUsd: number | null; planPaid?: boolean }) {
  const total = useTween(cost.totalUsd);
  const overBy = budgetOverage(cost.totalUsd, budgetCapUsd);
  const approx = (known: boolean) => (known ? '' : '≈ ');
  return <section className={`${CARD_CLASS} p-3`} aria-label={t(language, 'costMeter.title')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2 text-[12px] font-semibold text-white"><CircleDollarSign size={14} className="text-lime-300" aria-hidden="true" />{t(language, 'costMeter.title')}</div>
      <div className="flex items-center gap-2">
        {cost.overBudget && <Badge tone="warn">{overBy != null ? t(language, 'budget.overBy', { amount: formatUsd(language, overBy) }) : t(language, 'costMeter.over')}</Badge>}
        <span key={cost.totalUsd} role="status" aria-live="polite" className={`cf-bump text-[18px] font-bold tabular-nums ${cost.overBudget ? 'text-amber-300' : 'text-lime-300'}`}>
          {cost.approximate ? '≈ ' : ''}{formatUsd(language, total)}
        </span>
      </div>
    </div>
    <div className="cf-bar mt-2 flex h-2 overflow-hidden rounded-full bg-black/30" aria-hidden="true">
      {cost.bar
        ? <><span className="bg-violet-500/70" style={{ flexGrow: cost.bar.image, flexBasis: 0 }} /><span className="bg-cyan-400/70" style={{ flexGrow: cost.bar.video, flexBasis: 0 }} /><span style={{ flexGrow: Math.max(0, 1 - cost.bar.image - cost.bar.video), flexBasis: 0 }} /></>
        : <><span className="bg-violet-500/70" style={{ flexGrow: cost.imageUsd || 0.0001, flexBasis: 0 }} /><span className="bg-cyan-400/70" style={{ flexGrow: cost.videoUsd, flexBasis: 0 }} /></>}
    </div>
    <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[11px]">
      <dt className="flex items-center gap-1.5 text-gray-400"><span className="h-2 w-2 rounded-sm bg-violet-500/70" aria-hidden="true" />{t(language, 'costMeter.images', { count: cost.stillImages + cost.characterSheets })}</dt>
      <dd className="text-right tabular-nums text-gray-200">{approx(cost.imagePriceKnown)}{formatUsd(language, cost.imageUsd)}</dd>
      <dt className="flex items-center gap-1.5 text-gray-400"><span className="h-2 w-2 rounded-sm bg-cyan-400/70" aria-hidden="true" />{t(language, 'costMeter.clips', { count: cost.videoClips })}</dt>
      <dd className="text-right tabular-nums text-gray-200">{approx(cost.videoPriceKnown || cost.videoClips === 0)}{formatUsd(language, cost.videoUsd)}</dd>
    </dl>
    <p className="mt-2 text-[10px] leading-snug text-gray-500">
      {budgetCapUsd === null ? t(language, 'costMeter.noCap') : t(language, 'costMeter.cap', { cap: formatUsd(language, budgetCapUsd) })}
      {' · '}{cost.approximate ? t(language, 'costMeter.approx') : t(language, 'costMeter.known')}
    </p>
    <p className={`mt-1 text-[10px] ${planPaid ? 'text-amber-300/80' : 'text-gray-600'}`}>{t(language, planPaid ? 'costMeter.planPaid' : 'costMeter.free')}</p>
  </section>;
}
