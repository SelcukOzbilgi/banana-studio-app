import React from 'react';
import { CircleDollarSign, Clapperboard, Film, Images, Music, Scissors, Trophy, type LucideIcon } from 'lucide-react';
import { EnhanceModelBadge } from '../EnhanceModelBadge';
import { estimateSceneCount, videoBeatCount, type FactoryLanguage } from '../../lib/contentFactory/formats';
import { draftFormatCard } from '../../lib/contentFactory/styles';
import type { DraftFields, FactoryProject, FactoryStepId } from '../../lib/contentFactory/project';
import { formatSavedAt, formatSeconds, formatUsd, t } from '../../lib/contentFactory/i18n';
import { Badge, CARD_CLASS } from './ui';
import { costNoteKeys, type FactoryCostSummary } from './StepRail';

/** Fork: right column — what this episode is, which model writes, how it is paid. */
export function EpisodeInspector({ language, fields, project, cost }: { language: FactoryLanguage; fields: DraftFields; project: FactoryProject | null; cost?: FactoryCostSummary }) {
  const format = draftFormatCard(fields, language);
  const rows: [string, React.ReactNode][] = [
    [t(language, 'inspector.format'), format?.title ?? t(language, 'inspector.noFormat')],
    [t(language, 'inspector.duration'), formatSeconds(language, format?.totalSeconds ?? fields.durationSec)],
    [t(language, 'inspector.scenes'), `≈ ${estimateSceneCount(format?.totalSeconds ?? fields.durationSec, format)}`],
    [t(language, 'inspector.critic'), t(language, fields.planner.critic ? 'inspector.on' : 'inspector.off')],
    [t(language, 'inspector.payment'), t(language, `setup.payment.${fields.paymentMode}` as const)],
    [t(language, 'inspector.budget'), fields.budgetCapUsd === null ? t(language, 'setup.budgetNone') : <span className={cost?.estimate?.overBudget ? 'text-amber-300' : undefined}>{formatUsd(language, fields.budgetCapUsd)}</span>],
  ];
  return <section className={`${CARD_CLASS} p-4`} aria-label={t(language, 'inspector.title')}>
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-[13.5px] font-semibold text-white">{t(language, 'inspector.title')}</h3>
      {format && <Badge tone="info">{t(language, 'inspector.videoHint', { count: videoBeatCount(format), min: format.recommendedVideoRange[0], max: format.recommendedVideoRange[1] })}</Badge>}
    </div>
    <dl className="mt-2.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-[12px]">
      {rows.map(([label, value]) => <React.Fragment key={label}><dt className="text-gray-500">{label}</dt><dd className="truncate text-right text-gray-200">{value}</dd></React.Fragment>)}
    </dl>
    <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.07] pt-2.5">
      <span className="text-[12px] text-gray-500">{t(language, 'inspector.model')}</span>
      <EnhanceModelBadge slot="contentFactory" />
    </div>
    <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-white/[0.06] bg-black/20 px-2.5 py-2 text-[10.5px] text-gray-500">
      <CircleDollarSign size={13} className="shrink-0 text-gray-600" aria-hidden="true" />
      <span className="min-w-0">
        {cost?.estimate && <span className={`mr-1 font-semibold tabular-nums ${cost.estimate.overBudget ? 'text-amber-300' : 'text-gray-300'}`}>{cost.estimate.approximate ? '≈ ' : ''}{formatUsd(language, cost.estimate.totalUsd)}</span>}
        {costNoteKeys(cost).map(key => <span key={key} className={`block ${key === 'cost.geminiExtra' ? 'text-amber-300/70' : ''}`}>{t(language, key)}</span>)}
      </span>
    </div>
    <p className="mt-2 text-[10px] text-gray-600">{project ? t(language, 'inspector.updated', { time: formatSavedAt(language, project.updatedAt) }) : t(language, 'inspector.notSaved')}</p>
  </section>;
}

const EMPTY_ICONS: Record<Exclude<FactoryStepId, 'setup'>, LucideIcon> = { plan: Clapperboard, frames: Images, video: Film, audio: Music, montage: Scissors, done: Trophy };

/** Fork: placeholder screen for steps whose slice has not landed yet. */
export function EmptyStep({ language, step, hasDraft, onBack }: { language: FactoryLanguage; step: Exclude<FactoryStepId, 'setup'>; hasDraft: boolean; onBack: () => void }) {
  const Icon = EMPTY_ICONS[step];
  return <div className="grid min-h-[320px] place-items-center rounded-2xl border border-dashed border-white/[0.09] bg-[#0f141b] p-8 text-center">
    <div className="max-w-[420px]">
      <span className="mx-auto grid h-11 w-11 place-items-center rounded-xl border border-violet-400/20 bg-violet-500/10 text-violet-300"><Icon size={20} aria-hidden="true" /></span>
      <h2 className="mt-3 text-[15px] font-bold tracking-tight text-white">{t(language, `empty.${step}.title` as const)}</h2>
      <p className="mt-1.5 text-[12px] leading-relaxed text-gray-400">{t(language, `empty.${step}.body` as const)}</p>
      <div className="mt-3 flex items-center justify-center gap-2"><Badge tone="soon">{t(language, 'step.soon')}</Badge></div>
      {!hasDraft && <button type="button" onClick={onBack} className="mt-4 rounded-lg border border-white/10 px-3 py-1.5 text-[11.5px] text-gray-300 hover:bg-white/[0.05]">{t(language, 'empty.needsDraft')}</button>}
    </div>
  </div>;
}
