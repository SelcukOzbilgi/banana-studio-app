import React, { useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Check, ChevronDown, Clapperboard, Film, Image as ImageIcon, Loader2, Lock, MessageSquareWarning, PencilLine, RefreshCw, Unlock, Users, X } from 'lucide-react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { formatSeconds, t, type MessageKey } from '../../lib/contentFactory/i18n';
import {
  elapsedSeconds, estimatePlanCost, findingsForScene, planWideFindings, progressStages, reviewErrors, sceneIssues, setCharacterLook,
  setScenePrompt, setSceneKind, videoCountInfo,
  type CritiqueFinding, type EpisodePlan, type PlanCharacter, type PlanRunView, type PlanScene, type PlanState, type SceneKind, type UnitPrices,
} from '../../lib/contentFactory/planReview';
import { CostMeter } from './CostMeter';
import { OutputLangField } from './SetupStep';
import type { OutputLang } from '../../lib/contentFactory/project';
import { Badge, BlockerHint, CARD_CLASS, FIELD_CLASS, LABEL_CLASS, Segmented, Switch } from './ui';
import type { PlanSaveState } from './usePlanFlow';
import { confirmToStill } from './VideoStep';

const providerLabel = (language: FactoryLanguage, provider: string | null | undefined) => t(language, provider === 'gemini' ? 'provider.gemini' : 'provider.claude');

// ── Progress ────────────────────────────────────────────────────────────────

const STATE_DOT: Record<string, string> = {
  done: 'bg-emerald-500/20 text-emerald-300', active: 'bg-violet-600 text-white', todo: 'bg-gray-800 text-gray-500',
  failed: 'bg-red-500/20 text-red-300', skipped: 'bg-gray-800 text-gray-600',
};

/** Fork: live progress of a plan run (draft → repair → critique → revision). */
export function PlanProgress({ language, run, now, cancelling, onCancel, onRetry, onDismiss }: {
  language: FactoryLanguage; run: PlanRunView; now: number; cancelling: boolean; onCancel: () => void; onRetry: () => void; onDismiss: () => void;
}) {
  const stages = progressStages(run);
  const running = run.status === 'running';
  const title = run.status === 'failed' ? t(language, 'progress.failed') : run.status === 'cancelled' ? t(language, 'progress.cancelled') : t(language, run.mode === 'critique' ? 'progress.titleCritique' : run.mode === 'revise' ? 'progress.titleRevise' : 'progress.title');
  return <section className={`${CARD_CLASS} p-4`} aria-live="polite" aria-busy={running || undefined}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        {running ? <Loader2 size={16} className="cf-spin text-violet-300" /> : run.status === 'failed' ? <AlertTriangle size={16} className="text-amber-300" /> : <X size={16} className="text-gray-400" />}
        <h3 className="text-[14px] font-bold text-white">{title}</h3>
        <span className="text-[11px] tabular-nums text-gray-500">{t(language, 'progress.elapsed', { s: elapsedSeconds(run, now) })}</span>
      </div>
      <span className={`text-[11px] ${run.provider === 'gemini' ? 'text-amber-300' : 'text-gray-500'}`}>{run.provider === 'gemini'
        ? t(language, 'progress.viaPaid', { provider: providerLabel(language, run.provider), count: run.steps.length })
        : t(language, 'progress.via', { provider: providerLabel(language, run.provider) })}</span>
    </div>
    <ol className="mt-3 flex flex-wrap items-center gap-2">
      {stages.map((stage, index) => <li key={stage.id} className="flex items-center gap-2">
        {index > 0 && <span className="h-px w-4 bg-white/10" aria-hidden="true" />}
        <span className={`flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-black/20 px-2 py-1 text-[11px] ${stage.state === 'active' ? 'text-violet-200' : 'text-gray-300'}`}>
          <span className={`grid h-4 w-4 place-items-center rounded-full text-[10px] ${STATE_DOT[stage.state]}`} aria-hidden="true">
            {stage.state === 'done' ? <Check size={10} strokeWidth={3} /> : stage.state === 'active' ? <Loader2 size={10} className="cf-spin" /> : index + 1}
          </span>
          {t(language, `progress.stage.${stage.id}` as MessageKey)}
          <span className="text-[10px] text-gray-500">· {t(language, `progress.state.${stage.state}` as MessageKey)}{stage.durationMs != null && stage.state === 'done' ? ` · ${Math.round(stage.durationMs / 1000)} s` : ''}</span>
        </span>
      </li>)}
    </ol>
    {run.error && <p role="alert" className="mt-3 rounded-lg border border-amber-400/20 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] leading-relaxed text-amber-200">{run.error[language] || run.error.tr}</p>}
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
      <span className="text-[10.5px] text-gray-500">{running ? t(language, 'progress.hint') : ''}</span>
      <div className="flex items-center gap-2">
        {running
          ? <button type="button" onClick={onCancel} disabled={cancelling} className="flex h-8 items-center gap-1.5 rounded-xl border border-white/10 px-3 text-[11.5px] text-gray-300 hover:bg-white/[0.05] disabled:opacity-60">
            {cancelling ? <Loader2 size={13} className="cf-spin" /> : <X size={13} />}{t(language, cancelling ? 'progress.cancelling' : 'progress.cancel')}
          </button>
          : <>
            <button type="button" onClick={onDismiss} className="h-8 rounded-xl px-3 text-[11.5px] text-gray-400 hover:bg-white/[0.05]">{t(language, 'progress.dismiss')}</button>
            <button type="button" onClick={onRetry} className="flex h-8 items-center gap-1.5 rounded-xl border border-violet-400/25 bg-violet-500/10 px-3 text-[11.5px] text-violet-200 hover:bg-violet-500/20"><RefreshCw size={13} />{t(language, 'progress.retry')}</button>
          </>}
      </div>
    </div>
  </section>;
}

// ── Review ──────────────────────────────────────────────────────────────────

export interface PlanStepProps {
  language: FactoryLanguage;
  state: PlanState | null | undefined;
  plan: EpisodePlan | null;
  onEdit: (change: (plan: EpisodePlan) => EpisodePlan) => void;
  saveState: PlanSaveState;
  onReloadPlan: () => void;
  run: PlanRunView | null;
  now: number;
  cancelling: boolean;
  startError: string | null;
  onCancel: () => void;
  onDismissRun: () => void;
  onCreatePlan: () => void;
  onRunCritic: () => void;
  /** "Ne değişsin?": revises the saved plan with the user's note (resolves false when it did not start). */
  onRevisePlan: (instruction: string) => Promise<boolean>;
  canCreate: boolean;
  createBlocker: string | null;
  /** Opens the setup step to fix the blocker (focuses the topic when it is missing). */
  onFixBlocker?: () => void;
  critic: boolean;
  onCritic: (critic: boolean) => void;
  budgetCapUsd: number | null;
  prices: UnitPrices;
  /** Provider the next plan run uses (the Content Factory badge). */
  provider: 'claude' | 'gemini';
  /** The episode's "Çıktı dili" (the next plan or revision is written in it). */
  outputLang: OutputLang;
  onOutputLang: (value: OutputLang) => void;
  /** Money a video scene's clip holds (finished, running or approved), for the "switch to still" confirmation. */
  clipPaidUsd?: (sceneId: string) => number | null;
}

/** Fork: step 2, the plan (10 §2.3–2.4): progress while it is written, then the review. */
export function PlanStep(props: PlanStepProps) {
  const { language, state, plan, run } = props;
  // The note outlives a failed run so "Retry" sends it again.
  const [note, setNote] = useState('');
  const showRun = run && (run.status === 'running' || run.status === 'failed' || run.status === 'cancelled');
  return <div className="flex flex-col gap-4">
    {props.startError && <p role="alert" className="flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-200"><AlertTriangle size={14} />{props.startError}</p>}
    {showRun && <PlanProgress language={language} run={run} now={props.now} cancelling={props.cancelling} onCancel={props.onCancel}
      onRetry={run.mode === 'critique' ? props.onRunCritic : run.mode === 'revise' ? () => void props.onRevisePlan(note) : props.onCreatePlan} onDismiss={props.onDismissRun} />}
    {plan && state ? <PlanReview {...props} plan={plan} state={state} busy={run?.status === 'running'} note={note} onNote={setNote} />
      : !showRun && <EmptyPlan {...props} />}
  </div>;
}

function EmptyPlan({ language, onCreatePlan, canCreate, createBlocker, onFixBlocker, critic, onCritic }: PlanStepProps) {
  return <div className="grid min-h-[300px] place-items-center rounded-2xl border border-dashed border-white/[0.09] bg-[#0f141b] p-8 text-center">
    <div className="max-w-[440px]">
      <span className="mx-auto grid h-11 w-11 place-items-center rounded-xl border border-violet-400/20 bg-violet-500/10 text-violet-300"><Clapperboard size={20} aria-hidden="true" /></span>
      <h2 className="mt-3 text-[15px] font-bold tracking-tight text-white">{t(language, 'review.empty.title')}</h2>
      <p className="mt-1.5 text-[12px] leading-relaxed text-gray-400">{t(language, 'review.empty.body')}</p>
      <div className="mt-4 flex justify-center"><Switch checked={critic} onChange={onCritic} label={t(language, 'review.criticToggle')} description={t(language, 'review.criticToggleHint')} /></div>
      <button type="button" onClick={onCreatePlan} disabled={!canCreate} title={createBlocker ?? undefined}
        className="mx-auto mt-4 flex h-10 items-center gap-1.5 rounded-xl bg-lime-300 px-4 text-[12.5px] font-bold text-gray-900 hover:bg-lime-200 disabled:cursor-not-allowed disabled:bg-gray-800 disabled:text-gray-500">{t(language, 'setup.createPlan')}</button>
      {createBlocker && (onFixBlocker
        ? <button type="button" onClick={onFixBlocker} className="mx-auto mt-2 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-violet-300 underline decoration-violet-400/40 underline-offset-2 hover:text-violet-200 hover:decoration-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50">
          <ArrowLeft size={13} aria-hidden="true" />{createBlocker}</button>
        : <p className="mt-2 text-[11.5px] text-gray-500">{createBlocker}</p>)}
    </div>
  </div>;
}

const SAVE_TEXT: Record<PlanSaveState, MessageKey | null> = { idle: null, saving: 'review.saving', saved: 'review.saved', error: 'review.saveError', conflict: 'review.conflict' };

/** Max length of the "Ne değişsin?" note (the server caps it at the same 1000). */
export const REVISE_NOTE_MAX = 1000;

function RevisePlan({ language, note, onNote, busy, onRevise }: { language: FactoryLanguage; note: string; onNote: (note: string) => void; busy: boolean; onRevise: (note: string) => Promise<boolean> }) {
  const id = useId();
  const empty = !note.trim();
  return <form className="mt-3 border-t border-white/[0.06] pt-3" onSubmit={event => { event.preventDefault(); if (!busy && !empty) void onRevise(note.trim()); }}>
    <label htmlFor={`${id}-note`} className={`${LABEL_CLASS} flex items-center gap-1`}><PencilLine size={11} aria-hidden="true" />{t(language, 'plan.revise.label')}</label>
    <div className="flex flex-wrap items-start gap-2">
      <textarea id={`${id}-note`} value={note} rows={2} maxLength={REVISE_NOTE_MAX} readOnly={busy} aria-describedby={`${id}-hint`}
        placeholder={t(language, 'plan.revise.placeholder')} onChange={event => onNote(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}
        className={`${FIELD_CLASS} cf-scroll min-w-[220px] flex-1 resize-y text-[12px] leading-relaxed`} />
      <button type="submit" disabled={busy || empty}
        className="flex h-8 items-center gap-1.5 rounded-xl border border-violet-400/25 bg-violet-500/10 px-3 text-[11.5px] text-violet-200 hover:bg-violet-500/20 disabled:opacity-50"><PencilLine size={13} />{t(language, 'plan.revise.action')}</button>
    </div>
    <p id={`${id}-hint`} className="mt-1 text-[10.5px] text-gray-500">{t(language, 'plan.revise.hint')}</p>
  </form>;
}

function PlanReview(props: PlanStepProps & { plan: EpisodePlan; state: PlanState; busy: boolean; note: string; onNote: (note: string) => void }) {
  const { language, plan, state, onEdit, busy } = props;
  const [open, setOpen] = useState<string | null>(plan.scenes[0]?.id ?? null);
  // Motions a toggle removed, so toggling back restores them (this session). The video prompt is kept in the plan (videoPromptStash).
  const remembered = useRef(new Map<string, { motion?: string | null }>());
  const validation = state.reviewValidation ?? state.validation;
  const info = videoCountInfo(plan, state.format.videoScenes);
  const cost = useMemo(() => estimatePlanCost(plan, props.prices, props.budgetCapUsd), [plan, props.prices, props.budgetCapUsd]);
  const sceneIds = plan.scenes.map(scene => scene.id);
  const errors = reviewErrors(validation).filter(issue => !issue.path.startsWith('scenes['));
  const saveText = SAVE_TEXT[props.saveState];

  const toggle = (scene: PlanScene, kind: SceneKind) => {
    if (scene.kind === kind) return;
    if (kind === 'still' && !confirmToStill(language, props.clipPaidUsd?.(scene.id) ?? null)) return;
    const memory = remembered.current.get(scene.id) ?? {};
    if (scene.kind === 'still') remembered.current.set(scene.id, { ...memory, motion: scene.motionIfStill });
    onEdit(current => setSceneKind(current, scene.id, kind, { motions: state.format.motionIfStill, rememberedMotion: memory.motion }));
  };

  return <div className="flex flex-col gap-4">
    <section className={`${CARD_CLASS} p-3.5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-gray-500">
            <Badge tone="info">{t(language, 'review.version', { n: state.generation })}</Badge>
            {state.editedAt && <span>{t(language, 'review.edited')}</span>}
            <span>{providerLabel(language, state.run.provider)}</span>
            {saveText && <span role="status" className={props.saveState === 'error' || props.saveState === 'conflict' ? 'text-amber-300' : props.saveState === 'saved' ? 'text-emerald-300' : ''}>· {t(language, saveText)}</span>}
            {busy && <span role="status" className="text-violet-200">· {t(language, 'review.lockedRun')}</span>}
            {props.saveState === 'conflict' && <button type="button" onClick={props.onReloadPlan} className="rounded-md border border-amber-300/30 px-1.5 text-amber-200 hover:bg-amber-500/10">{t(language, 'review.reload')}</button>}
          </div>
          <h2 className="mt-1 text-[16px] font-bold tracking-tight text-white">{plan.episode.title}</h2>
          <p className="mt-0.5 text-[12px] text-gray-400">{plan.episode.logline}</p>
          <p className="mt-1.5 text-[11.5px]"><span className="font-semibold text-gray-500">{t(language, 'review.hook')}:</span> <span className="font-bold text-white">{plan.hookText}</span></p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Switch checked={props.critic} onChange={props.onCritic} label={t(language, 'review.criticToggle')} description={t(language, 'review.criticToggleHint')} />
          <OutputLangField language={language} value={props.outputLang} planLang={plan.language === 'en' ? 'en' : 'tr'} onChange={props.onOutputLang} />
          <button type="button" onClick={() => props.onCreatePlan()} disabled={busy || !props.canCreate} title={props.createBlocker ?? undefined}
            className="flex h-8 items-center gap-1.5 rounded-xl border border-white/10 px-3 text-[11.5px] text-gray-300 hover:bg-white/[0.05] disabled:opacity-50"><RefreshCw size={13} />{t(language, 'plan.regenerate')}</button>
          {!busy && <BlockerHint text={props.createBlocker} onFix={props.onFixBlocker} />}
        </div>
      </div>
      {(errors.length > 0 || state.run.warnings.length > 0) && <ul className="mt-2.5 flex flex-col gap-1 text-[11px]">
        {errors.map(issue => <li key={issue.path + issue.code} className="flex items-start gap-1.5 text-amber-200"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{issue[language]}</li>)}
        {state.run.warnings.map(warning => <li key={warning.code} className="flex items-start gap-1.5 text-gray-400"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{warning[language]}</li>)}
      </ul>}
      <RevisePlan language={language} note={props.note} onNote={props.onNote} busy={busy} onRevise={props.onRevisePlan} />
    </section>

    <CostMeter language={language} cost={cost} budgetCapUsd={props.budgetCapUsd} planPaid={props.provider === 'gemini'} />

    <CriticPanel language={language} state={state} findings={planWideFindings(state.critique, sceneIds)} critic={props.critic} busy={busy} onRun={props.onRunCritic} />

    <section aria-labelledby="cf-scenes">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 id="cf-scenes" className={LABEL_CLASS}>{t(language, 'review.scenes')} · {plan.scenes.length}</h3>
        <span title={t(language, 'review.video.hint')}><Badge tone={info.tone === 'info' ? 'warn' : 'video'}>{t(language, `review.video.${info.tone}` as MessageKey, { count: info.count, min: state.format.videoScenes.min, max: state.format.videoScenes.max })}</Badge></span>
      </div>
      <ol className="flex flex-col gap-1.5">
        {plan.scenes.map((scene, index) => <React.Fragment key={scene.id}><SceneRow language={language} plan={plan} scene={scene} index={index} beat={state.format.beats[scene.beatIndex]}
          open={open === scene.id} onOpen={() => setOpen(current => current === scene.id ? null : scene.id)}
          findings={findingsForScene(state.critique, scene.id)} issues={sceneIssues(validation, index)}
          locked={busy} onKind={kind => toggle(scene, kind)} onPrompt={(field, value) => onEdit(current => setScenePrompt(current, scene.id, field, value))} /></React.Fragment>)}
      </ol>
    </section>

    <fieldset disabled={busy} className="contents">
      <CharacterList language={language} characters={plan.characters} onLook={(id, look) => onEdit(current => setCharacterLook(current, id, look))} />
    </fieldset>
  </div>;
}

function SceneRow({ language, plan, scene, index, beat, open, onOpen, findings, issues, onKind, onPrompt, locked }: {
  language: FactoryLanguage; plan: EpisodePlan; scene: PlanScene; index: number; beat: string | undefined; open: boolean; onOpen: () => void; locked: boolean;
  findings: CritiqueFinding[]; issues: ReturnType<typeof sceneIssues>; onKind: (kind: SceneKind) => void; onPrompt: (field: 'imagePrompt' | 'videoPrompt', value: string) => void;
}) {
  const id = useId();
  const names = scene.characterIds.map(cid => plan.characters.find(c => c.id === cid)?.name ?? cid).join(' · ');
  return <li className={`${CARD_CLASS} ${scene.kind === 'video' ? 'border-cyan-400/20' : ''}`}>
    <div className="flex flex-wrap items-center gap-2 px-3 py-2">
      <button type="button" onClick={onOpen} aria-expanded={open} aria-controls={`${id}-body`} title={t(language, open ? 'review.collapse' : 'review.expand')}
        className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50">
        <ChevronDown size={14} className={`cf-motion-safe shrink-0 text-gray-500 transition-transform ${open ? '' : '-rotate-90'}`} />
        <span className="w-8 shrink-0 font-mono text-[10.5px] text-gray-500">{scene.id}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] text-gray-100">{scene.beat}</span>
          <span className="block truncate text-[10px] text-gray-500">{beat ?? ''}{names ? ` · ${names}` : ''}</span>
        </span>
        <span className="shrink-0 text-[11px] tabular-nums text-gray-400">{formatSeconds(language, scene.durationSec)}</span>
        {findings.length > 0 && <span className="shrink-0" title={findings.map(f => f.problem).join('\n')}><Badge tone={findings.some(f => f.severity !== 'minor') ? 'warn' : 'info'}><MessageSquareWarning size={10} />{findings.length}</Badge></span>}
        {issues.length > 0 && <span className="shrink-0" title={issues.map(issue => issue[language]).join('\n')}><Badge tone="warn"><AlertTriangle size={10} />{issues.length}</Badge></span>}
      </button>
      <fieldset disabled={locked} className="contents">
        <Segmented<SceneKind> label={`${scene.id} · ${t(language, 'review.kind')}`} size="sm" value={scene.kind} onChange={onKind}
          options={[{ value: 'video', label: `▶ ${t(language, 'review.kind.video')}` }, { value: 'still', label: `▢ ${t(language, 'review.kind.still')}` }]} />
      </fieldset>
    </div>
    {open && <div id={`${id}-body`} className="cf-drop flex flex-col gap-2.5 border-t border-white/[0.06] px-3 pb-3 pt-2.5">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-gray-500">
        <span>{t(language, 'review.shot')}: <span className="text-gray-300">{[scene.shot.size, scene.shot.angle, scene.shot.camera].filter(Boolean).join(' · ')}</span></span>
        {scene.kind === 'still' && scene.motionIfStill && <span>{t(language, 'review.motion')}: <span className="text-gray-300">{scene.motionIfStill}</span></span>}
        {scene.onScreenText && <span>{t(language, 'review.onScreen')}: <span className="font-semibold text-white">{scene.onScreenText}</span></span>}
      </div>
      {scene.narration && <p className="text-[11px] text-gray-400"><span className="text-gray-500">{t(language, 'review.narration')}:</span> “{scene.narration}”</p>}
      <label className="block">
        <span className={`${LABEL_CLASS} flex items-center gap-1`}><ImageIcon size={11} aria-hidden="true" />{t(language, 'review.imagePrompt')}</span>
        <textarea value={scene.imagePrompt} rows={3} readOnly={locked} onChange={event => onPrompt('imagePrompt', event.target.value)} className={`${FIELD_CLASS} cf-scroll resize-y text-[12px] leading-relaxed`} />
      </label>
      {scene.kind === 'video' && <label className="block">
        <span className={`${LABEL_CLASS} flex items-center gap-1 text-cyan-300/80`}><Film size={11} aria-hidden="true" />{t(language, 'review.videoPrompt')}</span>
        <textarea value={scene.videoPrompt ?? ''} rows={2} readOnly={locked} onChange={event => onPrompt('videoPrompt', event.target.value)} className={`${FIELD_CLASS} cf-scroll resize-y border-cyan-400/15 text-[12px] leading-relaxed`} />
      </label>}
      {issues.length > 0 && <ul className="flex flex-col gap-0.5 text-[10.5px] text-amber-200">{issues.map(issue => <li key={issue.path + issue.code}>· {issue[language]}</li>)}</ul>}
      {findings.length > 0 && <ul className="flex flex-col gap-1.5">{findings.map((finding, i) => <React.Fragment key={i}><Finding language={language} finding={finding} /></React.Fragment>)}</ul>}
    </div>}
  </li>;
}

function Finding({ language, finding }: { language: FactoryLanguage; finding: CritiqueFinding }) {
  return <li className="rounded-lg border-l-2 border-violet-400/60 bg-violet-500/[0.06] px-2.5 py-1.5 text-[11px] leading-snug">
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge tone={finding.severity === 'minor' ? 'info' : 'warn'}>{t(language, `review.severity.${finding.severity}` as MessageKey)}</Badge>
      {finding.sceneId && <span className="font-mono text-[10px] text-gray-500">{finding.sceneId}</span>}
      <span className="text-[10px] text-gray-500">{finding.rule}</span>
    </div>
    <p className="mt-1 text-gray-200">{finding.problem}</p>
    <p className="mt-0.5 text-gray-400"><span className="text-gray-500">{t(language, 'review.suggestion')}:</span> {finding.suggestion}</p>
  </li>;
}

function CriticPanel({ language, state, findings, critic, busy, onRun }: { language: FactoryLanguage; state: PlanState; findings: CritiqueFinding[]; critic: boolean; busy: boolean; onRun: () => void }) {
  const critique = state.critique;
  return <section className="rounded-xl border border-violet-400/25 bg-violet-500/[0.04] p-3" aria-label={t(language, 'review.critic')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2 text-[12px] font-semibold text-violet-200"><MessageSquareWarning size={14} />{t(language, 'review.critic')}
        {critique && <Badge tone={critique.verdict === 'approve' ? 'ok' : 'warn'}>{t(language, 'review.criticScore', { score: critique.score })}</Badge>}
      </div>
      <button type="button" onClick={onRun} disabled={busy} className="rounded-lg border border-violet-400/25 px-2 py-1 text-[10.5px] text-violet-200 hover:bg-violet-500/10 disabled:opacity-50">
        {t(language, critique ? 'review.criticRerun' : 'review.criticRun')}
      </button>
    </div>
    {critique ? <>
      <p className="mt-1.5 text-[11.5px] leading-relaxed text-gray-300">{critique.summary}</p>
      <p className="mt-1 text-[10px] text-gray-500">{t(language, 'review.criticFrom', { provider: providerLabel(language, critique.provider) })}{critique.revised ? ` · ${t(language, 'review.criticRevised')}` : ''}</p>
      {critique.findings.length === 0 && <p className="mt-1.5 text-[11px] text-emerald-300">{t(language, 'review.criticNone')}</p>}
      {findings.length > 0 && <>
        <div className={`${LABEL_CLASS} mt-2.5`}>{t(language, 'review.planWide')}</div>
        <ul className="flex flex-col gap-1.5">{findings.map((finding, i) => <React.Fragment key={i}><Finding language={language} finding={finding} /></React.Fragment>)}</ul>
      </>}
    </> : <p className="mt-1.5 text-[11px] text-gray-400">{critic ? '' : t(language, 'review.criticOff')}</p>}
  </section>;
}

function CharacterList({ language, characters, onLook }: { language: FactoryLanguage; characters: PlanCharacter[]; onLook: (id: string, look: string) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  return <section aria-labelledby="cf-characters">
    <h3 id="cf-characters" className={`${LABEL_CLASS} flex items-center gap-1.5`}><Users size={11} aria-hidden="true" />{t(language, 'review.characters')} · {characters.length}</h3>
    <ul className="grid gap-2 sm:grid-cols-2">
      {characters.map(character => {
        const unlocked = editing === character.id;
        return <li key={character.id} className={`${CARD_CLASS} p-3`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: character.signatureColor }} aria-hidden="true" />
              <span className="truncate text-[12.5px] font-semibold text-white">{character.name}</span>
              <span className="text-[10px] text-gray-500">{character.role} · {character.power}</span>
            </div>
            <button type="button" onClick={() => setEditing(unlocked ? null : character.id)} aria-pressed={unlocked} title={t(language, 'review.lockHint')}
              className={`flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] ${unlocked ? 'border-amber-300/30 text-amber-200' : 'border-violet-400/25 text-violet-300'}`}>
              {unlocked ? <Unlock size={10} /> : <Lock size={10} />}{t(language, unlocked ? 'review.lock' : 'review.unlock')}
            </button>
          </div>
          <div className={`${LABEL_CLASS} mt-2`}>{t(language, 'review.lockedLook')}{unlocked ? '' : ` · ${t(language, 'review.locked')}`}</div>
          {unlocked
            ? <textarea value={character.lockedLook} rows={4} onChange={event => onLook(character.id, event.target.value)} className={`${FIELD_CLASS} cf-scroll resize-y text-[11.5px] leading-relaxed`} />
            : <p className="text-[11px] leading-relaxed text-gray-300">{character.lockedLook}</p>}
          <div className={`${LABEL_CLASS} mt-2`}>{t(language, 'review.anchors')}</div>
          <div className="flex flex-wrap gap-1">{character.identityAnchors.map(anchor => <span key={anchor} className="rounded-md border border-white/10 bg-black/20 px-1.5 py-0.5 text-[10px] text-gray-300">{anchor}</span>)}</div>
        </li>;
      })}
    </ul>
  </section>;
}
