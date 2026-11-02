// Fork: the episode plan lives on its Content Factory project record, under
// `planState`. The draft fields keep their own `revision`; plan writes use a
// separate `planState.planRevision`, so a setup autosave and a plan edit never
// refuse each other. No provider calls, keys or network here.
import { PROJECT_SCHEMA_VERSION, migrateProject } from '../../../src/lib/contentFactory/project.ts';
import { resolveFormat } from './plan/formats/index.mjs';
import { buildStyleFormat, planStateFormat } from './styles/format.mjs';
import { buildPlanSchema, estimateCost, validatePlan, validateSchema, withoutSceneStash } from './plan/schema.mjs';

const PROJECTS = 'content_factory_projects';
export const PLAN_STATE_VERSION = 1;
/** An edited plan is small JSON; anything far larger is not a plan. */
const MAX_PLAN_BYTES = 400_000;

const failure = (code, message) => Object.assign(new Error(message), { code });
const transaction = (workspace, run) => {
  workspace.db.exec('BEGIN IMMEDIATE');
  try { const value = run(); workspace.db.exec('COMMIT'); return value; }
  catch (error) { workspace.db.exec('ROLLBACK'); throw error; }
};

export function readProject(workspace, id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw failure('CF_INVALID', 'Invalid project id.');
  const row = workspace.get(PROJECTS, id);
  return row && row.schemaVersion === PROJECT_SCHEMA_VERSION ? migrateProject(row) : null;
}

/** User edits may set any number of video scenes (0..N): the count is information, not a rule. */
export const reviewVideoScenes = plan => ({ min: 0, max: Math.max(0, Array.isArray(plan?.scenes) ? plan.scenes.length : 0) });

/** What the review screen needs from the format card (the WebView has no copy of it). */
export function formatInfo(format) {
  return {
    id: format.id, title: format.title,
    motionIfStill: [...format.motionIfStill],
    videoScenes: { ...format.rules.videoScenes },
    sceneDurationSec: { ...format.rules.sceneDurationSec },
    totalSeconds: format.rules.totalSeconds,
    videoClipBillSec: format.rules.videoClipBillSec,
    beats: format.card.beats.map(beat => beat.purpose),
  };
}

const runRecord = result => ({
  provider: result.provider, criticProvider: result.criticProvider, usage: result.usage,
  steps: result.steps, fixes: result.fixes, warnings: result.warnings, createdAt: result.createdAt,
});

/**
 * Stores a finished generatePlan() result and moves a setup-step project to the plan step.
 * `basedOnRevision` (the plan revision when the run started, null for none) keeps a
 * regeneration from silently replacing edits saved while it ran; undefined skips the check.
 */
export function savePlanResult(workspace, id, result, basedOnRevision, style = null) {
  return transaction(workspace, () => {
    const current = readProject(workspace, id);
    if (!current) throw failure('CF_NOT_FOUND', 'Draft not found.');
    if (basedOnRevision !== undefined && (current.planState?.planRevision ?? null) !== basedOnRevision) throw failure('CF_CONFLICT', 'The plan changed while a new one was being written.');
    // A custom style travels with the plan: later edits and critiques validate against it.
    const format = style ? buildStyleFormat(style) : resolveFormat(result.formatId);
    const previous = current.planState;
    const planState = {
      version: PLAN_STATE_VERSION,
      formatId: result.formatId, lang: result.lang, style: style ?? null,
      plan: result.plan, critique: result.critique, validation: result.validation,
      // The engine validated against the format's own video range; the review screen uses 0..N.
      reviewValidation: validatePlan(result.plan, format, { lang: result.lang, videoScenes: reviewVideoScenes(result.plan) }),
      run: runRecord(result),
      format: formatInfo(format),
      planRevision: (previous?.planRevision ?? 0) + 1,
      generation: (previous?.generation ?? 0) + 1,
      editedAt: null,
    };
    const next = { ...current, planState, step: current.step === 'setup' ? 'plan' : current.step, updatedAt: Math.max(Date.now(), current.updatedAt + 1) };
    workspace.put(PROJECTS, id, next);
    return next;
  });
}

/** Stores a critique-only pass on the current plan. */
export function saveCritique(workspace, id, { critique, usage, steps, createdAt }, basedOnRevision) {
  return transaction(workspace, () => {
    const current = readProject(workspace, id);
    if (!current?.planState) throw failure('CF_NOT_FOUND', 'Plan not found.');
    if (current.planState.planRevision !== basedOnRevision) throw failure('CF_CONFLICT', 'The plan changed while the critic was running.');
    const planState = { ...current.planState, critique, critiqueRun: { usage, steps, createdAt }, planRevision: current.planState.planRevision + 1 };
    const next = { ...current, planState, updatedAt: Math.max(Date.now(), current.updatedAt + 1) };
    workspace.put(PROJECTS, id, next);
    return next;
  });
}

/**
 * RPC `update_content_factory_plan`: the review screen saves the whole edited
 * plan with the plan revision it was based on. The shape must stay valid
 * (schema); format-rule issues are kept as information for the screen.
 */
export function updatePlan(workspace, args) {
  const plan = args.p_plan;
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw failure('CF_INVALID', 'The plan must be an object.');
  if (Buffer.byteLength(JSON.stringify(plan), 'utf8') > MAX_PLAN_BYTES) throw failure('CF_INVALID', 'The plan is too large.');
  if (!Number.isSafeInteger(args.p_plan_revision)) throw failure('CF_INVALID', 'A plan update needs the plan revision it was based on.');
  return transaction(workspace, () => {
    const current = readProject(workspace, args.p_id);
    if (!current?.planState) throw failure('CF_NOT_FOUND', 'Plan not found.');
    const state = current.planState;
    if (state.planRevision !== args.p_plan_revision) throw failure('CF_CONFLICT', 'The plan changed elsewhere.');
    const format = planStateFormat(state);
    if (!format) throw failure('CF_INVALID', 'Unknown format.');
    const { costEstimate, ...modelPart } = plan;
    const shape = validateSchema(withoutSceneStash(modelPart), buildPlanSchema(format, { lang: state.lang }));
    if (shape.length) throw failure('CF_INVALID', `Invalid plan: ${shape[0].en}`.slice(0, 300));
    // Characters are locked by the planner: an edit may change a look, never add, drop or re-id one.
    const ids = list => list.map(c => c.id).join('\n');
    if (ids(modelPart.characters) !== ids(state.plan.characters)) throw failure('CF_INVALID', 'Characters cannot be added, removed or renamed here.');
    const stored = { ...modelPart, costEstimate: estimateCost(modelPart, format) };
    const planState = {
      ...state, plan: stored,
      reviewValidation: validatePlan(stored, format, { lang: state.lang, videoScenes: reviewVideoScenes(stored) }),
      planRevision: state.planRevision + 1, editedAt: Date.now(),
    };
    const next = { ...current, planState, updatedAt: Math.max(Date.now(), current.updatedAt + 1) };
    workspace.put(PROJECTS, current.id, next);
    return planState;
  });
}

/** Locked characters from the latest planned episode of the same series (consistent looks across episodes). */
export function seriesCharacters(workspace, project) {
  const episodes = workspace.all(PROJECTS)
    .filter(row => row && row.schemaVersion === PROJECT_SCHEMA_VERSION && row.seriesId === project.seriesId && row.id !== project.id
      && row.episodeNumber < project.episodeNumber && Array.isArray(row.planState?.plan?.characters))
    .sort((a, b) => b.episodeNumber - a.episodeNumber);
  return episodes[0]?.planState.plan.characters ?? [];
}
