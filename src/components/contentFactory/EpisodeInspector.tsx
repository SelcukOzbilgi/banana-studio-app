import React from 'react';
import { CircleDollarSign } from 'lucide-react';
import { EnhanceModelBadge } from '../EnhanceModelBadge';
import { estimateSceneCount, videoBeatCount, type FactoryLanguage } from '../../lib/contentFactory/formats';
import { draftFormatCard } from '../../lib/contentFactory/styles';
import type { DraftFields, FactoryProject } from '../../lib/contentFactory/project';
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
      <EnhanceModelBadge slot="contentFactory" lang={language} />
    </div>
    <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-white/[0.06] bg-black/20 px-2.5 py-2 text-[10.5px] text-gray-500">
      <CircleDollarSign size={13} className="shrink-0 text-gray-600" aria-hidden="true" />
      <span className="min-w-0">
        {/* Once production exists the number is what the note says: spent (actual) + approved + remaining (estimate), as on the rail. */}
        {cost?.production
          ? <span className={`mr-1 font-semibold tabular-nums ${cost.production.overCap ? 'text-amber-300' : 'text-gray-300'}`}>{cost.production.approximate || cost.production.remainingUsd > 0 ? '≈ ' : ''}{formatUsd(language, cost.production.spentUsd + cost.production.approvedUsd + cost.production.remainingUsd)}
            <span className="ml-1 font-normal text-gray-500">({t(language, 'inspector.spentOf', { spent: formatUsd(language, cost.production.spentUsd) })})</span></span>
          : cost?.estimate && <span className={`mr-1 font-semibold tabular-nums ${cost.estimate.overBudget ? 'text-amber-300' : 'text-gray-300'}`}>{cost.estimate.approximate ? '≈ ' : ''}{formatUsd(language, cost.estimate.totalUsd)}</span>}
        {costNoteKeys(cost).map(key => <span key={key} className={`block ${key === 'cost.geminiExtra' ? 'text-amber-300/70' : ''}`}>{t(language, key)}</span>)}
      </span>
    </div>
    <p className="mt-2 text-[10px] text-gray-600">{project ? t(language, 'inspector.updated', { time: formatSavedAt(language, project.updatedAt) }) : t(language, 'inspector.notSaved')}</p>
  </section>;
}
