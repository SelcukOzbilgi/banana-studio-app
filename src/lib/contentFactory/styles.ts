/** Fork: Content Factory custom styles ("Özelleştir", "Konudan öner",
 * "Reel'den çıkar", "Kendi stillerim"). A style is an editable copy of a
 * format card's recipe: tempo, scene lengths, duration and the six recipe rows
 * with their lock flags. The desktop server turns it into a plan-engine format
 * (desktop/server/contentFactory/styles/format.mjs); the panel edits it.
 * Pure module (erasable TypeScript only): Node imports it without a build step. */
import { BOGAZ_DUELLOSU, findFormat, type FactoryLanguage, type FormatBeat, type FormatCard, type RecipeField } from './formats.ts';

export const STYLE_SCHEMA_VERSION = 1;
export const STYLE_FIELDS: readonly RecipeField[] = ['tempo', 'hook', 'camera', 'captions', 'audio', 'look'];
export const STYLE_SOURCES = ['preset', 'custom', 'suggest', 'reel-file', 'reel-url'] as const;
export const STYLE_DURATIONS = [15, 30, 45, 60] as const;
export const STYLE_LIMITS = {
  name: 80, text: 400, description: 300, beats: 40, beatLabel: 80, sourceUrl: 300,
  bpm: { min: 60, max: 200 }, sceneSec: { min: 0.5, max: 8 }, videoScenes: { min: 0, max: 8 }, saved: 200,
} as const;

export type StyleSource = typeof STYLE_SOURCES[number];
export type StyleDuration = typeof STYLE_DURATIONS[number];

export interface StyleRow { text: string; locked: boolean }
export interface StyleBeat { start: number; end: number; video: boolean; label: string }

export interface CustomStyle {
  /** `draft` until saved under "Kendi stillerim"; saved styles get `style_<uuid>`. */
  id: string;
  name: string;
  /** The preset whose world (setting, roles, landmarks) the style keeps; null = generic short. */
  baseFormatId: string | null;
  source: StyleSource;
  /** Only for styles read from a reel URL: where the numbers came from. */
  sourceUrl: string | null;
  description: string;
  totalSeconds: StyleDuration;
  bpm: number;
  sceneSec: { min: number; max: number };
  /** How many scenes the planner aims to make video clips. */
  videoScenes: number;
  rows: Record<RecipeField, StyleRow>;
  /** Tempo strip; empty = the server derives it from the base format or the scene lengths. */
  beats: StyleBeat[];
  /** 0–100, only on "suggest from topic" answers. */
  fit: number | null;
}

export interface SavedStyle extends CustomStyle {
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
}

export type StyleResult = { ok: true; style: CustomStyle } | { ok: false; error: string };

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const plain = (value: string): string => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
const round1 = (value: number): number => Math.round(value * 10) / 10;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Nearest supported length, so a 23 s reel becomes a 30 s style. */
export function snapDuration(seconds: number): StyleDuration {
  if (!Number.isFinite(seconds) || seconds <= 0) return 30;
  return STYLE_DURATIONS.reduce((best, value) => Math.abs(value - seconds) < Math.abs(best - seconds) ? value : best, STYLE_DURATIONS[0] as StyleDuration);
}

/** A style copy of a preset card in the given language (the recipe rows keep the preset's locks). */
export function styleFromFormat(format: FormatCard, language: FactoryLanguage): CustomStyle {
  const rows = {} as Record<RecipeField, StyleRow>;
  for (const field of STYLE_FIELDS) {
    const row = format.recipe.find(item => item.field === field);
    rows[field] = { text: row?.text[language] ?? '', locked: row?.locked ?? false };
  }
  const lengths = format.beats.map(beat => beat.end - beat.start);
  return {
    id: 'draft', name: format.title, baseFormatId: format.id, source: 'preset', sourceUrl: null,
    description: format.subtitle[language],
    totalSeconds: snapDuration(format.totalSeconds), bpm: format.bpm,
    // The preset's hard range (the plan rules), not its average.
    sceneSec: format.id === BOGAZ_DUELLOSU.id ? { min: 0.8, max: 4 } : { min: round1(Math.min(...lengths)), max: round1(Math.max(...lengths)) },
    videoScenes: format.beats.filter(beat => beat.video).length,
    rows, beats: format.beats.map(beat => ({ start: beat.start, end: beat.end, video: beat.video, label: beat.label[language] })), fit: null,
  };
}

/** Validates a style from the WebView or a model answer. Unknown keys are refused. */
export function sanitizeStyle(value: unknown): StyleResult {
  if (!isRecord(value)) return { ok: false, error: 'The style must be an object.' };
  const allowed = new Set(['id', 'name', 'baseFormatId', 'source', 'sourceUrl', 'description', 'totalSeconds', 'bpm', 'sceneSec', 'videoScenes', 'rows', 'beats', 'fit', 'schemaVersion', 'createdAt', 'updatedAt']);
  const unknown = Object.keys(value).find(key => !allowed.has(key));
  if (unknown) return { ok: false, error: `Unknown style field: ${unknown.slice(0, 40)}` };
  const id = value.id === undefined ? 'draft' : value.id;
  if (typeof id !== 'string' || !/^(draft|style_[a-zA-Z0-9_-]{1,80})$/.test(id)) return { ok: false, error: 'Invalid style id.' };
  if (typeof value.name !== 'string') return { ok: false, error: 'A style needs a name.' };
  const name = plain(value.name).slice(0, STYLE_LIMITS.name);
  if (!name) return { ok: false, error: 'A style needs a name.' };
  const baseFormatId = value.baseFormatId ?? null;
  if (baseFormatId !== null && baseFormatId !== BOGAZ_DUELLOSU.id) return { ok: false, error: 'Unknown base format.' };
  const source = value.source ?? 'custom';
  if (!STYLE_SOURCES.includes(source as StyleSource)) return { ok: false, error: 'Unknown style source.' };
  let sourceUrl: string | null = null;
  if (value.sourceUrl != null) {
    if (typeof value.sourceUrl !== 'string' || !/^https:\/\/[^\s]+$/.test(value.sourceUrl) || value.sourceUrl.length > STYLE_LIMITS.sourceUrl) return { ok: false, error: 'Invalid source URL.' };
    sourceUrl = value.sourceUrl;
  }
  const description = typeof value.description === 'string' ? plain(value.description).slice(0, STYLE_LIMITS.description) : '';
  if (!STYLE_DURATIONS.includes(value.totalSeconds as StyleDuration)) return { ok: false, error: 'Unsupported style duration.' };
  const totalSeconds = value.totalSeconds as StyleDuration;
  if (!finite(value.bpm) || value.bpm < STYLE_LIMITS.bpm.min || value.bpm > STYLE_LIMITS.bpm.max) return { ok: false, error: `BPM must be ${STYLE_LIMITS.bpm.min}–${STYLE_LIMITS.bpm.max}.` };
  const scene = value.sceneSec;
  if (!isRecord(scene) || !finite(scene.min) || !finite(scene.max)) return { ok: false, error: 'Invalid scene length range.' };
  const sceneSec = { min: round1(scene.min), max: round1(scene.max) };
  if (sceneSec.min < STYLE_LIMITS.sceneSec.min || sceneSec.max > STYLE_LIMITS.sceneSec.max || sceneSec.min >= sceneSec.max) return { ok: false, error: `Scene lengths must be ${STYLE_LIMITS.sceneSec.min}–${STYLE_LIMITS.sceneSec.max} s, shortest below longest.` };
  if (sceneSec.max > totalSeconds) return { ok: false, error: 'A scene cannot be longer than the video.' };
  if (!Number.isInteger(value.videoScenes) || (value.videoScenes as number) < STYLE_LIMITS.videoScenes.min || (value.videoScenes as number) > STYLE_LIMITS.videoScenes.max) return { ok: false, error: `Video scenes must be ${STYLE_LIMITS.videoScenes.min}–${STYLE_LIMITS.videoScenes.max}.` };
  if (!isRecord(value.rows)) return { ok: false, error: 'Invalid recipe rows.' };
  const rows = {} as Record<RecipeField, StyleRow>;
  for (const field of STYLE_FIELDS) {
    const row = value.rows[field];
    if (!isRecord(row) || typeof row.text !== 'string' || typeof row.locked !== 'boolean') return { ok: false, error: `Invalid recipe row: ${field}.` };
    if (row.text.length > STYLE_LIMITS.text * 2) return { ok: false, error: `Recipe row too long: ${field}.` };
    rows[field] = { text: plain(row.text).slice(0, STYLE_LIMITS.text), locked: row.locked };
  }
  if (Object.keys(value.rows).some(key => !STYLE_FIELDS.includes(key as RecipeField))) return { ok: false, error: 'Unknown recipe row.' };
  const rawBeats = value.beats ?? [];
  if (!Array.isArray(rawBeats) || rawBeats.length > STYLE_LIMITS.beats) return { ok: false, error: 'Invalid tempo strip.' };
  const beats: StyleBeat[] = [];
  for (const beat of rawBeats) {
    if (!isRecord(beat) || !finite(beat.start) || !finite(beat.end) || typeof beat.video !== 'boolean' || typeof beat.label !== 'string') return { ok: false, error: 'Invalid tempo strip.' };
    beats.push({ start: round1(beat.start), end: round1(beat.end), video: beat.video, label: plain(beat.label).slice(0, STYLE_LIMITS.beatLabel) });
  }
  for (let i = 0; i < beats.length; i++) {
    const beat = beats[i];
    if (beat.start < 0 || beat.end <= beat.start || (i > 0 && Math.abs(beat.start - beats[i - 1].end) > 0.05)) return { ok: false, error: 'Tempo strip beats must be consecutive.' };
  }
  // A strip for another length is dropped (the server derives one); it would contradict the duration.
  const stripFits = beats.length > 0 && beats[0].start === 0 && Math.abs(beats[beats.length - 1].end - totalSeconds) <= 0.5;
  let fit: number | null = null;
  if (value.fit != null) {
    if (!finite(value.fit)) return { ok: false, error: 'Invalid fit score.' };
    fit = Math.max(0, Math.min(100, Math.round(value.fit)));
  }
  return {
    ok: true,
    style: { id, name, baseFormatId: baseFormatId as string | null, source: source as StyleSource, sourceUrl, description, totalSeconds, bpm: Math.round(value.bpm), sceneSec, videoScenes: value.videoScenes as number, rows, beats: stripFits ? beats : [], fit },
  };
}

/** Equality for the dirty check (field by field, beats included). */
export function sameStyle(a: CustomStyle | null | undefined, b: CustomStyle | null | undefined): boolean {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return JSON.stringify(styleKey(a)) === JSON.stringify(styleKey(b));
}
const styleKey = (style: CustomStyle) => [style.id, style.name, style.baseFormatId, style.source, style.sourceUrl, style.description, style.totalSeconds, style.bpm,
  style.sceneSec.min, style.sceneSec.max, style.videoScenes, STYLE_FIELDS.map(field => [style.rows[field].text, style.rows[field].locked]),
  style.beats.map(beat => [beat.start, beat.end, beat.video, beat.label]), style.fit];

/** Scene count range the plan rules use for a style (shared with the server). */
export function styleSceneCount(style: Pick<CustomStyle, 'totalSeconds' | 'sceneSec' | 'beats'>): { min: number; max: number } {
  const byLength = { min: Math.max(1, Math.ceil(style.totalSeconds / style.sceneSec.max)), max: Math.max(1, Math.floor(style.totalSeconds / style.sceneSec.min)) };
  if (!style.beats.length) return { min: byLength.min, max: Math.max(byLength.min, Math.min(byLength.max, 40)) };
  const min = Math.max(byLength.min, Math.round(style.beats.length * 0.8));
  const max = Math.min(byLength.max, Math.max(min, Math.round(style.beats.length * 1.25)), 40);
  return { min: Math.min(min, max), max: Math.max(min, max) };
}

/** The tempo strip shown and sent to the planner: the stored beats, or even beats at the average scene length. */
export function styleBeats(style: Pick<CustomStyle, 'totalSeconds' | 'sceneSec' | 'beats' | 'videoScenes'>, label: (index: number) => string = index => `#${index + 1}`): StyleBeat[] {
  if (style.beats.length) return style.beats;
  const average = (style.sceneSec.min + style.sceneSec.max) / 2;
  const count = Math.max(1, Math.round(style.totalSeconds / average));
  const length = style.totalSeconds / count;
  // Video beats spread evenly, the first one on the hook.
  const video = new Set<number>();
  for (let i = 0; i < Math.min(style.videoScenes, count); i++) video.add(Math.floor((i * count) / Math.max(1, style.videoScenes)));
  return Array.from({ length: count }, (_, index) => ({
    start: round1(index * length), end: index === count - 1 ? style.totalSeconds : round1((index + 1) * length), video: video.has(index), label: label(index),
  }));
}

/** A display card for the setup screen (the same StyleCard the preset uses). */
export function styleAsFormatCard(style: CustomStyle, language: FactoryLanguage, base: FormatCard | null): FormatCard {
  const beats: FormatBeat[] = styleBeats(style).map(beat => ({ start: beat.start, end: beat.end, video: beat.video, label: { tr: beat.label, en: beat.label } }));
  const text = (value: string) => ({ tr: value, en: value });
  return {
    id: style.id, title: style.name,
    subtitle: text(style.description || `9:16 · ${style.totalSeconds} ${language === 'tr' ? 'sn' : 's'} · ${beats.length} ${language === 'tr' ? 'sahne' : 'scenes'}`),
    aspectRatio: '9:16', totalSeconds: style.totalSeconds, bpm: style.bpm, beats,
    drops: base && base.totalSeconds === style.totalSeconds && !style.beats.length ? base.drops : [],
    recipe: STYLE_FIELDS.map(field => ({ field, locked: style.rows[field].locked, text: text(style.rows[field].text) })),
    recommendedVideoRange: [Math.max(0, style.videoScenes - 1), style.videoScenes + 1],
    otherTopics: base?.otherTopics ?? [], exampleTopic: base?.exampleTopic ?? text(''),
    cover: base?.cover ?? 'linear-gradient(180deg,#1e293b,#7c3aed)',
  };
}

/** The card the panel shows for a draft: its own style in the custom/suggest/reel modes, else the preset. */
export function draftFormatCard(fields: { styleMode: string; formatId: string | null; style?: CustomStyle | null }, language: FactoryLanguage): FormatCard | null {
  if (fields.style && (fields.styleMode === 'custom' || fields.styleMode === 'suggest' || fields.styleMode === 'reel')) {
    return styleAsFormatCard(fields.style, language, fields.style.baseFormatId ? findFormat(fields.style.baseFormatId) ?? null : null);
  }
  return findFormat(fields.formatId) ?? null;
}

export const isSavedStyleId =(id: unknown): id is string => typeof id === 'string' && /^style_[a-zA-Z0-9_-]{1,80}$/.test(id);
