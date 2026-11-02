import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, Check, Loader2, Lock, Sparkles, Undo2, Unlock, Wand2, X } from 'lucide-react';
import { EnhanceModelBadge } from '../EnhanceModelBadge';
import { BOGAZ_DUELLOSU, estimateSceneCount, findFormat, type FactoryLanguage, type FormatCard } from '../../lib/contentFactory/formats';
import { DURATIONS, LIMITS, OUTPUT_LANGS, PAYMENT_MODES, STYLE_MODES, effectiveOutputLang, usesDraftStyle, type DraftFields, type DraftPatch, type DurationSec, type OutputLang, type StyleMode } from '../../lib/contentFactory/project';
import { draftFormatCard, type CustomStyle } from '../../lib/contentFactory/styles';
import { MyStylesMenu, ReelPanel, sourceKey, StyleEditor, SuggestPanel, presetStyle, useSavedStyles, useStyleStatus, type SavedStylesController } from './StyleModes';
import { formatSeconds, formatUsd, t, type MessageKey } from '../../lib/contentFactory/i18n';
import { BUDGET_QUICK_PICKS, isQuickPickCap, parseBudgetCapInput } from '../../lib/contentFactory/budget';
import { Badge, BlockerHint, CARD_CLASS, CHIP_CLASS, FIELD_CLASS, LABEL_CLASS, Segmented, Switch } from './ui';
import { markAddedWords } from '../../lib/contentFactory/planReview';
import { ENHANCE_NOTE_MAX, useFactoryProvider, type TopicEnhanceController } from './usePlanFlow';

interface SetupStepProps {
  language: FactoryLanguage;
  fields: DraftFields;
  onChange: (patch: DraftPatch) => void;
  showIssues: boolean;
  topicRef?: React.Ref<HTMLTextAreaElement>;
  enhance: TopicEnhanceController;
  /** Focuses the topic field (the fix for a disabled Enhance). */
  onFixTopic?: () => void;
  /** Saved draft id (budget check of the paid reel lookup); null before the first save. */
  projectId?: string | null;
  /** Language of the saved plan (null before one exists): a changed output language shows when it applies. */
  planLang?: OutputLang | null;
}

/** "Çıktı dili": the language the plan text is written in, per episode (production prompts stay English). */
export function OutputLangField({ language, value, planLang = null, onChange }: { language: FactoryLanguage; value: OutputLang; planLang?: OutputLang | null; onChange: (value: OutputLang) => void }) {
  const label = t(language, 'setup.outputLang');
  return <div className="flex flex-col items-end gap-1">
    <div className="flex items-center gap-2" title={t(language, 'setup.outputLangHint')}>
      <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-gray-500">{label}</span>
      <Segmented size="sm" label={label} value={value} onChange={onChange} options={OUTPUT_LANGS.map(lang => ({ value: lang, label: lang.toUpperCase() }))} />
    </div>
    {planLang && planLang !== value && <p role="status" className="max-w-[40ch] text-right text-[10.5px] leading-snug text-amber-200/90">
      {t(language, 'setup.outputLangPending', { plan: t(language, planLang === 'en' ? 'lang.en' : 'lang.tr'), next: t(language, value === 'en' ? 'lang.en' : 'lang.tr') })}</p>}
  </div>;
}

/** Fork: step 1 of Content Factory (10 §2.2): the style explains itself, then
 * topic, length, budget, who writes the plan, critic and payment mode. */
export function SetupStep({ language, fields, onChange, showIssues, topicRef, enhance, onFixTopic, projectId = null, planLang = null }: SetupStepProps) {
  const id = useId();
  const provider = useFactoryProvider();
  const format = findFormat(fields.formatId) ?? null;
  const shownFormat = format ?? BOGAZ_DUELLOSU;
  const draftStyle = usesDraftStyle(fields);
  // A preset card fixes the length; a custom style and free mode use the chosen one.
  const fixedFormat = format && !draftStyle ? format : null;
  const durationSec = fixedFormat ? fixedFormat.totalSeconds : fields.durationSec;
  const scenes = estimateSceneCount(durationSec, draftFormatCard(fields, language) ?? format);
  const enhanceBlocker = fields.topic.trim() ? null : t(language, 'enhance.needsTopic');
  const topicMissing = showIssues && !fields.topic.trim();
  const saved = useSavedStyles();
  const { status, refresh: refreshStatus } = useStyleStatus();
  // "Özelleştir" opens a copy of the preset when the draft has no style yet; the other modes wait for a pick.
  const setMode = (styleMode: StyleMode) => onChange(styleMode === 'free' ? { styleMode, formatId: null }
    : styleMode === 'custom' && !fields.style ? { styleMode, formatId: fields.formatId ?? shownFormat.id, style: presetStyle(language, fields.formatId), durationSec: 30 }
      : styleMode === 'preset' ? { styleMode, formatId: fields.formatId ?? shownFormat.id, durationSec: (findFormat(fields.formatId) ?? shownFormat).totalSeconds as DurationSec }
        : { styleMode, formatId: fields.formatId ?? shownFormat.id, ...(fields.style ? { durationSec: fields.style.totalSeconds as DurationSec } : {}) });
  // The style's length is the episode length (both use 15/30/45/60).
  const pickStyle = (style: CustomStyle, styleMode?: StyleMode) => onChange({ style, durationSec: style.totalSeconds as DurationSec, formatId: fields.formatId ?? shownFormat.id, ...(styleMode ? { styleMode } : {}) });
  const setDuration = (durationSec: DurationSec) => onChange(draftStyle && fields.style
    ? { durationSec, style: { ...fields.style, totalSeconds: durationSec, beats: durationSec === fields.style.totalSeconds ? fields.style.beats : [] } }
    : { durationSec });
  const focusTopic = () => { if (onFixTopic) onFixTopic(); else if (topicRef && typeof topicRef === 'object') topicRef.current?.focus(); };
  const budgetRef = React.useRef<HTMLDivElement>(null);
  const fixBudget = () => { budgetRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); budgetRef.current?.querySelector<HTMLElement>('[aria-checked="true"], input, button')?.focus(); };

  return <div className="flex flex-col gap-5">
    {/* What a style is, in one line and one equation. */}
    <section className="flex items-start gap-2.5 rounded-xl border border-violet-400/20 bg-gradient-to-r from-violet-500/10 to-violet-500/[0.02] px-3 py-2.5">
      <span aria-hidden="true" className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full bg-violet-500/15 text-[12px] font-extrabold text-violet-300">?</span>
      <div className="text-[12px] leading-relaxed">
        <span className="font-semibold text-white">{t(language, 'setup.whatTitle')}</span>{' '}
        <span className="text-gray-400">{t(language, 'setup.whatBody')}</span>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-gray-400">
          <span className="rounded-lg border border-violet-400/35 bg-black/20 px-2 py-0.5 text-violet-300">{t(language, 'setup.eqStyle')}</span>+
          <span className="rounded-lg border border-white/10 bg-black/20 px-2 py-0.5">{t(language, 'setup.eqTopic')}</span>=
          <span className="rounded-lg border border-white/10 bg-black/20 px-2 py-0.5">{t(language, 'setup.eqPlan')}</span>
          <span className="text-gray-500">· {t(language, 'setup.eqNote')}</span>
        </div>
      </div>
    </section>

    <section aria-labelledby={`${id}-style`}>
      <h3 id={`${id}-style`} className="sr-only">{t(language, 'setup.eqStyle')}</h3>
      <Segmented label={t(language, 'setup.eqStyle')} value={fields.styleMode} onChange={setMode}
        options={STYLE_MODES.map(mode => ({ value: mode, label: t(language, `setup.mode.${mode}` as const) }))} />
      <div key={fields.styleMode} className="cf-step-in mt-2.5">
        {fields.styleMode === 'preset' && <StyleCard language={language} format={shownFormat} onTopic={topic => onChange({ topic })}
          menu={<MyStylesMenu language={language} saved={saved} onPick={style => pickStyle(style, 'custom')} />} />}
        {(fields.styleMode === 'custom' || fields.styleMode === 'suggest' || fields.styleMode === 'reel') && <div className="flex flex-col gap-3">
          <p className="text-[11.5px] leading-relaxed text-gray-400">{t(language, `style.intro.${fields.styleMode}` as const)}</p>
          {fields.styleMode === 'suggest' && <SuggestPanel language={language} topic={fields.topic} status={status} current={fields.style} onPick={style => pickStyle(style)} onFocusTopic={focusTopic}
            projectId={projectId} budgetCapUsd={fields.budgetCapUsd} onFixBudget={fixBudget} />}
          {fields.styleMode === 'reel' && <ReelPanel language={language} status={status} refreshStatus={() => void refreshStatus()} paymentMode={fields.paymentMode} budgetCapUsd={fields.budgetCapUsd}
            projectId={projectId} onPick={style => pickStyle(style)} onFixBudget={fixBudget} />}
          <CurrentStyle language={language} style={fields.style} saved={saved} onPick={style => pickStyle(style)}
            onChange={style => onChange({ style, durationSec: style.totalSeconds as DurationSec })}
            onReset={fields.styleMode === 'custom' ? () => pickStyle(presetStyle(language, fields.formatId)) : undefined} />
        </div>}
        {fields.styleMode === 'free' && <div className={`${CARD_CLASS} p-3 text-[11.5px] leading-relaxed text-gray-400`}>{t(language, 'setup.modeFree')}</div>}
      </div>
    </section>

    <section className="grid gap-3 sm:grid-cols-2">
      <label className="block">
        <span className={`${LABEL_CLASS} block`}>{t(language, 'setup.series')}</span>
        <input className={FIELD_CLASS} value={fields.seriesTitle} maxLength={LIMITS.title} onChange={event => onChange({ seriesTitle: event.target.value })}
          placeholder={t(language, 'setup.seriesPlaceholder', { format: format?.title ?? 'Content Factory' })} />
      </label>
      <label className="block">
        <span className={`${LABEL_CLASS} block`}>{t(language, 'setup.episodeTitle')}</span>
        <input className={FIELD_CLASS} value={fields.title} maxLength={LIMITS.title} onChange={event => onChange({ title: event.target.value })} placeholder={t(language, 'setup.episodePlaceholder')} />
      </label>
    </section>

    <section>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <label htmlFor={`${id}-topic`} className={`${LABEL_CLASS} block`}>{t(language, 'setup.topic')}</label>
        <OutputLangField language={language} value={effectiveOutputLang(fields, language)} planLang={planLang} onChange={outputLang => onChange({ outputLang })} />
      </div>
      <div className={`rounded-2xl border bg-black/20 px-3 pb-2 pt-2.5 transition-colors focus-within:bg-black/30 ${topicMissing ? 'border-amber-400/40' : 'border-violet-400/25 focus-within:border-violet-400/45'}`}>
        <textarea id={`${id}-topic`} ref={topicRef} value={fields.topic} rows={3} maxLength={LIMITS.topic}
          aria-invalid={topicMissing || undefined} aria-describedby={topicMissing ? `${id}-topic-error` : undefined}
          onChange={event => onChange({ topic: event.target.value })}
          placeholder={t(language, 'setup.topicPlaceholder', { example: shownFormat.exampleTopic[language] })}
          className="cf-scroll w-full resize-y border-none bg-transparent text-[14px] leading-relaxed text-white outline-none placeholder:text-gray-600" />
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          {enhance.status === 'running'
            ? <button type="button" onClick={enhance.stop} className="flex items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/[0.12] px-2.5 py-1 text-[11px] font-semibold text-violet-200">
              <Loader2 size={12} className="cf-spin" />{t(language, 'enhance.running')}<span className="text-gray-400">· {t(language, 'enhance.stop')}</span>
            </button>
            : <button type="button" onClick={() => void enhance.run()} disabled={!!enhanceBlocker} title={enhanceBlocker ?? t(language, 'enhance.hint')}
              className="cf-shimmer flex items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/[0.12] px-2.5 py-1 text-[11px] font-semibold text-violet-300 hover:bg-violet-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 disabled:cursor-not-allowed disabled:opacity-50">
              <Sparkles size={12} />{t(language, 'setup.enhance')}<kbd className="rounded border border-white/10 border-b-2 px-1 font-mono text-[10.5px] text-gray-400">⌘⇧E</kbd>
            </button>}
          {enhance.status !== 'running' && <BlockerHint text={enhanceBlocker} onFix={onFixTopic} />}
          <EnhanceModelBadge slot="contentFactory" lang={language} />
          {enhance.undoTopic !== null && <button type="button" onClick={enhance.undo} className="flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-[10.5px] text-gray-300 hover:bg-white/[0.05]"><Undo2 size={11} />{t(language, 'enhance.undo')}</button>}
          <span className="ml-auto text-[10px] tabular-nums text-gray-600">{t(language, 'setup.chars', { count: fields.topic.length, max: LIMITS.topic })}</span>
        </div>
      </div>
      {topicMissing && <p id={`${id}-topic-error`} role="alert" className="mt-1.5 text-[11px] text-amber-300">{t(language, 'setup.topicEmpty')}</p>}
      {enhance.error && <p role="alert" className="mt-1.5 text-[11px] text-amber-300">{enhance.error}</p>}
      {enhance.result && <EnhanceSuggestion language={language} topic={fields.topic} enhance={enhance} />}
    </section>

    <section className="grid gap-4 sm:grid-cols-2">
      <div>
        <div className={LABEL_CLASS}>{t(language, 'setup.duration')}</div>
        <Segmented label={t(language, 'setup.duration')} value={durationSec} onChange={setDuration}
          options={(fixedFormat ? DURATIONS.filter(value => value === fixedFormat.totalSeconds) : DURATIONS).map(value => ({ value, label: formatSeconds(language, value) }))} />
        {fixedFormat && <p className="mt-1.5 text-[10.5px] text-gray-400">{t(language, 'setup.durationFixed', { format: fixedFormat.title, seconds: formatSeconds(language, fixedFormat.totalSeconds) })}</p>}
        <p className="mt-1.5 text-[10.5px] text-gray-500">{t(language, 'setup.durationHint', { count: scenes })}</p>
      </div>
      <div ref={budgetRef}>
        <div className={LABEL_CLASS}>{t(language, 'setup.budget')}</div>
        <BudgetCapField language={language} value={fields.budgetCapUsd} onChange={budgetCapUsd => onChange({ budgetCapUsd })} />
        <p className="mt-1.5 text-[10.5px] text-gray-500">{t(language, 'setup.budgetHint')}</p>
      </div>
    </section>

    <section className={`${CARD_CLASS} p-3`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-white"><Wand2 size={14} className="text-violet-300" />{t(language, 'setup.planner')}{provider === 'gemini' ? <Badge tone="warn">{t(language, 'setup.plannerPaid')}</Badge> : <Badge tone="free">{t(language, 'setup.plannerFree')}</Badge>}</div>
          <p className="mt-1 max-w-[52ch] text-[11px] leading-snug text-gray-500">{t(language, 'setup.plannerHint')}</p>
        </div>
        <EnhanceModelBadge slot="contentFactory" lang={language} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
        {/* Compare / merge planning is not built yet: one plan is written, and the panel says so instead of offering a switch that does nothing. */}
        <span className="rounded-lg border border-white/10 bg-black/20 px-2 py-1 text-[11px] text-gray-300" title={t(language, 'setup.strategy.soon')}>{t(language, 'setup.strategy.single')}<span className="ml-1.5 text-[10px] text-gray-500">· {t(language, 'setup.strategy.soon')}</span></span>
        <Switch checked={fields.planner.critic} onChange={critic => onChange({ planner: { ...fields.planner, critic } })} label={t(language, 'setup.critic')} description={t(language, 'setup.criticHint')} />
      </div>
      <ol className="mt-3 flex flex-wrap items-center gap-1.5 text-[10.5px] text-gray-400" aria-label={t(language, 'setup.planner')}>
        {(['setup.flow.draft', 'setup.flow.check', ...(fields.planner.critic ? ['setup.flow.critic', 'setup.flow.fix'] as const : []), 'setup.flow.review'] as const).map((key, index) => <li key={key} className="flex items-center gap-1.5">
          {index > 0 && <ArrowRight size={10} className="text-gray-600" aria-hidden="true" />}
          <span className={`rounded-lg border bg-black/20 px-2 py-0.5 ${key === 'setup.flow.critic' || key === 'setup.flow.fix' ? 'border-violet-400/25 text-violet-300' : 'border-white/10'}`}>{t(language, key)}</span>
        </li>)}
      </ol>
    </section>

    <section>
      <div className={LABEL_CLASS}>{t(language, 'setup.payment')}</div>
      <Segmented label={t(language, 'setup.payment')} value={fields.paymentMode} onChange={paymentMode => onChange({ paymentMode })}
        options={PAYMENT_MODES.map(value => ({ value, label: t(language, `setup.payment.${value}` as const) }))} />
      <p className="mt-1.5 text-[10.5px] text-gray-500">{t(language, `setup.paymentHint.${fields.paymentMode}` as const)}</p>
    </section>
  </div>;
}

const RECIPE_KEYS = { tempo: 'setup.recipe.tempo', hook: 'setup.recipe.hook', camera: 'setup.recipe.camera', captions: 'setup.recipe.captions', audio: 'setup.recipe.audio', look: 'setup.recipe.look' } as const;

/** The style the custom, suggest and reel modes plan with: source, "my styles" and the editor. */
function CurrentStyle({ language, style, saved, onPick, onChange, onReset }: {
  language: FactoryLanguage; style: CustomStyle | null; saved: SavedStylesController; onPick: (style: CustomStyle) => void; onChange: (style: CustomStyle) => void; onReset?: () => void;
}) {
  return <section aria-label={t(language, 'style.current')}>
    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2"><span className={LABEL_CLASS + ' mb-0'}>{t(language, 'style.current')}</span>{style && <Badge tone="info">{t(language, sourceKey(style.source))}</Badge>}</div>
      <MyStylesMenu language={language} saved={saved} onPick={onPick} />
    </div>
    {style
      ? <StyleEditor language={language} style={style} onChange={onChange} saved={saved} onReset={onReset} />
      : <div className={`${CARD_CLASS} p-3 text-[11.5px] leading-relaxed text-gray-400`}>{t(language, 'style.noneYet')}</div>}
  </section>;
}

/** The preset card: cover, tempo strip with a playhead, the recipe with locks, and topic chips. */
function StyleCard({ language, format, onTopic, menu }: { language: FactoryLanguage; format: FormatCard; onTopic: (topic: string) => void; menu?: React.ReactNode }) {
  return <div className="flex flex-col gap-2.5">
    <div className={`${CARD_CLASS} p-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="h-10 w-10 shrink-0 rounded-lg" style={{ background: format.cover }} />
          <div>
            <div className="flex items-center gap-2"><span className="text-[13px] font-semibold text-white">{format.title}</span><Badge tone="ok">{t(language, 'setup.selected')}</Badge></div>
            <div className="text-[10.5px] text-gray-500">{format.subtitle[language]}</div>
          </div>
        </div>
        {menu}
      </div>
      <div className="cf-beat mt-3 flex h-[22px] gap-0.5 overflow-hidden rounded-md" style={{ '--cf-beat-duration': `${format.totalSeconds / 5}s` } as React.CSSProperties}
        role="img" aria-label={format.beats.map(beat => `${formatSeconds(language, beat.end - beat.start)}${beat.video ? ` ${t(language, 'preview.video')}` : ''}`).join(', ')}>
        {format.beats.map((beat, index) => <span key={index} title={beat.label[language]} style={{ flexGrow: beat.end - beat.start, flexBasis: 0 }} className={beat.video ? 'bg-cyan-500/25' : 'bg-[#1a2230]'} />)}
      </div>
      <div className="mt-0.5 flex justify-between text-[10px] text-gray-500">
        <span>{t(language, 'setup.beatStart')}</span>
        {format.drops.map(drop => <span key={drop}>{t(language, 'setup.beatDrop', { t: new Intl.NumberFormat(language === 'tr' ? 'tr-TR' : 'en-US', { minimumFractionDigits: 1 }).format(drop) })}</span>)}
        <span>{t(language, 'setup.beatEnd', { t: format.totalSeconds })}</span>
      </div>
      <div className="my-2.5 border-t border-white/[0.07]" />
      <dl className="grid grid-cols-[96px_minmax(0,1fr)_auto] items-start gap-x-2.5 gap-y-1.5 text-[11px]" title={t(language, 'setup.lockHint')}>
        {format.recipe.map(row => <React.Fragment key={row.field}>
          <dt className="font-semibold text-gray-500">{t(language, RECIPE_KEYS[row.field])}</dt>
          <dd className="text-gray-300">{row.text[language]}</dd>
          <dd className={`flex items-center gap-1 rounded-md border px-1.5 text-[10px] ${row.locked ? 'border-violet-400/25 text-violet-300' : 'border-white/10 text-gray-500'}`}>
            {row.locked ? <Lock size={9} aria-hidden="true" /> : <Unlock size={9} aria-hidden="true" />}{t(language, row.locked ? 'setup.locked' : 'setup.open')}
          </dd>
        </React.Fragment>)}
      </dl>
    </div>
    <div>
      <div className={LABEL_CLASS}>{t(language, 'setup.otherTopics')}</div>
      <div className="flex flex-wrap gap-1.5">
        {format.otherTopics.map(topic => <button key={topic.tr} type="button" onClick={() => onTopic(topic[language])}
          className={`${CHIP_CLASS} border-dashed border-violet-400/35 text-violet-300 hover:bg-violet-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50`}>{topic[language]}</button>)}
      </div>
    </div>
  </div>;
}

/** Enhance answer: the suggested topic with added words marked, hook chips and risk chips (10 §2.2). */
function EnhanceSuggestion({ language, topic, enhance }: { language: FactoryLanguage; topic: string; enhance: TopicEnhanceController }) {
  const result = enhance.result!;
  const noteId = useId();
  const running = enhance.status === 'running';
  return <div className="cf-drop mt-2 rounded-2xl border border-emerald-400/25 bg-emerald-500/[0.05] p-3" role="region" aria-label={t(language, 'enhance.title')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2 text-[11.5px] font-semibold text-emerald-200"><Sparkles size={13} />{t(language, 'enhance.title')}
        <span className="text-[10px] font-normal text-gray-500">{t(language, 'enhance.via', { provider: t(language, result.provider === 'gemini' ? 'provider.gemini' : 'provider.claude') })}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={enhance.reject} className="flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-gray-300 hover:bg-white/[0.05]"><X size={12} />{t(language, 'enhance.reject')}</button>
        <button type="button" onClick={enhance.accept} className="flex items-center gap-1 rounded-lg bg-emerald-500/80 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"><Check size={12} />{t(language, 'enhance.accept')}</button>
      </div>
    </div>
    <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-gray-100">
      {markAddedWords(topic, result.improvedTopic).map((part, index) => part.added ? <mark key={index} className="cf-added text-inherit">{part.text}</mark> : <React.Fragment key={index}>{part.text}</React.Fragment>)}
    </p>
    {result.angle && <p className="mt-1.5 text-[11px] text-gray-400"><span className="text-gray-500">{t(language, 'enhance.angle')}:</span> {result.angle}</p>}
    <div className={`${LABEL_CLASS} mt-2.5`} title={t(language, 'enhance.hookHint')}>{t(language, 'enhance.hooks')}</div>
    <div className="flex flex-wrap gap-1.5">
      {result.hookOptions.map(hook => <button key={hook} type="button" onClick={() => enhance.pickHook(hook)} title={t(language, 'enhance.hookHint')}
        className={`${CHIP_CLASS} border-lime-300/30 bg-lime-300/[0.06] font-semibold text-lime-200 hover:bg-lime-300/15`}>{hook}</button>)}
    </div>
    <div className={`${LABEL_CLASS} mt-2.5`}>{t(language, 'enhance.risks')}</div>
    <div className="flex flex-wrap gap-1.5">
      {result.risks.length
        ? result.risks.map(risk => <span key={risk} className={`${CHIP_CLASS} border-amber-400/30 bg-amber-500/[0.08] text-amber-200`}>{risk}</span>)
        : <span className={`${CHIP_CLASS} border-emerald-400/30 bg-emerald-500/[0.08] text-emerald-200`}>{t(language, 'enhance.noRisk')}</span>}
    </div>
    <label htmlFor={`${noteId}-note`} className={`${LABEL_CLASS} mt-2.5 block`}>{t(language, 'enhance.noteLabel')}</label>
    <div className="flex items-start gap-2">
      <textarea id={`${noteId}-note`} value={enhance.note} rows={1} maxLength={ENHANCE_NOTE_MAX} disabled={running}
        onChange={event => enhance.setNote(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!running) void enhance.runAgain(); } }}
        placeholder={t(language, 'enhance.notePlaceholder')}
        className="cf-scroll min-h-[32px] flex-1 resize-y rounded-lg border border-white/10 bg-black/20 px-2.5 py-1.5 text-[12px] leading-relaxed text-white outline-none placeholder:text-gray-600 focus:border-emerald-400/40 disabled:opacity-60" />
      {running
        ? <button type="button" onClick={enhance.stop} className="flex shrink-0 items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/[0.12] px-2.5 py-1 text-[11px] font-semibold text-violet-200">
          <Loader2 size={12} className="cf-spin" />{t(language, 'enhance.running')}<span className="text-gray-400">· {t(language, 'enhance.stop')}</span>
        </button>
        : <button type="button" onClick={() => void enhance.runAgain()} title={t(language, 'enhance.againHint')}
          className="flex shrink-0 items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/[0.12] px-2.5 py-1 text-[11px] font-semibold text-violet-300 hover:bg-violet-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50">
          <Wand2 size={12} />{t(language, 'enhance.again')}
        </button>}
    </div>
  </div>;
}

type CapChoice = number | null | 'custom';

/** Budget cap: quick picks (Yok / $10 / $20) plus "Özel", a validated USD amount. */
function BudgetCapField({ language, value, onChange }: { language: FactoryLanguage; value: number | null; onChange: (value: number | null) => void }) {
  const id = useId();
  const [custom, setCustom] = useState(() => !isQuickPickCap(value));
  const [text, setText] = useState(() => (isQuickPickCap(value) || value === null ? '' : String(value)));
  // Another draft (new episode, reload, delete) brings its own cap: the field follows it instead of keeping the old custom amount.
  const emitted = useRef(value);
  useEffect(() => {
    if (value === emitted.current) return;
    emitted.current = value;
    setCustom(!isQuickPickCap(value)); setText(isQuickPickCap(value) || value === null ? '' : String(value));
  }, [value]);
  const emit = (next: number | null) => { emitted.current = next; onChange(next); };
  const parsed = parseBudgetCapInput(text);
  const choice: CapChoice = custom ? 'custom' : value;
  const pick = (next: CapChoice) => {
    if (next === 'custom') { setCustom(true); if (!text && value !== null) setText(String(value)); return; }
    setCustom(false); emit(next);
  };
  const type = (next: string) => {
    setText(next);
    const result = parseBudgetCapInput(next);
    if (result.ok) emit(result.value);
  };
  const error = custom && text.trim() && parsed.ok === false ? t(language, `budget.error.${parsed.error}` as MessageKey) : null;
  return <div>
    <Segmented<CapChoice> label={t(language, 'setup.budget')} value={choice} onChange={pick}
      options={[...BUDGET_QUICK_PICKS.map(cap => ({ value: cap as CapChoice, label: cap === null ? t(language, 'setup.budgetNone') : formatUsd(language, cap) })),
        { value: 'custom' as CapChoice, label: custom && value !== null && !isQuickPickCap(value) ? `${t(language, 'setup.budgetCustom')} · ${formatUsd(language, value)}` : t(language, 'setup.budgetCustom') }]} />
    {custom && <div className="mt-2">
      <label htmlFor={`${id}-cap`} className="sr-only">{t(language, 'setup.budgetCustomLabel')}</label>
      <div className={`flex w-[180px] items-center gap-1 rounded-xl border bg-black/20 px-2.5 py-1.5 ${error ? 'border-amber-400/50' : 'border-white/10 focus-within:border-violet-400/45'}`}>
        <span className="text-[12px] text-gray-500" aria-hidden="true">$</span>
        <input id={`${id}-cap`} inputMode="decimal" autoFocus value={text} onChange={event => type(event.target.value)} placeholder={t(language, 'setup.budgetCustomPlaceholder')}
          aria-invalid={!!error || undefined} aria-describedby={`${id}-cap-note`} className="w-full bg-transparent text-[12.5px] tabular-nums text-white outline-none placeholder:text-gray-600" />
      </div>
      <p id={`${id}-cap-note`} role={error ? 'alert' : undefined} className={`mt-1 text-[10.5px] ${error ? 'text-amber-300' : 'text-gray-500'}`}>{error ?? t(language, 'setup.budgetCustomRange')}</p>
    </div>}
  </div>;
}
