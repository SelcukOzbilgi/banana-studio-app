/** Fork: the seven Content Factory steps and how the rail and launcher show them. Pure. */
import { FACTORY_STEPS, type FactoryStepId, type ProjectSummary } from './project.ts';

/** Steps whose screen is built (all seven). */
export const IMPLEMENTED_STEPS: ReadonlySet<FactoryStepId> = new Set<FactoryStepId>(['setup', 'plan', 'frames', 'video', 'audio', 'montage', 'done']);

export type StepProgress = 'done' | 'current' | 'todo';
export interface StepView {
  id: FactoryStepId;
  index: number;
  progress: StepProgress;
  implemented: boolean;
  /** The step whose screen is open in the panel. */
  selected: boolean;
}

/** Rail rows: progress follows the saved project; `viewing` is what the user opened. */
export function stepViews(projectStep: FactoryStepId | null, viewing: FactoryStepId): StepView[] {
  const reached = FACTORY_STEPS.indexOf(projectStep ?? 'setup');
  return FACTORY_STEPS.map((id, index) => ({
    id, index,
    progress: index < reached ? 'done' : index === reached ? 'current' : 'todo',
    implemented: IMPLEMENTED_STEPS.has(id),
    selected: id === viewing,
  }));
}

export const nextStep = (step: FactoryStepId, direction: 1 | -1): FactoryStepId => {
  const index = FACTORY_STEPS.indexOf(step) + direction;
  return FACTORY_STEPS[Math.min(FACTORY_STEPS.length - 1, Math.max(0, index))];
};

/** What the saved record says about real progress (any shape; never throws). */
export interface ProgressFacts {
  step: FactoryStepId | null;
  hasPlan: boolean;
  /** Scene stills with a finished result, out of the plan's scenes. */
  stills: { done: number; total: number };
  /** Clips with a finished result, out of the plan's video scenes (0 of 0: the step is skipped). */
  clips: { done: number; total: number };
}

const atLeast = (a: FactoryStepId, b: FactoryStepId): FactoryStepId => (FACTORY_STEPS.indexOf(a) >= FACTORY_STEPS.indexOf(b) ? a : b);

/**
 * The furthest step the episode really reached: the saved step, moved on by
 * the work itself (a plan → Kareler is next; every still → Video; every clip,
 * or no video scene → Ses). Ses has no paid output, so it counts as done once
 * the montage is opened and saved (the server moves the step to montage).
 */
export function reachedStep(facts: ProgressFacts): FactoryStepId {
  let step: FactoryStepId = facts.step ?? 'setup';
  if (!facts.hasPlan) return step;
  step = atLeast(step, 'plan');
  if (facts.stills.total > 0 && facts.stills.done >= facts.stills.total) {
    step = atLeast(step, 'video');
    if (facts.clips.done >= facts.clips.total) step = atLeast(step, 'audio');
  }
  return step;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const attemptsOf = (item: unknown): Record<string, unknown>[] => (isRecord(item) && Array.isArray(item.attempts) ? item.attempts.filter(isRecord) : []);
const hasResult = (item: unknown): boolean => attemptsOf(item).some(attempt => attempt.status === 'done');

/** Progress facts from a stored project record (plan + production), as the works list and launcher see them. */
export function recordProgress(project: { step?: unknown; planState?: unknown; production?: unknown }): ProgressFacts {
  const plan = isRecord(project.planState) && isRecord(project.planState.plan) ? project.planState.plan : null;
  const scenes = plan && Array.isArray(plan.scenes) ? plan.scenes.filter(isRecord).filter(scene => typeof scene.id === 'string') : [];
  const items = isRecord(project.production) && isRecord(project.production.items) ? project.production.items : {};
  const videoScenes = scenes.filter(scene => scene.kind === 'video');
  return {
    step: FACTORY_STEPS.includes(project.step as FactoryStepId) ? project.step as FactoryStepId : null,
    hasPlan: scenes.length > 0,
    stills: { done: scenes.filter(scene => hasResult(items[`still:${scene.id}`])).length, total: scenes.length },
    clips: { done: videoScenes.filter(scene => hasResult(items[`video:${scene.id}`])).length, total: videoScenes.length },
  };
}

/** Paid work of one episode as the launcher shows it: sent or approved jobs, jobs stopped at the budget cap, failures. */
export interface ProjectActivity { running: number; waiting: number; failed: number }
export function productionActivity(production: unknown): ProjectActivity {
  const items = isRecord(production) && isRecord(production.items) ? Object.values(production.items) : [];
  const out = { running: 0, waiting: 0, failed: 0 };
  for (const item of items) {
    const attempts = attemptsOf(item);
    const latest = attempts[attempts.length - 1];
    if (!latest) continue;
    if (latest.status === 'paused_budget') out.waiting += 1;
    else if (['queued', 'submitting', 'running', 'unknown'].includes(String(latest.status))) out.running += 1;
    else if (latest.status === 'failed') out.failed += 1;
  }
  return out;
}

/** The six launcher states from the v2 design (10 §2.1). */
export type LauncherTone = 'idle' | 'planning' | 'running' | 'waiting' | 'error' | 'done';
export interface LauncherView { tone: LauncherTone; draftCount: number; latest: ProjectSummary | null; count: number }

/**
 * planning (a plan is being written) > waiting (a job stopped at the budget cap
 * needs an extra approval) > error (a job failed) > running (approved jobs in
 * flight) > done (the latest episode is finished) > idle.
 */
export function launcherView(projects: readonly ProjectSummary[] | null, planning = false): LauncherView {
  const drafts = (projects ?? []).filter(project => project.status === 'draft');
  const latest = drafts.reduce<ProjectSummary | null>((best, project) => !best || project.updatedAt > best.updatedAt ? project : best, null);
  const total = (key: keyof ProjectActivity) => drafts.reduce((sum, project) => sum + (project.activity?.[key] ?? 0), 0);
  const [running, waiting, failed] = [total('running'), total('waiting'), total('failed')];
  const tone: LauncherTone = planning ? 'planning' : waiting ? 'waiting' : failed ? 'error' : running ? 'running' : latest?.step === 'done' ? 'done' : 'idle';
  const count = tone === 'waiting' ? waiting : tone === 'error' ? failed : tone === 'running' ? running : 0;
  return { tone, draftCount: drafts.length, latest, count };
}
