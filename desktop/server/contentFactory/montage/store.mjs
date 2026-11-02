// Fork: Content Factory montage state on the project record (`montage`, next
// to `planState` and `production`). Every write is one immediate transaction
// on the shared workspace database, like the plan and production stores. A
// montage write never bumps the draft `revision`, so a setup autosave and a
// timeline edit never refuse each other; edits carry their own `revision`.

import { PROJECT_SCHEMA_VERSION } from '../../../../src/lib/contentFactory/project.ts';
import { emptyMontageEdits, sanitizeMontageEdits } from '../../../../src/lib/contentFactory/montage.ts';
import { planSceneIds } from './timeline.mjs';

export const PROJECTS = 'content_factory_projects';
export const MONTAGE_STATE_VERSION = 1;
/** Renders kept per episode (older files are deleted). */
export const KEEP_RENDERS = 4;

export class MontageError extends Error {
  constructor(code, status = 400, detail = null) { super(code); this.code = code; this.status = status; this.detail = detail; }
}

const transaction = (workspace, run) => {
  workspace.db.exec('BEGIN IMMEDIATE');
  try { const value = run(); workspace.db.exec('COMMIT'); return value; }
  catch (error) { workspace.db.exec('ROLLBACK'); throw error; }
};

export function readMontageProject(workspace, id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new MontageError('invalid_id', 400);
  const row = workspace.get(PROJECTS, id);
  return row && row.schemaVersion === PROJECT_SCHEMA_VERSION ? row : null;
}

/** Saved edits without the scenes the plan no longer has (a rewritten plan with fewer or other scenes). */
function editsForPlan(edits, sceneIds) {
  if (!edits || typeof edits !== 'object' || Array.isArray(edits)) return edits;
  const known = new Set(sceneIds);
  return {
    ...edits,
    ...(Array.isArray(edits.order) ? { order: edits.order.filter(id => known.has(id)) } : {}),
    ...(edits.scenes && typeof edits.scenes === 'object' && !Array.isArray(edits.scenes) ? { scenes: Object.fromEntries(Object.entries(edits.scenes).filter(([id]) => known.has(id))) } : {}),
  };
}

/** Whatever is stored, as a usable montage state (never throws). Edits are re-checked against the plan; edits of scenes still in it are kept. */
export function normalizeMontage(value, plan) {
  const state = value && typeof value === 'object' && value.version === MONTAGE_STATE_VERSION ? value : {};
  const checked = plan ? sanitizeMontageEdits(editsForPlan(state.edits ?? {}, planSceneIds(plan)), planSceneIds(plan)) : { ok: false };
  return {
    version: MONTAGE_STATE_VERSION,
    revision: Number.isSafeInteger(state.revision) ? state.revision : 0,
    edits: checked.ok ? checked.edits : emptyMontageEdits(),
    renders: Array.isArray(state.renders) ? state.renders.filter(r => r && typeof r.id === 'string') : [],
    studio: state.studio && typeof state.studio === 'object' ? state.studio : null,
    critique: state.critique && typeof state.critique === 'object' ? state.critique : null,
    final: state.final && typeof state.final === 'object' ? state.final : null,
  };
}

/**
 * Read-modify-write of one project's montage. `change(montage, project)`
 * mutates the copy and may return `{ projectPatch }` (e.g. the step) or
 * `{ unchanged: true }`. Throws MontageError('not_found' | 'no_plan').
 */
export function mutateMontage(workspace, projectId, change, { bump = true } = {}) {
  return transaction(workspace, () => {
    const project = readMontageProject(workspace, projectId);
    if (!project) throw new MontageError('not_found', 404);
    const plan = project.planState?.plan;
    if (!plan) throw new MontageError('no_plan', 409);
    const montage = normalizeMontage(project.montage, plan);
    const result = change(montage, project);
    if (result?.unchanged) return { project, montage, result };
    if (bump) montage.revision += 1;
    const next = { ...project, ...(result?.projectPatch ?? {}), montage };
    workspace.put(PROJECTS, project.id, next);
    return { project: next, montage, result };
  });
}

/** Saves timeline edits made on top of `revision`; a stale revision is refused (another window saved first). */
export function saveEdits(workspace, projectId, rawEdits, revision) {
  if (!Number.isSafeInteger(revision)) throw new MontageError('invalid', 400);
  return mutateMontage(workspace, projectId, (montage, project) => {
    if (montage.revision !== revision) throw new MontageError('conflict', 409);
    const checked = sanitizeMontageEdits(rawEdits, planSceneIds(project.planState.plan));
    if (!checked.ok) throw new MontageError('invalid', 400, checked.error);
    montage.edits = checked.edits;
    return { projectPatch: forwardStep(project, 'montage') };
  });
}

const STEPS = ['setup', 'plan', 'frames', 'video', 'audio', 'montage', 'done'];
/** Moves the project's step forward to `step` (never back). */
export function forwardStep(project, step) {
  return STEPS.indexOf(project.step) < STEPS.indexOf(step) ? { step, updatedAt: Math.max(Date.now(), (project.updatedAt ?? 0) + 1) } : null;
}
