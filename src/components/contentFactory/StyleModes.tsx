import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, FileVideo, Link2, Loader2, Lock, Pencil, RotateCcw, Save, Sparkles, Trash2, Unlock, X } from 'lucide-react';
import { BOGAZ_DUELLOSU, findFormat, type FactoryLanguage, type RecipeField } from '../../lib/contentFactory/formats';
import {
  STYLE_DURATIONS, STYLE_FIELDS, isSavedStyleId, sameStyle, sanitizeStyle, styleAsFormatCard, styleFromFormat,
  type CustomStyle, type SavedStyle, type StyleDuration, type StyleSource,
} from '../../lib/contentFactory/styles';
import { formatSeconds, formatUsd, t } from '../../lib/contentFactory/i18n';
import type { PaymentMode } from '../../lib/contentFactory/project';
import { requestErrorText } from '../../services/contentFactoryPlanService';
import { factoryErrorCode } from '../../services/contentFactoryService';
import {
  deleteSavedStyle, extractStyleFromFiles, fetchReelUrl, getStyleStatus, listSavedStyles, quoteReelUrl, quoteStyleFromFiles, quoteStyleSuggest, renameSavedStyle, saveStyle, suggestFactoryStyles,
  type ReelMetadata, type ReelQuote, type StyleCallQuote, type StyleStatus,
} from '../../services/contentFactoryStyleService';
import { postNativeAction } from '../../../desktop/shared/nativeBridge';
import { Badge, CARD_CLASS, CHIP_CLASS, FIELD_CLASS, LABEL_CLASS, Segmented } from './ui';

/** Fork: the working style modes of the setup step (10 §2.2): Özelleştir,
 * Konudan öner, Reel'den çıkar and "Kendi stillerim". Every AI or paid call is
 * one button press; paid ones show the estimate and wait for approval. */

/** i18n key of a style source label. */
export const sourceKey = (source: StyleSource) => `style.source.${source}` as const;

const RECIPE_KEYS = { tempo: 'setup.recipe.tempo', hook: 'setup.recipe.hook', camera: 'setup.recipe.camera', captions: 'setup.recipe.captions', audio: 'setup.recipe.audio', look: 'setup.recipe.look' } as const;
const BUTTON = 'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 disabled:cursor-not-allowed disabled:opacity-50';
const PRIMARY = `${BUTTON} bg-violet-600 text-white hover:bg-violet-500`;
const SECONDARY = `${BUTTON} border border-white/10 text-gray-300 hover:bg-white/[0.05]`;

/** Why a control is disabled, under it; a fixable reason is a link to the fix. */
export function DisabledReason({ reason, onFix, id }: { reason: string | null; onFix?: () => void; id?: string }) {
  if (!reason) return null;
  return <p id={id} className="mt-1.5 text-[11px] text-amber-300/90">
    {onFix ? <button type="button" onClick={onFix} className="underline decoration-dotted underline-offset-2 hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50">{reason}</button> : reason}
  </p>;
}

// ───────────────────────────────────────────────────────────── shared state

export function useStyleStatus() {
  const [status, setStatus] = useState<StyleStatus | null>(null);
  const refresh = useCallback(async () => { try { setStatus(await getStyleStatus()); } catch { setStatus(null); } }, []);
  useEffect(() => {
    void refresh();
    // Keys and ffmpeg are fixed outside the panel (Provider keys, Terminal): check again when the window comes back.
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);
  return { status, refresh };
}

export function useSavedStyles() {
  const [styles, setStyles] = useState<SavedStyle[]>([]);
  const [error, setError] = useState(false);
  const refresh = useCallback(async () => {
    try { setStyles(await listSavedStyles()); setError(false); } catch { setError(true); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const save = useCallback(async (style: CustomStyle) => { const saved = await saveStyle(style); await refresh(); return saved; }, [refresh]);
  const rename = useCallback(async (id: string, name: string) => { await renameSavedStyle(id, name); await refresh(); }, [refresh]);
  const remove = useCallback(async (id: string) => { await deleteSavedStyle(id); await refresh(); }, [refresh]);
  return { styles, error, refresh, save, rename, remove };
}
export type SavedStylesController = ReturnType<typeof useSavedStyles>;

/** Inline confirmation for a paid Gemini call: the estimate first, nothing sent before "Onayla". */
/** The paid call's quote: the estimate from the server, and the episode cap check (over the cap it cannot be approved). */
function PaidConfirm({ language, quote, onApprove, onCancel, onFixBudget }: { language: FactoryLanguage; quote: StyleCallQuote; onApprove: () => void; onCancel: () => void; onFixBudget?: () => void }) {
  return <div role="alertdialog" aria-label={t(language, 'paid.title')} className="cf-drop mt-2 rounded-xl border border-amber-400/30 bg-amber-500/[0.06] p-3">
    <div className="text-[12px] font-semibold text-amber-200">{t(language, 'paid.title')}</div>
    <p className="mt-1 text-[11.5px] leading-relaxed text-gray-300">{t(language, 'paid.body', { cost: formatUsd(language, quote.estimateUsd) })}</p>
    <div className="mt-2 flex justify-end gap-1.5">
      <button type="button" onClick={onCancel} className={SECONDARY}>{t(language, 'paid.cancel')}</button>
      <button type="button" onClick={onApprove} disabled={quote.overBudget} className={`${BUTTON} bg-amber-500/90 text-black hover:bg-amber-400`} autoFocus>{t(language, 'paid.approve')}</button>
    </div>
    {quote.overBudget && <div className="flex justify-end"><DisabledReason id="cf-paid-budget" reason={t(language, 'reel.overBudget', { cap: formatUsd(language, quote.budgetCapUsd ?? 0) })} onFix={onFixBudget} /></div>}
  </div>;
}

function CostBadge({ language, status }: { language: FactoryLanguage; status: StyleStatus | null }) {
  if (!status) return null;
  return status.providerPaid
    ? <Badge tone="warn">{t(language, 'ai.paid', { cost: formatUsd(language, status.geminiEstimateUsd) })}</Badge>
    : <Badge tone="free">{t(language, 'ai.free')}</Badge>;
}

// ───────────────────────────────────────────────────────────── my styles

export function MyStylesMenu({ language, saved, onPick }: { language: FactoryLanguage; saved: SavedStylesController; onPick: (style: CustomStyle) => void }) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const menuId = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', close);
    box.current?.addEventListener('keydown', escape);
    const element = box.current;
    return () => { document.removeEventListener('mousedown', close); element?.removeEventListener('keydown', escape); };
  }, [open]);
  const run = async (action: () => Promise<void>) => {
    setError(null);
    try { await action(); }
    catch (reason) { setError(factoryErrorCode(reason) === 'CF_CONFLICT' ? t(language, 'style.nameTaken') : t(language, 'style.saveError', { error: reason instanceof Error ? reason.message : '' })); }
  };
  return <div ref={box} className="relative">
    <button type="button" aria-expanded={open} aria-controls={menuId} onClick={() => { setOpen(value => !value); void saved.refresh(); }}
      className={`${CHIP_CLASS} border-violet-400/25 bg-violet-500/[0.06] text-violet-200 hover:bg-violet-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50`}>
      {t(language, 'myStyles.title')} ({saved.styles.length}) <ChevronDown size={12} aria-hidden="true" />
    </button>
    {open && <div id={menuId} className="cf-drop absolute right-0 z-20 mt-1.5 w-[320px] rounded-xl border border-white/10 bg-[#11161d] p-1.5 shadow-2xl">
      {saved.error && <p className="px-2 py-1.5 text-[11px] text-amber-300">{t(language, 'myStyles.error')}</p>}
      {!saved.styles.length && !saved.error && <p className="px-2 py-2 text-[11.5px] leading-snug text-gray-500">{t(language, 'myStyles.empty')}</p>}
      <ul className="cf-scroll max-h-[260px] overflow-y-auto">
        {saved.styles.map(style => <li key={style.id} className="rounded-lg px-2 py-1.5 hover:bg-white/[0.04]">
          {renaming?.id === style.id
            ? <form className="flex items-center gap-1.5" onSubmit={event => { event.preventDefault(); void run(async () => { await saved.rename(style.id, renaming.name); setRenaming(null); }); }}>
              <input autoFocus aria-label={t(language, 'myStyles.rename')} value={renaming.name} maxLength={80} onChange={event => setRenaming({ id: style.id, name: event.target.value })} className={`${FIELD_CLASS} py-1 text-[12px]`} />
              <button type="submit" disabled={!renaming.name.trim()} title={!renaming.name.trim() ? t(language, 'style.reasonNoName') : undefined} className={SECONDARY}><Check size={12} />{t(language, 'myStyles.renameSave')}</button>
              <button type="button" aria-label={t(language, 'myStyles.cancel')} onClick={() => setRenaming(null)} className="rounded p-1 text-gray-500 hover:text-gray-200"><X size={13} /></button>
            </form>
            : <div className="flex items-center gap-2">
              <span aria-hidden="true" className="h-6 w-6 shrink-0 rounded-md" style={{ background: (style.baseFormatId ? findFormat(style.baseFormatId)?.cover : null) ?? 'linear-gradient(180deg,#1e293b,#7c3aed)' }} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-semibold text-gray-100">{style.name}</div>
                <div className="truncate text-[10.5px] text-gray-500">{formatSeconds(language, style.totalSeconds)} · {style.bpm} BPM · {t(language, sourceKey(style.source))}</div>
              </div>
              <button type="button" onClick={() => { onPick(style); setOpen(false); }} className={`${BUTTON} bg-violet-500/15 text-violet-200 hover:bg-violet-500/25`}>{t(language, 'myStyles.use')}</button>
              <button type="button" aria-label={`${t(language, 'myStyles.rename')}: ${style.name}`} title={t(language, 'myStyles.rename')} onClick={() => setRenaming({ id: style.id, name: style.name })} className="rounded p-1 text-gray-500 hover:text-gray-200"><Pencil size={12} /></button>
              <button type="button" aria-label={`${t(language, 'myStyles.delete')}: ${style.name}`} title={t(language, 'myStyles.delete')}
                onClick={() => { if (window.confirm(t(language, 'myStyles.deleteConfirm', { name: style.name }))) void run(() => saved.remove(style.id)); }} className="rounded p-1 text-gray-500 hover:text-red-300"><Trash2 size={12} /></button>
            </div>}
        </li>)}
      </ul>
      {error && <p role="alert" className="px-2 py-1 text-[11px] text-amber-300">{error}</p>}
    </div>}
  </div>;
}

// ───────────────────────────────────────────────────────────── editor

interface EditorForm { name: string; bpm: string; min: string; max: string; video: string; totalSeconds: StyleDuration; rows: Record<RecipeField, { text: string; locked: boolean }> }
const toForm = (style: CustomStyle): EditorForm => ({
  name: style.name, bpm: String(style.bpm), min: String(style.sceneSec.min), max: String(style.sceneSec.max), video: String(style.videoScenes),
  totalSeconds: style.totalSeconds, rows: structuredClone(style.rows),
});
const number = (value: string) => Number(value.replace(',', '.'));

/** Strip of the style's beats (video beats in cyan), the same look as the preset card. */
export function BeatStrip({ language, style }: { language: FactoryLanguage; style: CustomStyle }) {
  const card = styleAsFormatCard(style, language, null);
  return <div>
    <div className="cf-beat flex h-[18px] gap-0.5 overflow-hidden rounded-md" style={{ '--cf-beat-duration': `${card.totalSeconds / 5}s` } as React.CSSProperties}
      role="img" aria-label={card.beats.map(beat => `${formatSeconds(language, beat.end - beat.start)}${beat.video ? ` ${t(language, 'preview.video')}` : ''}`).join(', ')}>
      {card.beats.map((beat, index) => <span key={index} title={beat.label[language]} style={{ flexGrow: beat.end - beat.start, flexBasis: 0 }} className={beat.video ? 'bg-cyan-500/25' : 'bg-[#1a2230]'} />)}
    </div>
    <div className="mt-0.5 flex justify-between text-[10px] text-gray-500"><span>0</span><span>{card.beats.length} · {formatSeconds(language, card.totalSeconds)}</span></div>
  </div>;
}

export function StyleEditor({ language, style, onChange, saved, onReset }: {
  language: FactoryLanguage; style: CustomStyle; onChange: (style: CustomStyle) => void; saved: SavedStylesController; onReset?: () => void;
}) {
  const id = useId();
  const [form, setForm] = useState<EditorForm>(() => toForm(style));
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<{ status: 'idle' | 'saving' | 'saved' | 'error'; message?: string }>({ status: 'idle' });
  const emitted = useRef<CustomStyle>(style);
  const nameRef = useRef<HTMLInputElement>(null);
  // Another style picked from outside (menu, suggestion, reel): the form follows it.
  useEffect(() => {
    if (!sameStyle(style, emitted.current)) { emitted.current = style; setForm(toForm(style)); setError(null); }
  }, [style]);

  const update = (change: (form: EditorForm) => EditorForm) => {
    const next = change(form);
    setForm(next);
    setSaveState({ status: 'idle' });
    const candidate = {
      ...style, name: next.name, bpm: number(next.bpm), sceneSec: { min: number(next.min), max: number(next.max) }, videoScenes: number(next.video),
      totalSeconds: next.totalSeconds, rows: next.rows,
      // The measured/suggested strip belongs to its length; a new length gets a derived strip.
      beats: next.totalSeconds === style.totalSeconds ? style.beats : [],
      source: style.source === 'preset' ? 'custom' as const : style.source, fit: null,
    };
    const checked = sanitizeStyle(candidate);
    if (checked.ok === false) { setError(checked.error); return; }
    setError(null);
    emitted.current = checked.style;
    onChange(checked.style);
  };

  const savedRow = isSavedStyleId(style.id) ? saved.styles.find(row => row.id === style.id) ?? null : null;
  const unchanged = !!savedRow && sameStyle({ ...style, fit: null, source: savedRow.source }, savedRow);
  const noName = !form.name.trim();
  const persist = async (asNew: boolean) => {
    setSaveState({ status: 'saving' });
    try {
      const result = await saved.save({ ...style, id: asNew ? 'draft' : style.id });
      emitted.current = { ...result, fit: null };
      onChange({ ...style, id: result.id, source: result.source, fit: null });
      setSaveState({ status: 'saved' });
    } catch (reason) {
      setSaveState({ status: 'error', message: factoryErrorCode(reason) === 'CF_CONFLICT' ? t(language, 'style.nameTaken') : t(language, 'style.saveError', { error: reason instanceof Error ? reason.message : '' }) });
    }
  };
  const base = style.baseFormatId ? findFormat(style.baseFormatId) : null;
  const saveReason = noName ? t(language, 'style.reasonNoName') : savedRow && unchanged ? t(language, 'style.reasonUnchanged') : error ? t(language, 'style.invalid', { error }) : null;

  return <div className={`${CARD_CLASS} flex flex-col gap-3 p-3`}>
    <div className="flex flex-wrap items-end gap-3">
      <label className="min-w-[180px] flex-1">
        <span className={`${LABEL_CLASS} block`}>{t(language, 'style.name')}</span>
        <input ref={nameRef} className={FIELD_CLASS} value={form.name} maxLength={80} onChange={event => update(f => ({ ...f, name: event.target.value }))} aria-invalid={noName || undefined} />
      </label>
      <div>
        <div className={LABEL_CLASS}>{t(language, 'style.duration')}</div>
        <Segmented size="sm" label={t(language, 'style.duration')} value={form.totalSeconds} onChange={totalSeconds => update(f => ({ ...f, totalSeconds }))}
          options={STYLE_DURATIONS.map(value => ({ value, label: formatSeconds(language, value) }))} />
      </div>
    </div>
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      {([['bpm', 'style.bpm', '1', 60, 200], ['min', 'style.sceneMin', '0.1', 0.5, 8], ['max', 'style.sceneMax', '0.1', 0.5, 8], ['video', 'style.videoScenes', '1', 0, 8]] as const).map(([key, label, step, min, max]) =>
        <label key={key} className="block">
          <span className={`${LABEL_CLASS} block`}>{t(language, label)}</span>
          <input type="number" inputMode="decimal" step={step} min={min} max={max} className={`${FIELD_CLASS} py-2 tabular-nums`} value={form[key]} onChange={event => update(f => ({ ...f, [key]: event.target.value }))} />
        </label>)}
    </div>
    <BeatStrip language={language} style={style} />
    <div className="border-t border-white/[0.07]" />
    <div className="flex flex-col gap-2" title={t(language, 'setup.lockHint')}>
      {STYLE_FIELDS.map(field => {
        const row = form.rows[field];
        return <div key={field} className="grid grid-cols-[96px_minmax(0,1fr)_auto] items-start gap-2.5">
          <label htmlFor={`${id}-${field}`} className="pt-2 text-[11px] font-semibold text-gray-500">{t(language, RECIPE_KEYS[field])}</label>
          <textarea id={`${id}-${field}`} rows={1} maxLength={400} value={row.text} onChange={event => update(f => ({ ...f, rows: { ...f.rows, [field]: { ...row, text: event.target.value } } }))}
            className="cf-scroll min-h-[34px] w-full resize-y rounded-lg border border-white/[0.07] bg-black/20 px-2.5 py-1.5 text-[12px] leading-snug text-gray-100 outline-none focus:border-violet-400/40" />
          <button type="button" aria-pressed={row.locked} aria-label={t(language, 'style.lockToggle', { field: t(language, RECIPE_KEYS[field]) })}
            onClick={() => update(f => ({ ...f, rows: { ...f.rows, [field]: { ...row, locked: !row.locked } } }))}
            className={`mt-1 flex items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 ${row.locked ? 'border-violet-400/30 bg-violet-500/10 text-violet-300' : 'border-white/10 text-gray-500 hover:text-gray-300'}`}>
            {row.locked ? <Lock size={10} aria-hidden="true" /> : <Unlock size={10} aria-hidden="true" />}{t(language, row.locked ? 'setup.locked' : 'setup.open')}
          </button>
        </div>;
      })}
    </div>
    <p className="text-[10.5px] text-gray-500">{base ? t(language, 'style.base.preset', { name: base.title }) : t(language, 'style.base.generic')} · {t(language, 'setup.lockHint')}</p>
    {error && <p role="alert" className="text-[11px] text-amber-300">{t(language, 'style.invalid', { error })}</p>}
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {saveState.status === 'saved' && <span className="mr-auto flex items-center gap-1 text-[11px] text-emerald-300"><Check size={12} />{t(language, 'style.savedOk')}</span>}
      {saveState.status === 'error' && <span role="alert" className="mr-auto text-[11px] text-amber-300">{saveState.message}</span>}
      {onReset && <button type="button" onClick={onReset} className={SECONDARY}><RotateCcw size={12} />{t(language, 'style.reset')}</button>}
      {savedRow && <button type="button" disabled={noName || saveState.status === 'saving' || !!error} onClick={() => void persist(true)} className={SECONDARY}>{t(language, 'style.saveNew')}</button>}
      <button type="button" disabled={!!saveReason || saveState.status === 'saving'} aria-describedby={saveReason ? `${id}-reason` : undefined} onClick={() => void persist(!savedRow)} className={PRIMARY}>
        {saveState.status === 'saving' ? <Loader2 size={12} className="cf-spin" /> : <Save size={12} />}
        {saveState.status === 'saving' ? t(language, 'style.saving') : t(language, savedRow ? 'style.saveUpdate' : 'style.saveAs')}
      </button>
    </div>
    <div className="flex justify-end"><DisabledReason id={`${id}-reason`} reason={saveReason} onFix={noName ? () => nameRef.current?.focus() : undefined} /></div>
  </div>;
}

// ───────────────────────────────────────────────────────────── suggest

export function SuggestPanel({ language, topic, status, current, onPick, onFocusTopic, projectId, budgetCapUsd, onFixBudget }: {
  language: FactoryLanguage; topic: string; status: StyleStatus | null; current: CustomStyle | null; onPick: (style: CustomStyle) => void; onFocusTopic: () => void;
  projectId: string | null; budgetCapUsd: number | null; onFixBudget?: () => void;
}) {
  const [state, setState] = useState<{ status: 'idle' | 'quoting' | 'confirm' | 'running' | 'done' | 'error'; styles?: CustomStyle[]; error?: string; quote?: StyleCallQuote }>({ status: 'idle' });
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const run = async (confirmUsd?: number) => {
    abort.current?.abort();
    const controller = new AbortController(); abort.current = controller;
    setState({ status: 'running' });
    try {
      const { styles } = await suggestFactoryStyles({ topic, lang: language, projectId, budgetCapUsd, ...(confirmUsd !== undefined ? { confirmUsd } : {}) }, controller.signal);
      if (!controller.signal.aborted) setState({ status: 'done', styles });
    } catch (reason) {
      if (!controller.signal.aborted) setState({ status: 'error', error: requestErrorText(reason, language, t(language, 'suggest.error')) });
    }
  };
  // A paid call is quoted first (estimate from this topic, checked against the episode cap), then approved.
  const start = async () => {
    if (!status?.providerPaid) { void run(); return; }
    setState({ status: 'quoting' });
    try { const quote = await quoteStyleSuggest({ topic, lang: language, projectId, budgetCapUsd }); setState({ status: 'confirm', quote }); }
    catch (reason) { setState({ status: 'error', error: requestErrorText(reason, language, t(language, 'suggest.error')) }); }
  };
  const noTopic = !topic.trim();
  return <div className="flex flex-col gap-2.5">
    <div className="flex flex-wrap items-center gap-2">
      {state.status === 'running'
        ? <button type="button" onClick={() => { abort.current?.abort(); setState({ status: 'idle' }); }} className={`${BUTTON} border border-violet-400/30 bg-violet-500/[0.12] text-violet-200`}><Loader2 size={12} className="cf-spin" />{t(language, 'suggest.running')}<span className="text-gray-400">· {t(language, 'suggest.stop')}</span></button>
        : <button type="button" onClick={() => void start()} disabled={noTopic || state.status === 'quoting'} aria-describedby={noTopic ? 'cf-suggest-reason' : undefined} className={`cf-shimmer ${BUTTON} border border-violet-400/30 bg-violet-500/[0.12] text-violet-200 hover:bg-violet-500/20`}><Sparkles size={12} />{t(language, 'suggest.run')}</button>}
      <CostBadge language={language} status={status} />
    </div>
    <DisabledReason id="cf-suggest-reason" reason={noTopic ? t(language, 'suggest.needsTopic') : null} onFix={onFocusTopic} />
    {state.status === 'confirm' && state.quote && <PaidConfirm language={language} quote={state.quote} onApprove={() => void run(state.quote!.estimateUsd)} onCancel={() => setState({ status: 'idle' })} onFixBudget={onFixBudget} />}
    {state.status === 'error' && <p role="alert" className="text-[11px] text-amber-300">{state.error}</p>}
    {state.styles && <div className="grid gap-2 sm:grid-cols-3">
      {state.styles.map((style, index) => {
        const card = styleAsFormatCard(style, language, style.baseFormatId ? findFormat(style.baseFormatId) ?? null : null);
        const picked = !!current && current.name === style.name && sameStyle({ ...current, id: style.id, fit: style.fit, source: style.source }, style);
        return <div key={`${style.id}-${index}`} className={`${CARD_CLASS} cf-drop flex flex-col gap-1.5 p-2.5 ${picked ? 'ring-1 ring-violet-400/50' : ''}`}>
          <span aria-hidden="true" className="h-12 rounded-lg" style={{ background: card.cover }} />
          <div className="text-[12.5px] font-semibold text-white">{style.name}</div>
          <div className="flex flex-wrap gap-1">
            {style.fit !== null && <Badge tone="ok">{t(language, 'suggest.fit', { fit: style.fit })}</Badge>}
            <Badge tone="info">{t(language, sourceKey(style.source))}</Badge>
          </div>
          <p className="line-clamp-2 text-[10.5px] leading-snug text-gray-400">{style.description}</p>
          <p className="text-[10.5px] text-gray-500">{formatSeconds(language, style.totalSeconds)} · {style.bpm} BPM · {style.rows.hook.text}</p>
          <button type="button" onClick={() => onPick(style)} disabled={picked} className={`${picked ? SECONDARY : PRIMARY} mt-auto justify-center`}>
            {picked ? <><Check size={12} />{t(language, 'suggest.picked')}</> : t(language, 'suggest.pick')}
          </button>
        </div>;
      })}
    </div>}
  </div>;
}

// ───────────────────────────────────────────────────────────── reel

const REEL_LINK = /^https:\/\/((www\.)?instagram\.com\/(reel|reels|p)\/|(www\.|m\.|vm\.)?tiktok\.com\/|(www\.|m\.)?youtube\.com\/shorts\/)/;
const compact = (language: FactoryLanguage, value: number | null) => value === null ? '—' : new Intl.NumberFormat(language === 'tr' ? 'tr-TR' : 'en-US', { notation: 'compact' }).format(value);

export function ReelPanel({ language, status, refreshStatus, paymentMode, budgetCapUsd, projectId, onPick, onFixBudget }: {
  language: FactoryLanguage; status: StyleStatus | null; refreshStatus: () => void; paymentMode: PaymentMode; budgetCapUsd: number | null; projectId: string | null;
  onPick: (style: CustomStyle) => void; onFixBudget: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [tooMany, setTooMany] = useState(false);
  const [fileState, setFileState] = useState<{ status: 'idle' | 'quoting' | 'confirm' | 'running' | 'done' | 'error'; message?: string; quote?: StyleCallQuote }>({ status: 'idle' });
  const [url, setUrl] = useState('');
  const [quote, setQuote] = useState<ReelQuote | null>(null);
  const [urlState, setUrlState] = useState<{ status: 'idle' | 'quoting' | 'fetching' | 'done' | 'error'; message?: string; metadata?: ReelMetadata }>({ status: 'idle' });
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const max = status?.maxReelFiles ?? 3;

  const extract = async (confirmUsd?: number) => {
    abort.current?.abort();
    const controller = new AbortController(); abort.current = controller;
    setFileState({ status: 'running' });
    try {
      const result = await extractStyleFromFiles({ files, lang: language, projectId, budgetCapUsd, ...(confirmUsd !== undefined ? { confirmUsd } : {}) }, controller.signal);
      if (controller.signal.aborted) return;
      onPick(result.style);
      setFileState({ status: 'done', message: t(language, 'reel.evidence', { scenes: result.evidence.sceneCount, avg: formatSeconds(language, result.evidence.sceneSec.average) }) });
    } catch (reason) {
      if (!controller.signal.aborted) setFileState({ status: 'error', message: requestErrorText(reason, language, t(language, 'reel.error')) });
    }
  };
  const startExtract = async () => {
    if (!status?.providerPaid) { void extract(); return; }
    setFileState({ status: 'quoting' });
    try { const quote = await quoteStyleFromFiles({ lang: language, projectId, budgetCapUsd }); setFileState({ status: 'confirm', quote }); }
    catch (reason) { setFileState({ status: 'error', message: requestErrorText(reason, language, t(language, 'reel.error')) }); }
  };
  const getQuote = async () => {
    setQuote(null); setUrlState({ status: 'quoting' });
    try { setQuote(await quoteReelUrl({ url: url.trim(), lang: language, projectId, budgetCapUsd })); setUrlState({ status: 'idle' }); }
    catch (reason) { setUrlState({ status: 'error', message: requestErrorText(reason, language, t(language, 'reel.urlError')) }); }
  };
  const approve = async () => {
    if (!quote) return;
    abort.current?.abort();
    const controller = new AbortController(); abort.current = controller;
    setUrlState({ status: 'fetching' });
    try {
      const result = await fetchReelUrl({ url: quote.url, lang: language, projectId, budgetCapUsd, approvedCostUsd: quote.maxCostUsd }, controller.signal);
      if (controller.signal.aborted) return;
      onPick(result.style);
      setQuote(null);
      setUrlState({ status: 'done', metadata: result.metadata });
    } catch (reason) {
      if (!controller.signal.aborted) setUrlState({ status: 'error', message: requestErrorText(reason, language, t(language, 'reel.urlError')) });
    }
  };

  const ffmpegMissing = status ? !status.ffmpeg.present : false;
  const fileReason = ffmpegMissing ? t(language, 'reel.ffmpegMissing') : !files.length ? t(language, 'reel.needsFile') : null;
  const linkOk = REEL_LINK.test(url.trim());
  const apifyMissing = status ? !status.apify.configured : false;
  const urlReason = !linkOk ? t(language, 'reel.needsUrl') : apifyMissing ? t(language, 'reel.apifyMissing') : null;
  // The server counts what the episode already spent or approved; locally only this call is known.
  const overBudget = !!quote && (quote.overBudget ?? (budgetCapUsd !== null && quote.maxCostUsd > budgetCapUsd));

  return <div className="flex flex-col gap-3">
    <div className="flex flex-wrap gap-1.5"><Badge tone="warn">{t(language, 'reel.badgeRecipe')}</Badge><CostBadge language={language} status={status} /></div>
    <section className={`${CARD_CLASS} p-3`} aria-labelledby="cf-reel-file">
      <h4 id="cf-reel-file" className="flex items-center gap-1.5 text-[12.5px] font-semibold text-white"><FileVideo size={13} className="text-violet-300" />{t(language, 'reel.fileTitle')}</h4>
      <p className="mt-1 text-[11px] leading-snug text-gray-500">{t(language, 'reel.fileHint', { max })}</p>
      <input ref={fileInput} type="file" accept="video/mp4,video/quicktime,video/*" multiple className="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={event => { const list = Array.from(event.target.files ?? []); setTooMany(list.length > max); setFiles(list.slice(0, max)); setFileState({ status: 'idle' }); event.target.value = ''; }} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => fileInput.current?.click()} className={SECONDARY}><FileVideo size={12} />{t(language, 'reel.pick')}</button>
        {files.length > 0 && <span className="truncate text-[11px] text-gray-400" title={files.map(file => file.name).join(', ')}>{t(language, 'reel.picked', { count: files.length })}: {files.map(file => file.name).join(', ')}</span>}
        <span className="ml-auto" />
        {fileState.status === 'running'
          ? <button type="button" onClick={() => { abort.current?.abort(); setFileState({ status: 'idle' }); }} className={`${BUTTON} border border-violet-400/30 bg-violet-500/[0.12] text-violet-200`}><Loader2 size={12} className="cf-spin" />{t(language, 'reel.extracting')}<span className="text-gray-400">· {t(language, 'suggest.stop')}</span></button>
          : <button type="button" disabled={!!fileReason || fileState.status === 'quoting'} aria-describedby={fileReason ? 'cf-reel-file-reason' : undefined} onClick={() => void startExtract()} className={PRIMARY}><Sparkles size={12} />{t(language, 'reel.extract')}</button>}
      </div>
      {tooMany && <p className="mt-1 text-[11px] text-gray-400">{t(language, 'reel.tooMany', { max })}</p>}
      <div className="flex justify-end"><DisabledReason id="cf-reel-file-reason" reason={fileReason} onFix={ffmpegMissing ? refreshStatus : () => fileInput.current?.click()} /></div>
      {fileState.status === 'confirm' && fileState.quote && <PaidConfirm language={language} quote={fileState.quote} onApprove={() => void extract(fileState.quote!.estimateUsd)} onCancel={() => setFileState({ status: 'idle' })} onFixBudget={onFixBudget} />}
      {fileState.status === 'error' && <p role="alert" className="mt-1.5 text-[11px] text-amber-300">{fileState.message}</p>}
      {fileState.status === 'done' && <p className="mt-1.5 flex items-center gap-1 text-[11px] text-emerald-300"><Check size={12} />{fileState.message}</p>}
    </section>

    <div className="text-center text-[10.5px] uppercase tracking-[0.08em] text-gray-600">{t(language, 'reel.or')}</div>

    <section className={`${CARD_CLASS} p-3`} aria-labelledby="cf-reel-url">
      <h4 id="cf-reel-url" className="flex items-center gap-1.5 text-[12.5px] font-semibold text-white"><Link2 size={13} className="text-violet-300" />{t(language, 'reel.urlTitle')} <Badge tone="warn">Apify</Badge></h4>
      <p className="mt-1 text-[11px] leading-snug text-gray-500">{t(language, 'reel.urlHint')}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input ref={urlInput} type="url" inputMode="url" value={url} placeholder={t(language, 'reel.urlPlaceholder')} aria-label={t(language, 'reel.urlTitle')}
          onChange={event => { setUrl(event.target.value); setQuote(null); setUrlState({ status: 'idle' }); }} className={`${FIELD_CLASS} min-w-[220px] flex-1 py-2`} />
        <button type="button" disabled={!!urlReason || urlState.status === 'quoting' || urlState.status === 'fetching'} aria-describedby={urlReason ? 'cf-reel-url-reason' : undefined} onClick={() => void getQuote()} className={SECONDARY}>
          {urlState.status === 'quoting' ? <><Loader2 size={12} className="cf-spin" />{t(language, 'reel.quoting')}</> : t(language, 'reel.quote')}
        </button>
      </div>
      <div className="flex justify-end"><DisabledReason id="cf-reel-url-reason" reason={urlReason} onFix={!linkOk ? () => urlInput.current?.focus() : () => postNativeAction('keys')} /></div>
      {quote && <div role="alertdialog" aria-label={t(language, 'reel.quoteTitle')} className="cf-drop mt-2 rounded-xl border border-amber-400/30 bg-amber-500/[0.06] p-3">
        <div className="text-[12px] font-semibold text-amber-200">{t(language, 'reel.quoteTitle')}</div>
        <p className="mt-1 text-[11.5px] text-gray-300">{t(language, 'reel.quoteBody', { actor: quote.actor.replace('~', '/'), cost: formatUsd(language, quote.maxCostUsd) })}</p>
        <p className="mt-0.5 text-[10.5px] text-gray-500">{t(language, `reel.quoteMode.${paymentMode}` as const)}</p>
        <div className="mt-2 flex justify-end gap-1.5">
          <button type="button" onClick={() => setQuote(null)} className={SECONDARY}>{t(language, 'paid.cancel')}</button>
          <button type="button" disabled={overBudget} aria-describedby={overBudget ? 'cf-reel-budget' : undefined} onClick={() => void approve()} className={`${BUTTON} bg-amber-500/90 text-black hover:bg-amber-400`}>{t(language, 'reel.approve', { cost: formatUsd(language, quote.maxCostUsd) })}</button>
        </div>
        <div className="flex justify-end"><DisabledReason id="cf-reel-budget" reason={overBudget ? t(language, 'reel.overBudget', { cap: formatUsd(language, budgetCapUsd ?? 0) }) : null} onFix={onFixBudget} /></div>
      </div>}
      {urlState.status === 'fetching' && <p className="mt-2 flex items-center gap-1.5 text-[11px] text-violet-200"><Loader2 size={12} className="cf-spin" />{t(language, 'reel.fetching')}
        {/* Stops waiting; an Apify run that already started may still be billed (it is counted at the approved amount). */}
        <button type="button" onClick={() => { abort.current?.abort(); setUrlState({ status: 'idle' }); }} className={`${SECONDARY} ml-auto`}>{t(language, 'suggest.stop')}</button></p>}
      {urlState.status === 'error' && <p role="alert" className="mt-1.5 text-[11px] text-amber-300">{urlState.message}</p>}
      {urlState.metadata && <div className="mt-2 rounded-lg border border-white/[0.07] bg-black/20 p-2.5 text-[11px] text-gray-400">
        <div className="text-gray-200">{t(language, 'reel.meta', { author: urlState.metadata.author || '?', views: compact(language, urlState.metadata.stats.views), likes: compact(language, urlState.metadata.stats.likes), comments: compact(language, urlState.metadata.stats.comments) })}
          {urlState.metadata.durationSec !== null && <> · {formatSeconds(language, urlState.metadata.durationSec)}</>}</div>
        {urlState.metadata.music && <div className="mt-0.5">{t(language, 'reel.music', { music: [urlState.metadata.music.title, urlState.metadata.music.artist].filter(Boolean).join(' · ') })}</div>}
        {urlState.metadata.hashtags.length > 0 && <div className="mt-0.5 truncate">{urlState.metadata.hashtags.map(tag => `#${tag}`).join(' ')}</div>}
        {urlState.metadata.caption && <blockquote className="mt-1 line-clamp-3 border-l-2 border-white/10 pl-2 text-gray-500">{urlState.metadata.caption}</blockquote>}
        <p className="mt-1 text-[10px] text-gray-600">{t(language, 'reel.captionNote')}</p>
      </div>}
    </section>
  </div>;
}

/** A preset copy for "Özelleştir" when the draft has no style yet. */
export const presetStyle = (language: FactoryLanguage, formatId: string | null): CustomStyle => styleFromFormat(findFormat(formatId) ?? BOGAZ_DUELLOSU, language);
