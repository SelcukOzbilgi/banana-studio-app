/** Fork: Content Factory plan review (10 §2.3–2.4). Types for the stored plan
 * (desktop/server/contentFactory/planStore.mjs) and pure helpers the review
 * screen uses: still/video toggle, prompt edits, the 0..N video badge, the
 * cost estimate, critic findings per scene and the progress stages.
 * Pure module (erasable TypeScript only): tests import it without a build step. */

import type { PreviewScene } from './preview.ts';

export type SceneKind = 'still' | 'video';
export type PlanLanguage = 'tr' | 'en';

export interface PlanScene {
  id: string;
  beatIndex: number;
  beat: string;
  durationSec: number;
  kind: SceneKind;
  shot: { size: string; angle: string; camera: string };
  characterIds: string[];
  location: { zone: string; landmarksInFrame: string[] };
  imagePrompt: string;
  videoPrompt: string | null;
  motionIfStill: string | null;
  /** App-owned: the motion prompt kept while the scene is a still, restored by "back to video". The server strips it before schema checks and model prompts. */
  videoPromptStash?: string | null;
  speedRamp: string | null;
  onScreenText: string | null;
  narration: string | null;
  sfx: string[];
  musicCue: string | null;
}

export interface PlanCharacter {
  id: string;
  name: string;
  role: string;
  signatureColor: string;
  power: string;
  lockedLook: string;
  identityAnchors: string[];
}

export interface CostCounts {
  stillImages: number;
  characterSheets: number;
  videoClips: number;
  videoSecondsPlanned: number;
  videoSecondsBilled: number;
  currency: 'USD';
  estimatedUsd: number | null;
  note: string;
}

export interface EpisodePlan {
  schemaVersion: number;
  formatId: string;
  language: PlanLanguage;
  series: { title: string };
  episode: { number: number; title: string; logline: string };
  hookText: string;
  durationSec: number;
  aspectRatio: string;
  setting: { place: string; timeOfDay: string; sides: { characterId: string; label: string; zone: string; landmarks: string[] }[] };
  characters: PlanCharacter[];
  scenes: PlanScene[];
  audio: { bpm: number; musicStyle: string; drops: number[]; voiceStyle: string; mixNotes: string };
  nextEpisodeSuggestions: { title: string; description: string }[];
  costEstimate?: CostCounts;
}

export interface PlanIssue { code: string; path: string; severity: 'error' | 'warning'; en: string; tr: string }
export interface PlanValidation { ok: boolean; errors: PlanIssue[]; warnings: PlanIssue[]; stats: { totalSec: number; sceneCount: number; videoScenes: number } | null }
export type FindingSeverity = 'blocker' | 'major' | 'minor';
export interface CritiqueFinding { sceneId: string | null; severity: FindingSeverity; rule: string; problem: string; suggestion: string }
export interface PlanCritique {
  verdict: 'approve' | 'revise';
  score: number;
  summary: string;
  findings: CritiqueFinding[];
  provider: 'claude' | 'gemini';
  revised: boolean;
  revisionErrors?: PlanIssue[];
  revisionSkipped?: string;
}
export interface PlanFormatInfo {
  id: string;
  title: string;
  motionIfStill: string[];
  videoScenes: { min: number; max: number; preferred: number };
  sceneDurationSec: { min: number; max: number };
  totalSeconds: number;
  videoClipBillSec: number;
  beats: string[];
}
export interface PlanStepRecord { step: string; provider: string; status: string; durationMs?: number | null; usage?: { inputTokens: number; outputTokens: number } }
export interface PlanWarning { code: string; tr: string; en: string }
export interface PlanState {
  version: number;
  formatId: string;
  lang: PlanLanguage;
  plan: EpisodePlan;
  critique: PlanCritique | null;
  validation: PlanValidation;
  reviewValidation: PlanValidation;
  run: { provider: string; criticProvider: string | null; usage: { calls: number; inputTokens: number; outputTokens: number; durationMs: number }; steps: PlanStepRecord[]; fixes: unknown[]; warnings: PlanWarning[]; createdAt: string };
  format: PlanFormatInfo;
  planRevision: number;
  generation: number;
  editedAt: number | null;
}

export type RunStatus = 'running' | 'done' | 'failed' | 'cancelled';
export interface PlanRunError { code: string; tr: string; en: string }
export interface PlanRunView {
  runId: string;
  mode: 'plan' | 'critique' | 'revise';
  status: RunStatus;
  stage: string | null;
  provider: 'claude' | 'gemini';
  critic: boolean;
  startedAt: number;
  finishedAt: number | null;
  steps: { step: string; provider: string; status: string; durationMs: number | null }[];
  error: PlanRunError | null;
  warnings: PlanWarning[];
  planRevision: number | null;
}

export interface TopicEnhanceResult { improvedTopic: string; angle: string; hookOptions: string[]; risks: string[]; provider: 'claude' | 'gemini'; originalTopic: string }

// ── Edits ──────────────────────────────────────────────────────────────────

const mapScene = (plan: EpisodePlan, sceneId: string, change: (scene: PlanScene, index: number) => PlanScene): EpisodePlan => {
  const index = plan.scenes.findIndex(scene => scene.id === sceneId);
  if (index < 0) return plan;
  const next = change(plan.scenes[index], index);
  if (next === plan.scenes[index]) return plan;
  const scenes = plan.scenes.slice();
  scenes[index] = next;
  return { ...plan, scenes };
};

/** A motion for a still that differs from the neighbour before it (the format's "no repeated motion" hint). */
export function pickStillMotion(plan: EpisodePlan, index: number, motions: readonly string[], preferred?: string | null): string {
  if (preferred && motions.includes(preferred)) return preferred;
  const previous = plan.scenes[index - 1]?.motionIfStill ?? null;
  return motions.find(motion => motion !== previous) ?? motions[0] ?? 'ken-burns-in';
}

/**
 * Still ↔ video. Keeps the plan valid for the store: a video scene has a
 * videoPrompt and no motion; a still has a motion and no videoPrompt. The
 * motion prompt is never dropped: a still keeps it in `videoPromptStash`
 * (saved with the plan) and switching back restores it; the starter prompt
 * is used only when nothing was kept.
 */
export function setSceneKind(plan: EpisodePlan, sceneId: string, kind: SceneKind, options: { motions: readonly string[]; rememberedVideoPrompt?: string | null; rememberedMotion?: string | null }): EpisodePlan {
  return mapScene(plan, sceneId, (scene, index) => {
    if (scene.kind === kind) return scene;
    const { videoPromptStash, ...rest } = scene;
    if (kind === 'video') {
      const videoPrompt = videoPromptStash?.trim() || options.rememberedVideoPrompt?.trim() || starterVideoPrompt(scene);
      return { ...rest, kind, videoPrompt, motionIfStill: null };
    }
    const kept = scene.videoPrompt?.trim() ? scene.videoPrompt : videoPromptStash?.trim() ? videoPromptStash : null;
    return { ...rest, kind, videoPrompt: null, motionIfStill: pickStillMotion(plan, index, options.motions, options.rememberedMotion), ...(kept ? { videoPromptStash: kept } : {}) };
  });
}

/** Still scenes that were video before and kept their motion prompt (listed in the Video step for "back to video"). */
export const parkedVideoScenes = (plan: Pick<EpisodePlan, 'scenes'> | null | undefined): PlanScene[] =>
  (plan?.scenes ?? []).filter(scene => scene.kind === 'still' && !!scene.videoPromptStash?.trim());

/** A first motion line for a scene that just became video; the user edits it. */
export const starterVideoPrompt = (scene: Pick<PlanScene, 'shot'>): string =>
  `Start from the first frame. ${scene.shot.camera ? `${scene.shot.camera.replace(/\.$/, '')}; ` : ''}subtle character motion, hair and cloth move in the wind; faces and outfits stay stable.`;

export function setScenePrompt(plan: EpisodePlan, sceneId: string, field: 'imagePrompt' | 'videoPrompt', value: string): EpisodePlan {
  return mapScene(plan, sceneId, scene => {
    if (field === 'videoPrompt' && scene.kind !== 'video') return scene;
    return scene[field] === value ? scene : { ...scene, [field]: value };
  });
}

export function setCharacterLook(plan: EpisodePlan, characterId: string, lockedLook: string): EpisodePlan {
  const index = plan.characters.findIndex(character => character.id === characterId);
  if (index < 0 || plan.characters[index].lockedLook === lockedLook) return plan;
  const characters = plan.characters.slice();
  characters[index] = { ...characters[index], lockedLook };
  return { ...plan, characters };
}

// ── Video count (information only, 10 §2.4) ────────────────────────────────

export type VideoCountTone = 'slideshow' | 'suggested' | 'below' | 'info';
export function videoCountInfo(plan: Pick<EpisodePlan, 'scenes'>, range: { min: number; max: number; preferred?: number }): { count: number; tone: VideoCountTone } {
  const count = plan.scenes.filter(scene => scene.kind === 'video').length;
  if (count === 0) return { count, tone: 'slideshow' };
  if (count > range.max) return { count, tone: 'info' };
  if (count < Math.max(1, range.min)) return { count, tone: 'below' };
  return { count, tone: 'suggested' };
}

/** Validation errors the review screen shows. The video count is never an error there. */
export const reviewErrors = (validation: PlanValidation | null | undefined): PlanIssue[] =>
  (validation?.errors ?? []).filter(issue => issue.code !== 'video_count');

/** Issues whose path points into one scene (`scenes[3].…`). */
export function sceneIssues(validation: PlanValidation | null | undefined, index: number): PlanIssue[] {
  const prefix = `scenes[${index}]`;
  return [...reviewErrors(validation), ...(validation?.warnings ?? [])].filter(issue => issue.path === prefix || issue.path.startsWith(`${prefix}.`));
}

// ── Cost estimate ──────────────────────────────────────────────────────────

/** Design placeholders (10 §2.4): an image ≈ $0.063 (nano-banana-2-1 range),
 * a 5 s Seedance 2.5 720p clip ≈ $1.25. Not verified prices; shown with "≈". */
export const PLACEHOLDER_PRICES = Object.freeze({ imageUsd: 0.063, videoClipUsd: 1.25 });

export interface UnitPrices { imageUsd: number | null; videoClipUsd: number | null }
export interface PlanCostEstimate {
  stillImages: number;
  characterSheets: number;
  videoClips: number;
  imageUsd: number;
  videoUsd: number;
  totalUsd: number;
  /** True when any part used a placeholder instead of a known Wiro price. */
  approximate: boolean;
  imagePriceKnown: boolean;
  videoPriceKnown: boolean;
  overBudget: boolean;
  /** Share of the budget cap per part (0..1), for the stacked bar; null without a cap. */
  bar: { image: number; video: number } | null;
}

const cents = (value: number) => Math.round(value * 10000) / 10000;

/** Every scene gets a still (video scenes use it as the first frame), each character a sheet, each video scene one clip. */
export function estimatePlanCost(plan: Pick<EpisodePlan, 'scenes' | 'characters'>, prices: UnitPrices, budgetCapUsd: number | null): PlanCostEstimate {
  const stillImages = plan.scenes.length, characterSheets = plan.characters.length;
  const videoClips = plan.scenes.filter(scene => scene.kind === 'video').length;
  const imagePriceKnown = prices.imageUsd != null && Number.isFinite(prices.imageUsd);
  const videoPriceKnown = prices.videoClipUsd != null && Number.isFinite(prices.videoClipUsd);
  const image = imagePriceKnown ? prices.imageUsd as number : PLACEHOLDER_PRICES.imageUsd;
  const clip = videoPriceKnown ? prices.videoClipUsd as number : PLACEHOLDER_PRICES.videoClipUsd;
  const imageUsd = cents((stillImages + characterSheets) * image), videoUsd = cents(videoClips * clip);
  const totalUsd = cents(imageUsd + videoUsd);
  const cap = budgetCapUsd != null && budgetCapUsd > 0 ? budgetCapUsd : null;
  return {
    stillImages, characterSheets, videoClips, imageUsd, videoUsd, totalUsd,
    approximate: !imagePriceKnown || (videoClips > 0 && !videoPriceKnown),
    imagePriceKnown, videoPriceKnown,
    overBudget: cap != null && totalUsd > cap,
    bar: cap == null ? null : { image: Math.min(1, imageUsd / cap), video: Math.min(1 - Math.min(1, imageUsd / cap), videoUsd / cap) },
  };
}

/** Fixed per-request price from a Wiro catalog entry, or null when Wiro bills after the task (tokens, pixels). */
export function wiroFixedPrice(prices: readonly { price: number; method: string; inputs?: Record<string, string> }[] | null | undefined, preferredInputs: Record<string, string> = {}): number | null {
  const fixed = (prices ?? []).filter(row => (row.method === 'cpr' || row.method === 'cpo') && Number.isFinite(row.price) && row.price > 0);
  if (!fixed.length) return null;
  const wanted = Object.entries(preferredInputs).map(([key, value]) => [key, value.toLowerCase()] as const);
  const match = wanted.length ? fixed.find(row => wanted.every(([key, value]) => String(row.inputs?.[key] ?? '').toLowerCase() === value)) : undefined;
  if (match) return match.price;
  const distinct = [...new Set(fixed.map(row => row.price))];
  return distinct.length === 1 ? distinct[0] : null;
}

// ── Critic findings ────────────────────────────────────────────────────────

const SEVERITY_ORDER: Record<FindingSeverity, number> = { blocker: 0, major: 1, minor: 2 };
export const sortFindings = (findings: readonly CritiqueFinding[]): CritiqueFinding[] =>
  findings.slice().sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
export const findingsForScene = (critique: PlanCritique | null | undefined, sceneId: string): CritiqueFinding[] =>
  sortFindings((critique?.findings ?? []).filter(finding => finding.sceneId === sceneId));
export const planWideFindings = (critique: PlanCritique | null | undefined, sceneIds: readonly string[]): CritiqueFinding[] =>
  sortFindings((critique?.findings ?? []).filter(finding => finding.sceneId == null || !sceneIds.includes(finding.sceneId)));

// ── Progress ───────────────────────────────────────────────────────────────

export type StageId = 'plan' | 'repair' | 'critic' | 'revise';
export type StageState = 'done' | 'active' | 'todo' | 'failed' | 'skipped';
export interface StageView { id: StageId; state: StageState; durationMs: number | null }

/** The progress rows: draft and critic always shown (critic only when on);
 * repair and revise appear only when the engine ran them. */
export function progressStages(run: Pick<PlanRunView, 'mode' | 'status' | 'stage' | 'critic' | 'steps'>): StageView[] {
  const ids: StageId[] = run.mode === 'critique' ? ['critic'] : run.mode === 'revise' ? ['revise', ...(run.critic ? ['critic' as const] : [])] : ['plan', ...(run.steps.some(s => s.step === 'repair') ? ['repair' as const] : []), ...(run.critic ? ['critic' as const] : []), ...(run.steps.some(s => s.step === 'revise') ? ['revise' as const] : [])];
  return ids.map(id => {
    const step = [...run.steps].reverse().find(s => s.step === id);
    let state: StageState = 'todo';
    if (step?.status === 'running') state = run.status === 'running' ? 'active' : 'failed';
    else if (step?.status === 'ok') state = 'done';
    else if (step && (step.status === 'failed' || step.status === 'cancelled')) state = 'failed';
    else if (run.status === 'done') state = 'skipped';
    else if (run.status === 'running' && run.stage === id) state = 'active';
    return { id, state, durationMs: step?.durationMs ?? null };
  });
}

/** Seconds since the run started, for the progress line. */
export const elapsedSeconds = (run: Pick<PlanRunView, 'startedAt' | 'finishedAt'>, now: number): number =>
  Math.max(0, Math.round(((run.finishedAt ?? now) - run.startedAt) / 1000));

/** Accepting a hook chip: the hook goes into the topic as one line the planner reads. */
export function topicWithHook(topic: string, hook: string, label: string): string {
  const line = `${label}: "${hook}"`;
  const lines = topic.split('\n').filter(existing => !existing.startsWith(`${label}: "`));
  return [...lines, line].join('\n').trim();
}

/** Word-level "what Enhance added": words of `improved` that were not in `original` are marked. */
export function markAddedWords(original: string, improved: string): { text: string; added: boolean }[] {
  const key = (word: string) => word.toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}]/gu, '');
  const known = new Set(original.split(/\s+/).map(key).filter(Boolean));
  const out: { text: string; added: boolean }[] = [];
  for (const part of improved.split(/(\s+)/)) {
    if (!part) continue;
    const added = !/^\s+$/.test(part) && !!key(part) && !known.has(key(part));
    const last = out[out.length - 1];
    // Whitespace joins the run before it, so marks cover phrases, not single words.
    if (last && (last.added === added || /^\s+$/.test(part))) last.text += part;
    else out.push({ text: part, added });
  }
  return out;
}

/** The preview and scene strip follow the plan once it exists. */
export function planPreviewScenes(plan: Pick<EpisodePlan, 'scenes'>): PreviewScene[] {
  let start = 0;
  return plan.scenes.map((scene, index) => {
    const from = Math.round(start * 100) / 100;
    start += scene.durationSec;
    return { index, start: from, end: Math.round(start * 100) / 100, video: scene.kind === 'video', label: { tr: scene.beat, en: scene.beat }, overlay: scene.onScreenText };
  });
}
