import React from 'react';
import { Check } from 'lucide-react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import type { FactoryStepId } from '../../lib/contentFactory/project';
import { stepViews, type StepView } from '../../lib/contentFactory/steps';
import { formatUsd, t } from '../../lib/contentFactory/i18n';
import type { PlanCostEstimate } from '../../lib/contentFactory/planReview';

/** Cost summary shared by the rail and the inspector: the plan's image/clip estimate once a plan exists. */
export interface FactoryCostSummary {
  estimate: PlanCostEstimate | null;
  planPaid: boolean;
  capUsd?: number | null;
  overByUsd?: number | null;
  /** Generation core numbers once anything was approved or the plan exists (Harcanan/Onaylanan/Kalan). */
  production?: { spentUsd: number; approvedUsd: number; remainingUsd: number; approximate: boolean; overCap: boolean } | null;
}

/** Note under a cost summary: how the number is made, and that Gemini planning calls are billed outside it. */
export const costNoteKeys = (cost: FactoryCostSummary | undefined) => [
  cost?.production ? 'cost.fromProduction' as const : cost?.estimate ? 'cost.fromPlan' as const : 'cost.none' as const,
  ...(cost?.planPaid ? ['cost.geminiExtra' as const] : []),
];

interface StepRailProps {
  language: FactoryLanguage;
  projectStep: FactoryStepId | null;
  viewing: FactoryStepId;
  onSelect: (step: FactoryStepId) => void;
  subtitle?: Partial<Record<FactoryStepId, string>>;
  cost?: FactoryCostSummary;
}

const marker = (step: StepView) => step.progress === 'done'
  ? <span className="grid h-5 w-5 place-items-center rounded-full bg-emerald-500/15 text-emerald-300"><Check size={12} strokeWidth={3} /></span>
  : <span key={step.selected ? 'on' : 'off'} className={`grid h-5 w-5 place-items-center rounded-full text-[10.5px] font-bold ${step.selected ? 'cf-pop bg-violet-600 text-white' : step.progress === 'current' ? 'bg-violet-500/25 text-violet-200' : 'bg-gray-800 text-gray-500'}`}>{step.index + 1}</span>;

/** Fork: the step list. Vertical with the cost summary on wide windows,
 * a horizontal stepper on narrow ones (10 §6 G12). */
export function StepRail({ language, projectStep, viewing, onSelect, subtitle = {}, cost }: StepRailProps) {
  // With a production view the numbers are real: spent (finished), approved (queued + running), remaining (priced, not approved).
  // Before that nothing is generated or approved, so spent/approved are truly $0 and the remaining estimate follows the plan.
  const real = cost?.production ?? null;
  const remaining = real ? `${real.approximate ? '≈ ' : ''}${formatUsd(language, real.remainingUsd)}`
    : cost?.estimate ? `${cost.estimate.approximate ? '≈ ' : ''}${formatUsd(language, cost.estimate.totalUsd)}` : formatUsd(language, 0);
  const values = { 'cost.spent': formatUsd(language, real?.spentUsd ?? 0), 'cost.approved': formatUsd(language, real?.approvedUsd ?? 0), 'cost.remaining': remaining } as const;
  const overBudget = real ? real.overCap : !!cost?.estimate?.overBudget;
  const steps = stepViews(projectStep, viewing);
  return <>
    <nav aria-label={t(language, 'step.list')} className="hidden min-h-0 flex-col gap-0.5 md:flex">
      {steps.map(step => <button key={step.id} type="button" aria-current={step.selected ? 'step' : undefined} onClick={() => onSelect(step.id)}
        className={`cf-motion-safe grid grid-cols-[20px_1fr] items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 ${step.selected ? 'bg-violet-500/15 text-violet-200' : step.progress === 'done' ? 'text-gray-300 hover:bg-white/[0.04]' : 'text-gray-500 hover:bg-white/[0.04] hover:text-gray-300'}`}>
        {marker(step)}
        <span className="min-w-0">
          <span className="block truncate">{t(language, `step.${step.id}`)}</span>
          <span className="block truncate text-[10.5px] text-gray-600">{subtitle[step.id] ?? (step.implemented ? (step.progress === 'current' ? t(language, 'step.now') : '') : t(language, 'step.soon'))}</span>
        </span>
      </button>)}
      <div className="my-2 border-t border-white/[0.07]" />
      <div className="px-2.5 text-[11px] leading-relaxed text-gray-500">
        <div className="mb-1 font-semibold uppercase tracking-[0.06em] text-gray-600">{t(language, 'cost.title')}</div>
        {(['cost.spent', 'cost.approved', 'cost.remaining'] as const).map(key => <div key={key} className="flex justify-between gap-2"><span>{t(language, key)}</span><span className={`tabular-nums ${key === 'cost.remaining' && overBudget ? 'text-amber-300' : 'text-gray-400'}`}>{values[key]}</span></div>)}
        <div className="flex justify-between gap-2"><span>{t(language, 'cost.cap')}</span><span className={`tabular-nums ${cost?.overByUsd ? 'text-amber-300' : 'text-gray-400'}`}>{cost?.capUsd == null ? t(language, 'setup.budgetNone') : formatUsd(language, cost.capUsd)}</span></div>
        {cost?.overByUsd ? <div role="status" className="mt-1 text-[10.5px] font-semibold text-amber-300">{t(language, 'budget.overBy', { amount: formatUsd(language, cost.overByUsd) })}</div> : null}
        {costNoteKeys(cost).map(key => <div key={key} className={`mt-1 text-[10.5px] ${key === 'cost.geminiExtra' ? 'text-amber-300/70' : 'text-gray-600'}`}>{t(language, key)}</div>)}
      </div>
    </nav>
    <nav aria-label={t(language, 'step.list')} className="flex items-center gap-0 overflow-x-auto pb-1 md:hidden">
      {steps.map((step, index) => <React.Fragment key={step.id}>
        {index > 0 && <span className={`relative h-0.5 w-3 shrink-0 overflow-hidden rounded ${step.progress !== 'todo' ? 'bg-emerald-300/35' : 'bg-gray-800'}`} />}
        <button type="button" aria-current={step.selected ? 'step' : undefined} onClick={() => onSelect(step.id)}
          className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] ${step.selected ? 'border-violet-400/25 bg-violet-500/15 text-violet-300' : 'border-transparent text-gray-500'}`}>
          {marker(step)}{t(language, `step.${step.id}`)}
        </button>
      </React.Fragment>)}
    </nav>
  </>;
}
