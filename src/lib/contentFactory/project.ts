/** Fork: Content Factory episode drafts. One record = one episode of a series.
 * The desktop store validates every write with these functions and the panel
 * uses the same rules, so both sides agree on what a valid draft is.
 * Pure module (erasable TypeScript only): Node imports it without a build step. */
import { DEFAULT_FORMAT_ID, findFormat, isFormatId } from './formats.ts';
import { BUDGET_QUICK_PICKS, isValidBudgetCap, normalizeStoredBudgetCap } from './budget.ts';
import type { PlanState } from './planReview.ts';
import { sameStyle, sanitizeStyle, type CustomStyle } from './styles.ts';

export const PROJECT_SCHEMA_VERSION = 1;
export const STYLE_MODES = ['preset', 'custom', 'suggest', 'reel', 'free'] as const;
export const PLAN_STRATEGIES = ['single', 'compare', 'merge'] as const;
export const PAYMENT_MODES = ['cart', 'stepwise'] as const;
export const DURATIONS = [15, 30, 45, 60] as const;
/** Language of the generated plan text (titles, captions, narration); production prompts stay English. */
export const OUTPUT_LANGS = ['tr', 'en'] as const;
/** Quick picks only; any valid amount is accepted (see budget.ts). */
export const BUDGET_CAPS = BUDGET_QUICK_PICKS;
export const FACTORY_STEPS = ['setup', 'plan', 'frames', 'video', 'audio', 'montage', 'done'] as const;

export type StyleMode = typeof STYLE_MODES[number];
export type PlanStrategy = typeof PLAN_STRATEGIES[number];
export type PaymentMode = typeof PAYMENT_MODES[number];
export type DurationSec = typeof DURATIONS[number];
export type OutputLang = typeof OUTPUT_LANGS[number];
export type FactoryStepId = typeof FACTORY_STEPS[number];

export const LIMITS = { topic: 2000, title: 120, projects: 1000 } as const;

/** Everything the user edits in the setup step. */
export interface DraftFields {
  seriesTitle: string;
  title: string;
  /** null only in free ("stilsiz") mode. */
  formatId: string | null;
  styleMode: StyleMode;
  topic: string;
  durationSec: DurationSec;
  budgetCapUsd: number | null;
  planner: { strategy: PlanStrategy; critic: boolean };
  paymentMode: PaymentMode;
  /** The edited style for the custom, suggest and reel modes (null = none yet). The preset and free modes ignore it. */
  style: CustomStyle | null;
  /** Plan output language; null = follow the panel language (older drafts have none). */
  outputLang: OutputLang | null;
}

/** The language a plan for this draft is written in. */
export const effectiveOutputLang = (fields: Pick<DraftFields, 'outputLang'>, uiLang: OutputLang): OutputLang => fields.outputLang ?? uiLang;

/** Style modes whose plan uses the draft's own `style` instead of the preset format. */
export const STYLE_DRAFT_MODES: readonly StyleMode[] = ['custom', 'suggest', 'reel'];
export const usesDraftStyle = (fields: Pick<DraftFields, 'styleMode' | 'style'>): boolean => STYLE_DRAFT_MODES.includes(fields.styleMode) && !!fields.style;

export interface FactoryProject extends DraftFields {
  id: string;
  schemaVersion: number;
  seriesId: string;
  episodeNumber: number;
  /** Slice 1 only has drafts in the setup step; later slices advance these on the server. */
  step: FactoryStepId;
  status: 'draft';
  createdAt: number;
  updatedAt: number;
  /** Bumped on every write; an update must name the revision it was based on. */
  revision: number;
  /** Written by the plan endpoints only (desktop/server/contentFactory/planStore.mjs); never by a draft patch. */
  planState?: PlanState | null;
}

export interface ProjectSummary {
  id: string;
  seriesId: string;
  seriesTitle: string;
  episodeNumber: number;
  title: string;
  formatId: string | null;
  topicPreview: string;
  step: FactoryStepId;
  status: 'draft';
  updatedAt: number;
  /** Paid jobs of this episode (launcher states); absent on summaries built from a bare draft. */
  activity?: { running: number; waiting: number; failed: number; blocked?: number; focus?: FactoryStepId | null };
}

export type DraftPatch = Partial<DraftFields>;
export type PatchResult = { ok: true; patch: DraftPatch } | { ok: false; error: string };

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const oneOf = <T>(list: readonly T[], value: unknown): value is T => list.includes(value as T);
/** Removes control characters except tab/newline, so stored text is plain. */
const plainText = (value: string): string => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
const oneLine = (value: string): string => plainText(value).replace(/\s+/g, ' ').trim();

export function defaultDraftFields(): DraftFields {
  const format = findFormat(DEFAULT_FORMAT_ID);
  return {
    // Filled from the format title when the draft is created, unless the user names the series.
    seriesTitle: '',
    title: '',
    formatId: DEFAULT_FORMAT_ID,
    styleMode: 'preset',
    topic: '',
    durationSec: (format?.totalSeconds as DurationSec | undefined) ?? 30,
    budgetCapUsd: 10,
    planner: { strategy: 'single', critic: true },
    paymentMode: 'cart',
    style: null,
    outputLang: null,
  };
}

const PATCH_KEYS = new Set<string>(['seriesTitle', 'title', 'formatId', 'styleMode', 'topic', 'durationSec', 'budgetCapUsd', 'planner', 'paymentMode', 'style', 'outputLang']);

/** Validates a partial update. Unknown keys and wrong types are refused, never dropped silently. */
export function sanitizeDraftPatch(value: unknown): PatchResult {
  if (!isRecord(value)) return { ok: false, error: 'The draft must be an object.' };
  const patch: DraftPatch = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!PATCH_KEYS.has(key)) return { ok: false, error: `Unknown draft field: ${key.slice(0, 40)}` };
    switch (key) {
      case 'seriesTitle': case 'title': {
        if (typeof raw !== 'string') return { ok: false, error: `${key} must be text.` };
        const text = oneLine(raw);
        if (text.length > LIMITS.title) return { ok: false, error: `${key} is too long.` };
        patch[key] = text;
        break;
      }
      case 'topic':
        if (typeof raw !== 'string') return { ok: false, error: 'topic must be text.' };
        if (raw.length > LIMITS.topic) return { ok: false, error: 'topic is too long.' };
        patch.topic = plainText(raw);
        break;
      case 'formatId':
        if (raw !== null && !isFormatId(raw)) return { ok: false, error: 'Unknown format.' };
        patch.formatId = raw as string | null;
        break;
      case 'styleMode':
        if (!oneOf(STYLE_MODES, raw)) return { ok: false, error: 'Unknown style mode.' };
        patch.styleMode = raw;
        break;
      case 'durationSec':
        if (!oneOf(DURATIONS, raw)) return { ok: false, error: 'Unsupported duration.' };
        patch.durationSec = raw;
        break;
      case 'budgetCapUsd':
        if (!isValidBudgetCap(raw)) return { ok: false, error: 'Budget cap must be none or 0.5–1000 USD with at most 2 decimals.' };
        patch.budgetCapUsd = raw;
        break;
      case 'paymentMode':
        if (!oneOf(PAYMENT_MODES, raw)) return { ok: false, error: 'Unknown payment mode.' };
        patch.paymentMode = raw;
        break;
      case 'outputLang':
        if (raw !== null && !oneOf(OUTPUT_LANGS, raw)) return { ok: false, error: 'Unknown output language.' };
        patch.outputLang = raw as OutputLang | null;
        break;
      case 'style': {
        if (raw === null) { patch.style = null; break; }
        const style = sanitizeStyle(raw);
        if (style.ok === false) return { ok: false, error: style.error };
        patch.style = style.style;
        break;
      }
      case 'planner': {
        if (!isRecord(raw) || Object.keys(raw).some(k => k !== 'strategy' && k !== 'critic')) return { ok: false, error: 'Invalid planner settings.' };
        if (!oneOf(PLAN_STRATEGIES, raw.strategy) || typeof raw.critic !== 'boolean') return { ok: false, error: 'Invalid planner settings.' };
        patch.planner = { strategy: raw.strategy, critic: raw.critic };
        break;
      }
    }
  }
  // Free mode has no format card; every other mode needs one.
  if (patch.styleMode === 'free' && patch.formatId !== undefined && patch.formatId !== null) return { ok: false, error: 'Free mode has no format.' };
  return { ok: true, patch };
}

/** A stored project in the current shape: older builds kept the cap as '10' / '20' / 'none'. */
export function migrateProject<T extends { budgetCapUsd?: unknown }>(row: T): T & { budgetCapUsd: number | null } {
  const budgetCapUsd = normalizeStoredBudgetCap(row.budgetCapUsd);
  return row.budgetCapUsd === budgetCapUsd ? row as T & { budgetCapUsd: number | null } : { ...row, budgetCapUsd };
}

/** The draft after a patch, with the style mode and format kept consistent. */
export function applyDraftPatch<T extends DraftFields>(draft: T, patch: DraftPatch): T {
  const next = { ...draft, ...patch, planner: { ...draft.planner, ...patch.planner } };
  if (next.styleMode === 'free') next.formatId = null;
  else if (!next.formatId) next.formatId = DEFAULT_FORMAT_ID;
  return next;
}

export type DraftIssue = 'topic-empty' | 'topic-long' | 'series-long';
/** What blocks saving a new draft (shown in the panel). Empty = can be created. */
export function draftIssues(fields: Pick<DraftFields, 'topic' | 'seriesTitle'>): DraftIssue[] {
  const issues: DraftIssue[] = [];
  if (!fields.topic.trim()) issues.push('topic-empty');
  if (fields.topic.length > LIMITS.topic) issues.push('topic-long');
  if (fields.seriesTitle.length > LIMITS.title) issues.push('series-long');
  return issues;
}

/** Episode title shown everywhere: the user's title, or "Series #n". */
export const episodeLabel = (project: Pick<FactoryProject, 'title' | 'seriesTitle' | 'episodeNumber'>): string =>
  project.title.trim() || `${project.seriesTitle.trim() || 'Content Factory'} #${project.episodeNumber}`;

export function summarizeProject(project: FactoryProject): ProjectSummary {
  const topic = oneLine(project.topic);
  return {
    id: project.id, seriesId: project.seriesId, seriesTitle: project.seriesTitle, episodeNumber: project.episodeNumber,
    title: episodeLabel(project), formatId: project.formatId,
    topicPreview: topic.length > 140 ? `${topic.slice(0, 139)}…` : topic,
    step: project.step, status: project.status, updatedAt: project.updatedAt,
  };
}

/** Field-by-field equality for the fields the panel saves (dirty check). */
export function sameDraft(a: DraftFields, b: DraftFields): boolean {
  return a.seriesTitle === b.seriesTitle && a.title === b.title && a.formatId === b.formatId && a.styleMode === b.styleMode
    && a.topic === b.topic && a.durationSec === b.durationSec && a.budgetCapUsd === b.budgetCapUsd
    && a.planner.strategy === b.planner.strategy && a.planner.critic === b.planner.critic && a.paymentMode === b.paymentMode
    && sameStyle(a.style, b.style) && a.outputLang === b.outputLang;
}

/** Only the fields that changed, so a save never rewrites what another window edited. */
export function diffDraft(saved: DraftFields, current: DraftFields): DraftPatch {
  const patch: DraftPatch = {};
  for (const key of PATCH_KEYS) {
    const k = key as keyof DraftFields;
    const changed = k === 'planner'
      ? saved.planner.strategy !== current.planner.strategy || saved.planner.critic !== current.planner.critic
      : k === 'style' ? !sameStyle(saved.style, current.style)
      : saved[k] !== current[k];
    if (changed) (patch as Record<string, unknown>)[k] = k === 'planner' ? { ...current.planner } : current[k];
  }
  return patch;
}

/** After a save: fields the user did not touch while it ran take the stored
 * (normalised) value; fields edited meanwhile keep the newer local text. */
export function rebaseDraft(sent: DraftFields, saved: DraftFields, current: DraftFields): DraftFields {
  const result = pickDraftFields(current);
  const changed = diffDraft(sent, current);
  for (const key of PATCH_KEYS) {
    const k = key as keyof DraftFields;
    if (!(k in changed)) (result as unknown as Record<string, unknown>)[k] = k === 'planner' ? { ...saved.planner } : saved[k];
  }
  return result;
}

export const pickDraftFields = (project: DraftFields): DraftFields => ({
  seriesTitle: project.seriesTitle, title: project.title, formatId: project.formatId, styleMode: project.styleMode,
  topic: project.topic, durationSec: project.durationSec, budgetCapUsd: project.budgetCapUsd,
  planner: { ...project.planner }, paymentMode: project.paymentMode,
  // Drafts saved before styles existed have no `style` field.
  style: project.style ?? null,
  outputLang: project.outputLang ?? null,
});
