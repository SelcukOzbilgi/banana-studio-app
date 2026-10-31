/** Fork: the seven Content Factory steps and how the rail and launcher show them. Pure. */
import { FACTORY_STEPS, type FactoryStepId, type ProjectSummary } from './project.ts';

/** Steps whose screen is built. The rest show an empty state until their slice lands. */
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

/** The six launcher states from the v2 design (10 §2.1). Slice 1 can only reach idle and draft. */
export type LauncherTone = 'idle' | 'planning' | 'running' | 'waiting' | 'error' | 'done';
export interface LauncherView { tone: LauncherTone; draftCount: number; latest: ProjectSummary | null }

export function launcherView(projects: readonly ProjectSummary[] | null): LauncherView {
  const drafts = (projects ?? []).filter(project => project.status === 'draft');
  const latest = drafts.reduce<ProjectSummary | null>((best, project) => !best || project.updatedAt > best.updatedAt ? project : best, null);
  return { tone: 'idle', draftCount: drafts.length, latest };
}
