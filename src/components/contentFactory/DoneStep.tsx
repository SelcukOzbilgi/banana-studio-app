import React, { useState } from 'react';
import { AlertTriangle, Copy, FolderOpen, FolderOutput, Loader2, Plus, Save, Trophy } from 'lucide-react';
import type { FactoryLanguage } from '../../lib/contentFactory/formats';
import { formatSeconds, formatUsd, t, type MessageKey } from '../../lib/contentFactory/i18n';
import type { FactoryProject } from '../../lib/contentFactory/project';
import type { FinalSummary, RenderRecord } from '../../lib/contentFactory/montage';
import { requestErrorText } from '../../services/contentFactoryPlanService';
import { duplicateEpisode, exportEpisodeFolder, finishEpisode, newSeriesEpisode, revealFinalVideo } from '../../services/contentFactoryMontageService';
import { Badge, BlockerHint, CARD_CLASS, FIELD_CLASS, LABEL_CLASS } from './ui';
import { MontageEmptyState, MontageLoading } from './MontageStep';
import type { MontageController } from './useMontage';

interface DoneStepProps {
  language: FactoryLanguage;
  projectId: string | null;
  montage: MontageController;
  /** Next-episode ideas from the plan (click fills the topic). */
  suggestions: { title: string; description: string }[];
  onGoMontage: () => void;
  onGoPlan: () => void;
  /** Opens another episode (a new one or a copy) in the panel. */
  onOpenProject: (project: FactoryProject) => void;
}

const BUTTON_LINE = 'flex h-9 items-center gap-1.5 rounded-xl border border-white/10 px-3 text-[12.5px] text-gray-200 hover:bg-white/[0.05] disabled:cursor-not-allowed disabled:text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50';
const BUTTON_LIME = 'flex h-10 items-center gap-1.5 rounded-xl bg-lime-300 px-4 text-[12.5px] font-bold text-gray-900 hover:bg-lime-200 disabled:cursor-not-allowed disabled:border disabled:border-white/[0.05] disabled:bg-gray-800/80 disabled:text-gray-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime-200/60';
const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(bytes < 10_485_760 ? 1 : 0)} MB`;

/** Fork: step 7 "Bitti": the final video into the gallery (series › episode
 * folder), what it cost against the plan's estimate, and what comes next:
 * a new episode of the series (locked characters carried over), a copy, the
 * project folder exported, the file shown in Finder. */
export function DoneStep({ language, projectId, montage, suggestions, onGoMontage, onGoPlan, onOpenProject }: DoneStepProps) {
  const view = montage.view;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const [showNew, setShowNew] = useState(false);

  if (montage.noPlan) return <MontageEmptyState language={language} title="montage.noPlanTitle" body="montage.noPlanBody" action="montage.goPlan" onAction={onGoPlan} />;
  if (!view || !projectId) return <MontageLoading language={language} montage={montage} />;

  const run = async (name: string, action: () => Promise<void>) => {
    setBusy(name); setError(null); setNotice(null);
    try { await action(); } catch (reason) { setError(requestErrorText(reason, language, t(language, 'montage.error'))); } finally { setBusy(null); }
  };
  const final = view.final;
  const finals = view.renders.filter(render => render.quality === 'final');
  const latestFinal = finals[0] ?? null;
  // A final rendered after the saved one can be saved too (it replaces the episode's final; the old copy stays in the gallery).
  const newerFinal = final && latestFinal && latestFinal.id !== final.renderId && !latestFinal.galleryId ? latestFinal : null;
  const save = (render: RenderRecord) => run('save', async () => { const result = await finishEpisode(projectId, render.id, language); montage.adopt(result.montage); });

  return <div className="space-y-4">
    <header className="max-w-[620px]">
      <h2 className="flex items-center gap-2 text-[17px] font-bold tracking-tight text-white"><Trophy size={17} className="text-lime-300" />{t(language, 'done.title')}</h2>
      <p className="mt-1 text-[12px] leading-relaxed text-gray-400">{t(language, 'done.lead')}</p>
    </header>

    {error && <div role="alert" className="flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-200"><AlertTriangle size={14} className="mt-px shrink-0" />{error}</div>}
    {notice && <p role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-500/[0.07] px-3 py-2 text-[11.5px] text-emerald-200">{notice}</p>}

    {newerFinal && <SaveRenderCard language={language} render={newerFinal} busy={busy === 'save'} onSave={() => void save(newerFinal)} note="done.newerFinal" />}
    {final ? <FinalCard language={language} final={final} /> : latestFinal
      ? <SaveRenderCard language={language} render={latestFinal} busy={busy === 'save'} onSave={() => void save(latestFinal)} />
      : <section className="grid min-h-[200px] place-items-center rounded-2xl border border-dashed border-white/[0.09] bg-[#0f141b] p-8 text-center">
        <div className="max-w-[420px]">
          <h3 className="text-[15px] font-bold text-white">{t(language, 'done.noRenderTitle')}</h3>
          <p className="mt-1.5 text-[12px] leading-relaxed text-gray-400">{t(language, 'done.noRenderBody')}</p>
          <button type="button" className={`${BUTTON_LIME} mx-auto mt-4`} disabled title={t(language, 'done.needsFinal')}><Save size={14} />{t(language, 'done.save')}</button>
          <p className="mt-2"><BlockerHint text={t(language, 'done.needsFinal')} onFix={onGoMontage} /></p>
        </div>
      </section>}

    <section className={`${CARD_CLASS} space-y-3 p-4`}>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BUTTON_LINE} disabled={!final || busy === 'reveal'} onClick={() => void run('reveal', async () => { await revealFinalVideo(projectId, language); })}><FolderOpen size={14} />{t(language, 'done.reveal')}</button>
        <button type="button" className={BUTTON_LINE} disabled={busy === 'export'} onClick={() => void run('export', async () => { const out = await exportEpisodeFolder(projectId, language); setNotice(t(language, 'done.exported', { path: out.path })); })}>
          {busy === 'export' ? <Loader2 size={14} className="cf-spin" /> : <FolderOutput size={14} />}{t(language, 'done.export')}
        </button>
        <button type="button" className={BUTTON_LINE} disabled={busy === 'duplicate'} onClick={() => void run('duplicate', async () => { onOpenProject(await duplicateEpisode(projectId, language)); })}>
          {busy === 'duplicate' ? <Loader2 size={14} className="cf-spin" /> : <Copy size={14} />}{t(language, 'done.duplicate')}
        </button>
        <button type="button" className={BUTTON_LINE} aria-expanded={showNew} onClick={() => setShowNew(value => !value)}><Plus size={14} />{t(language, 'done.newEpisode')}</button>
      </div>
      {!final && <BlockerHint text={t(language, 'done.notSavedReveal')} onFix={latestFinal ? () => void save(latestFinal) : onGoMontage} />}
      {showNew && <div className="space-y-2 rounded-xl border border-violet-400/20 bg-violet-500/[0.05] p-3">
        <label className="block"><span className={LABEL_CLASS}>{t(language, 'done.newTopic')}</span>
          <textarea className={`${FIELD_CLASS} min-h-[64px] resize-y`} value={topic} maxLength={2000} onChange={event => setTopic(event.target.value)} />
        </label>
        {suggestions.length > 0 && <div>
          <div className={LABEL_CLASS}>{t(language, 'done.suggestions')}</div>
          <div className="flex flex-wrap gap-1.5">{suggestions.map((idea, i) => <button key={i} type="button" title={idea.description} onClick={() => setTopic(`${idea.title}: ${idea.description}`)}
            className="rounded-full border border-white/10 px-2.5 py-1 text-[11px] text-gray-300 hover:border-violet-400/30 hover:bg-violet-500/10">{idea.title}</button>)}</div>
        </div>}
        <p className="text-[10.5px] text-gray-500">{t(language, 'done.newEpisodeHint')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={BUTTON_LIME} disabled={!topic.trim() || busy === 'new'} onClick={() => void run('new', async () => { onOpenProject(await newSeriesEpisode(projectId, topic, language)); setTopic(''); setShowNew(false); })}>
            {busy === 'new' ? <Loader2 size={14} className="cf-spin" /> : <Plus size={14} />}{t(language, 'done.create')}
          </button>
          {!topic.trim() && <BlockerHint text={t(language, 'done.needsTopic')} />}
        </div>
      </div>}
    </section>

    {view.renders.length > 0 && <details className={`${CARD_CLASS} px-4 py-3`}>
      <summary className="cursor-pointer text-[12px] font-semibold text-gray-300">{t(language, 'done.renders')} · {view.renders.length}</summary>
      <ul className="mt-2 space-y-2">{view.renders.map(render => <li key={render.id} className="flex flex-wrap items-center gap-3 text-[11.5px] text-gray-400">
        {render.url && <video src={render.url} controls playsInline preload="metadata" className="aspect-[9/16] w-[72px] rounded-md border border-white/10 bg-black" />}
        <span className="min-w-0 flex-1">
          <Badge tone={render.quality === 'final' ? 'free' : 'still'}>{t(language, render.quality === 'final' ? 'montage.render.final' : 'montage.render.draft')}</Badge>{' '}
          {render.source === 'studio' && <Badge tone="info">{t(language, 'montage.render.studioSource')}</Badge>}{' '}
          {formatSeconds(language, render.durationSec)} · {megabytes(render.bytes)} · {new Date(render.createdAt).toLocaleString(language === 'tr' ? 'tr-TR' : 'en-GB')}
          {render.quality === 'draft' && <span className="block text-[10.5px] text-gray-600">{t(language, 'done.draftOnly')}</span>}
          {render.galleryId && <span className="block text-[10.5px] text-emerald-300">{t(language, 'done.saved')}</span>}
        </span>
      </li>)}</ul>
    </details>}
  </div>;
}

function SaveRenderCard({ language, render, busy, onSave, note }: { language: FactoryLanguage; render: RenderRecord; busy: boolean; onSave: () => void; note?: MessageKey }) {
  return <section className={`${CARD_CLASS} flex flex-wrap items-start gap-4 p-4`}>
    {render.url && <video src={render.url} controls playsInline className="aspect-[9/16] w-[180px] rounded-lg border border-white/10 bg-black" />}
    <div className="min-w-0 flex-1 space-y-2">
      {note && <p className="text-[12px] font-semibold text-violet-200">{t(language, note)}</p>}
      <p className="text-[12px] text-gray-300">{formatSeconds(language, render.durationSec)} · {render.sceneCount} {t(language, 'done.scenes').toLowerCase()} · {megabytes(render.bytes)}</p>
      <button type="button" className={BUTTON_LIME} disabled={busy} onClick={onSave}>
        {busy ? <Loader2 size={14} className="cf-spin" /> : <Save size={14} />}{t(language, busy ? 'done.saving' : 'done.save')}
      </button>
      <p className="text-[10.5px] text-gray-500">{t(language, 'done.folderNote')}</p>
    </div>
  </section>;
}

function FinalCard({ language, final }: { language: FactoryLanguage; final: FinalSummary }) {
  const diff = final.estimateUsd == null ? null : Math.round((final.actualUsd - final.estimateUsd) * 100) / 100;
  const rows: [MessageKey, React.ReactNode][] = [
    ['done.duration', formatSeconds(language, final.durationSec)],
    ['done.scenes', String(final.sceneCount)],
    ['done.media', `${final.stillCount} / ${final.clipCount}`],
    ['done.actual', `${final.actualApprox ? '≈ ' : ''}${formatUsd(language, final.actualUsd)}`],
    ['done.estimate', final.estimateUsd == null ? t(language, 'done.none') : `${final.estimateApprox ? '≈ ' : ''}${formatUsd(language, final.estimateUsd)}`],
    ['done.diff', diff == null ? t(language, 'done.none') : <span className={diff > 0 ? 'text-amber-300' : 'text-emerald-300'}>{diff > 0 ? '+' : diff < 0 ? '−' : ''}{formatUsd(language, Math.abs(diff))}</span>],
  ];
  const providers: [MessageKey, string | null][] = [
    ['done.provider.plan', final.providers.plan], ['done.provider.images', final.providers.images], ['done.provider.video', final.providers.video], ['done.provider.render', final.providers.render],
  ];
  return <section className={`${CARD_CLASS} cf-pop flex flex-wrap items-start gap-5 p-4`}>
    {final.url && <video src={final.url} controls playsInline className="aspect-[9/16] w-[200px] rounded-lg border border-lime-300/30 bg-black shadow-[0_0_0_4px_rgba(190,242,100,0.06)]" />}
    <div className="min-w-[240px] flex-1">
      <p className="flex items-center gap-2 text-[13px] font-semibold text-lime-200"><Badge tone="ok">{t(language, 'done.saved')}</Badge></p>
      <p className="mt-1 text-[10.5px] text-gray-500">{t(language, 'done.folderNote')}</p>
      <h3 className="mt-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-gray-500">{t(language, 'done.summary')}</h3>
      <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[12px]">
        {rows.map(([key, value]) => <React.Fragment key={key}><dt className="text-gray-500">{t(language, key)}</dt><dd className="text-right tabular-nums text-gray-200">{value}</dd></React.Fragment>)}
      </dl>
      <h3 className="mt-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-gray-500">{t(language, 'done.providers')}</h3>
      <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[11.5px]">
        {providers.map(([key, value]) => <React.Fragment key={key}><dt className="text-gray-500">{t(language, key)}</dt><dd className="truncate text-right text-gray-300">{value ?? t(language, 'done.none')}</dd></React.Fragment>)}
      </dl>
    </div>
  </section>;
}
