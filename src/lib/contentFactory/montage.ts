/** Fork: Content Factory step 6 "Montaj" and step 7 "Bitti" — the light
 * timeline edits, their limits and the client view types. Shared by the panel
 * and the desktop server (desktop/server/contentFactory/montage), so the same
 * rules check an edit on both sides. Pure module (erasable TypeScript only):
 * Node imports it without a build step.
 * Documented in docs/fork/content-factory/12-montaj-bitti.md. */

/** Motion presets of hyperframes/presets.mjs (a test keeps the lists equal). */
export const MONTAGE_MOTIONS = ['none', 'ken-burns-in', 'ken-burns-out', 'parallax', 'shake', 'zoom-punch', 'impact-flash', 'speed-lines', 'whip-pan'] as const;
/** Presets that only work on stills (the rest also move a video clip). */
export const STILL_ONLY_MOTIONS: readonly MontageMotion[] = ['parallax', 'impact-flash'];
export const MONTAGE_TRANSITIONS = ['cut', 'flash', 'impact-negative', 'whip', 'zoom-punch'] as const;
export const TEXT_POSITIONS = ['top', 'center', 'bottom'] as const;
export const VOLUME_TRACKS = ['narration', 'music', 'sfx'] as const;

export type MontageMotion = typeof MONTAGE_MOTIONS[number];
export type MontageTransition = typeof MONTAGE_TRANSITIONS[number];
export type TextPosition = typeof TEXT_POSITIONS[number];
export type VolumeTrack = typeof VOLUME_TRACKS[number];

export const MONTAGE_EDITS_VERSION = 1;
/** Seconds a scene may last on screen; a trim may start this far into a clip. */
export const DURATION_LIMITS = Object.freeze({ min: 0.3, max: 15, step: 0.1 });
export const TRIM_LIMITS = Object.freeze({ min: 0, max: 10, step: 0.1 });
/** Track gain: 0 (muted) to 2 (+6 dB); 1 is the source level. */
export const VOLUME_LIMITS = Object.freeze({ min: 0, max: 2, step: 0.05 });
export const DEFAULT_VOLUMES: Readonly<Record<VolumeTrack, number>> = Object.freeze({ narration: 1, music: 0.8, sfx: 0.9 });
export const MAX_TEXT_CHARS = 160;
const MAX_SCENES = 64;

export interface TextEdit { text: string; position: TextPosition }
/** Per-scene overrides of the plan. An absent field keeps the plan's value; a `null` text removes it. */
export interface SceneEdit {
  durationSec?: number;
  trimStartSec?: number;
  motion?: MontageMotion;
  transition?: MontageTransition;
  caption?: TextEdit | null;
  subtitle?: TextEdit | null;
}
export interface MontageEdits {
  version: typeof MONTAGE_EDITS_VERSION;
  /** Plan scene ids in montage order; ids not listed keep their plan order after the listed ones. */
  order: string[];
  scenes: Record<string, SceneEdit>;
  volumes: Record<VolumeTrack, number>;
  captions: boolean;
  subtitles: boolean;
}

export function emptyMontageEdits(): MontageEdits {
  return { version: MONTAGE_EDITS_VERSION, order: [], scenes: {}, volumes: { ...DEFAULT_VOLUMES }, captions: true, subtitles: true };
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const oneOf = <T>(list: readonly T[], value: unknown): value is T => list.includes(value as T);
const round = (value: number, step: number): number => Math.round(value / step) * step;
const tidy = (value: number): number => Math.round(value * 1000) / 1000;
const clampTo = (value: number, min: number, max: number, step: number): number => tidy(Math.min(max, Math.max(min, round(value, step))));
const SCENE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const cleanText = (value: string): string => value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

export type EditsResult = { ok: true; edits: MontageEdits } | { ok: false; error: string };

function textEdit(value: unknown, at: string): { ok: true; value: TextEdit | null | undefined } | { ok: false; error: string } {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null) return { ok: true, value: null };
  if (!isRecord(value) || typeof value.text !== 'string') return { ok: false, error: `${at} must be { text, position } or null.` };
  const text = cleanText(value.text);
  if (text.length > MAX_TEXT_CHARS) return { ok: false, error: `${at} is longer than ${MAX_TEXT_CHARS} characters.` };
  if (!oneOf(TEXT_POSITIONS, value.position)) return { ok: false, error: `${at}.position must be top, center or bottom.` };
  // An emptied text is a removed text.
  return { ok: true, value: text ? { text, position: value.position } : null };
}

/**
 * Checks edits from the panel against the plan's scene ids. Numbers are
 * clamped to their limits and snapped to their step (a slider can never ask
 * for more); unknown keys, unknown scenes and wrong types are refused.
 */
export function sanitizeMontageEdits(raw: unknown, sceneIds: readonly string[]): EditsResult {
  if (!isRecord(raw)) return { ok: false, error: 'Edits must be an object.' };
  const known = new Set(sceneIds);
  const base = emptyMontageEdits();
  const order = raw.order === undefined ? [] : raw.order;
  if (!Array.isArray(order) || order.length > MAX_SCENES || order.some(id => typeof id !== 'string' || !known.has(id)) || new Set(order).size !== order.length) {
    return { ok: false, error: 'order must list plan scene ids once each.' };
  }
  const scenesRaw = raw.scenes === undefined ? {} : raw.scenes;
  if (!isRecord(scenesRaw)) return { ok: false, error: 'scenes must be an object.' };
  const scenes: Record<string, SceneEdit> = {};
  for (const [id, value] of Object.entries(scenesRaw)) {
    if (!SCENE_ID.test(id) || !known.has(id)) return { ok: false, error: `Unknown scene ${id.slice(0, 40)}.` };
    if (!isRecord(value)) return { ok: false, error: `scenes.${id} must be an object.` };
    const extra = Object.keys(value).find(key => !['durationSec', 'trimStartSec', 'motion', 'transition', 'caption', 'subtitle'].includes(key));
    if (extra) return { ok: false, error: `scenes.${id}.${extra.slice(0, 40)} is not editable.` };
    const edit: SceneEdit = {};
    for (const [key, limits] of [['durationSec', DURATION_LIMITS], ['trimStartSec', TRIM_LIMITS]] as const) {
      const n = value[key];
      if (n === undefined) continue;
      if (typeof n !== 'number' || !Number.isFinite(n)) return { ok: false, error: `scenes.${id}.${key} must be a number.` };
      edit[key] = clampTo(n, limits.min, limits.max, limits.step);
    }
    if (value.motion !== undefined) {
      if (!oneOf(MONTAGE_MOTIONS, value.motion)) return { ok: false, error: `scenes.${id}.motion is unknown.` };
      edit.motion = value.motion;
    }
    if (value.transition !== undefined) {
      if (!oneOf(MONTAGE_TRANSITIONS, value.transition)) return { ok: false, error: `scenes.${id}.transition is unknown.` };
      edit.transition = value.transition;
    }
    for (const key of ['caption', 'subtitle'] as const) {
      const result = textEdit(value[key], `scenes.${id}.${key}`);
      if ("error" in result) return { ok: false, error: result.error };
      if (result.value !== undefined) edit[key] = result.value;
    }
    if (Object.keys(edit).length) scenes[id] = edit;
  }
  const volumesRaw = raw.volumes === undefined ? {} : raw.volumes;
  if (!isRecord(volumesRaw) || Object.keys(volumesRaw).some(key => !oneOf(VOLUME_TRACKS, key))) return { ok: false, error: 'volumes may only set narration, music and sfx.' };
  const volumes = { ...base.volumes };
  for (const track of VOLUME_TRACKS) {
    const n = volumesRaw[track];
    if (n === undefined) continue;
    if (typeof n !== 'number' || !Number.isFinite(n)) return { ok: false, error: `volumes.${track} must be a number.` };
    volumes[track] = clampTo(n, VOLUME_LIMITS.min, VOLUME_LIMITS.max, VOLUME_LIMITS.step);
  }
  for (const key of ['captions', 'subtitles'] as const) if (raw[key] !== undefined && typeof raw[key] !== 'boolean') return { ok: false, error: `${key} must be true or false.` };
  return {
    ok: true,
    edits: { version: MONTAGE_EDITS_VERSION, order: order as string[], scenes, volumes, captions: raw.captions !== false, subtitles: raw.subtitles !== false },
  };
}

/** Plan scene ids in montage order: the saved order first, then any scene it does not list (a scene added to the plan later). */
export function orderedSceneIds(edits: Pick<MontageEdits, 'order'>, sceneIds: readonly string[]): string[] {
  const known = new Set(sceneIds);
  const listed = edits.order.filter(id => known.has(id));
  return [...listed, ...sceneIds.filter(id => !listed.includes(id))];
}

/** Moves a scene one place earlier (-1) or later (+1). */
export function moveScene(edits: MontageEdits, sceneIds: readonly string[], id: string, delta: -1 | 1): MontageEdits {
  const order = orderedSceneIds(edits, sceneIds);
  const from = order.indexOf(id), to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return edits;
  const next = [...order];
  [next[from], next[to]] = [next[to], next[from]];
  return { ...edits, order: next };
}

/** Sets (or, with `undefined`, clears back to the plan) fields of one scene's edit. */
export function setSceneEdit(edits: MontageEdits, id: string, patch: { [K in keyof SceneEdit]?: SceneEdit[K] | undefined }): MontageEdits {
  const current: SceneEdit = { ...(edits.scenes[id] ?? {}) };
  for (const [key, value] of Object.entries(patch) as [keyof SceneEdit, SceneEdit[keyof SceneEdit] | undefined][]) {
    if (value === undefined) delete current[key];
    else (current as Record<string, unknown>)[key] = value;
  }
  const scenes = { ...edits.scenes };
  if (Object.keys(current).length) scenes[id] = current; else delete scenes[id];
  return { ...edits, scenes };
}

export const isStillOnlyMotion = (motion: MontageMotion): boolean => STILL_ONLY_MOTIONS.includes(motion);

// ── Client view types (GET /api/content-factory-montage) ──────────────────

export interface MontageText { text: string; position: TextPosition }
export interface MontageSceneView {
  /** Plan scene id. */
  sceneId: string;
  index: number;
  kind: 'still' | 'video';
  /** The plan asked for a clip (it may still play as a still until the clip exists). */
  wantsVideo: boolean;
  /** A generated still or clip exists; otherwise a placeholder stands in. */
  hasMedia: boolean;
  thumbUrl: string | null;
  startSec: number;
  durationSec: number;
  planDurationSec: number;
  trimStartSec: number;
  /** Length of the generated clip (video scenes), for the trim limits. */
  clipSec: number | null;
  motion: MontageMotion;
  transition: MontageTransition;
  caption: MontageText | null;
  subtitle: MontageText | null;
  beat: string;
  edited: boolean;
}
export interface MontageWarning { sceneId: string | null; code: string; tr: string; en: string }
export interface MontageCue { sceneId: string; startSec: number; kind: 'sfx' | 'music'; name: string }
export type RenderQuality = 'draft' | 'final';
export type RenderSource = 'timeline' | 'studio';
export interface RenderRecord {
  id: string;
  quality: RenderQuality;
  source: RenderSource;
  durationSec: number;
  bytes: number;
  elapsedMs: number;
  createdAt: number;
  sceneCount: number;
  placeholders: number;
  /** Saved into the gallery (Bitti). */
  galleryId: string | null;
  url: string | null;
}
export interface RenderJobView {
  id: string;
  quality: RenderQuality;
  source: RenderSource;
  state: 'running' | 'done' | 'failed' | 'cancelled';
  progress: { stage: string; pct: number };
  startedAt: number;
  finishedAt: number | null;
  error: { code: string; tr: string; en: string } | null;
}
export interface CritiqueFinding { sceneId: string | null; severity: 'high' | 'medium' | 'low'; note: string; suggestion: string }
export interface MontageCritique {
  provider: 'claude' | 'gemini';
  createdAt: number;
  summary: string;
  findings: CritiqueFinding[];
  /** The montage revision it looked at; an older one is marked as such. */
  revision: number;
  costUsd: number | null;
}
export interface CritiqueJobView { state: 'running' | 'done' | 'failed' | 'cancelled'; provider: 'claude' | 'gemini'; startedAt: number; error: { tr: string; en: string } | null }
export interface FinalSummary {
  galleryId: string;
  renderId: string;
  savedAt: number;
  folder: { seriesFolderId: string; episodeFolderId: string };
  durationSec: number;
  sceneCount: number;
  stillCount: number;
  clipCount: number;
  actualUsd: number;
  actualApprox: boolean;
  estimateUsd: number | null;
  estimateApprox: boolean;
  providers: { plan: string | null; images: string; video: string | null; render: string };
  url: string | null;
}
export type MontageBlocker = 'no_plan' | 'runtime_missing' | 'missing_media' | 'rendering';
export interface MontageView {
  projectId: string;
  revision: number;
  edits: MontageEdits;
  scenes: MontageSceneView[];
  durationSec: number;
  warnings: MontageWarning[];
  cues: MontageCue[];
  audioTracks: Record<VolumeTrack, number>;
  runtime: { ready: boolean; missing: string[] };
  /** Why the final render cannot start (draft renders accept placeholders). */
  finalBlocker: MontageBlocker | null;
  missingMedia: string[];
  job: RenderJobView | null;
  renders: RenderRecord[];
  studio: { appInstalled: boolean; downloadUrl: string; openedAt: number | null; edited: boolean; projectReady: boolean };
  critique: MontageCritique | null;
  critiqueJob: CritiqueJobView | null;
  critic: { claude: boolean; gemini: boolean; geminiEstimateUsd: number };
  final: FinalSummary | null;
}

/** Montage scenes laid back to back: start times after a reorder or a trim (what the panel shows before the server answers). */
export function layoutScenes<T extends { durationSec: number }>(scenes: readonly T[]): (T & { startSec: number })[] {
  let cursor = 0;
  return scenes.map(scene => { const startSec = tidy(cursor); cursor += scene.durationSec; return { ...scene, startSec }; });
}
