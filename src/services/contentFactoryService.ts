/** Fork: Content Factory client. Every call is a local store RPC
 * (desktop/server/contentFactory/projects.mjs); nothing here reaches a model,
 * a provider or the network, and no key ever passes through the WebView. */
import { useSyncExternalStore } from 'react';
import { supabase } from './authService';
import type { DraftFields, DraftPatch, FactoryProject, FactoryStepId, ProjectSummary } from '../lib/contentFactory/project';
import type { FactoryLanguage } from '../lib/contentFactory/formats';
import { DEFAULT_FACTORY_LANGUAGE, isFactoryLanguage } from '../lib/contentFactory/i18n';

export type FactoryErrorCode = 'CF_CONFLICT' | 'CF_NOT_FOUND' | 'CF_INVALID' | 'CF_LIMIT' | 'CF_BUSY' | 'generic';
export class ContentFactoryError extends Error {
  code: FactoryErrorCode;
  constructor(code: FactoryErrorCode, message: string) { super(message); this.name = 'ContentFactoryError'; this.code = code; }
}
const KNOWN_CODES = new Set<FactoryErrorCode>(['CF_CONFLICT', 'CF_NOT_FOUND', 'CF_INVALID', 'CF_LIMIT', 'CF_BUSY']);
export const factoryErrorCode = (error: unknown): FactoryErrorCode => error instanceof ContentFactoryError ? error.code : 'generic';

async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    const code = KNOWN_CODES.has(error.code as FactoryErrorCode) ? error.code as FactoryErrorCode : 'generic';
    throw new ContentFactoryError(code, error.message || 'The local store did not answer.');
  }
  return data as T;
}

export const listFactoryProjects = () => call<ProjectSummary[]>('list_content_factory_projects');
export const getFactoryProject = (id: string) => call<FactoryProject | null>('get_content_factory_project', { p_id: id });
export const createFactoryProject = (draft: DraftFields, seriesId?: string | null) =>
  call<FactoryProject>('create_content_factory_project', { p_draft: draft, ...(seriesId ? { p_series_id: seriesId } : {}) });
export const updateFactoryProject = (id: string, patch: DraftPatch, revision: number) =>
  call<FactoryProject>('update_content_factory_project', { p_id: id, p_patch: patch, p_revision: revision });
export const deleteFactoryProject = (id: string) => call<boolean>('delete_content_factory_project', { p_id: id });

// ── Panel state shared by the launcher (WorkspaceBar) and the overlay (App) ──
// One small external store, so the two upstream files only render components.
export interface FactoryUiState {
  open: boolean;
  language: FactoryLanguage;
  /** Summaries for the launcher badge and the works picker; null until first read. */
  projects: ProjectSummary[] | null;
  /** Project to open next time the panel mounts (resume). */
  focusProjectId: string | null;
  /** Step to show the focused project on (the launcher's job that needs the user); null: the project's own step. */
  focusStep: FactoryStepId | null;
  /** Plan run the launcher follows while the panel is closed (10 §2.1 "Plan yazılıyor"), and how the last one ended. */
  planning: { projectId: string; status: 'running' | 'done' | 'failed' | 'cancelled' } | null;
}
let state: FactoryUiState = { open: false, language: DEFAULT_FACTORY_LANGUAGE, projects: null, focusProjectId: null, focusStep: null, planning: null };
const listeners = new Set<() => void>();
const update = (next: Partial<FactoryUiState>) => { state = { ...state, ...next }; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => state;
export const getFactoryUiState = snapshot;
export const useFactoryUi = (): FactoryUiState => useSyncExternalStore(subscribe, snapshot, snapshot);

export const openContentFactory = (projectId: string | null = null, step: FactoryStepId | null = null) => update({
  open: true, focusProjectId: projectId ?? state.planning?.projectId ?? state.focusProjectId, focusStep: projectId ? step : null,
  // Opening the panel shows a finished run's outcome there; the launcher returns to idle.
  planning: state.planning?.status === 'running' ? state.planning : null,
});
/** Follows a plan run for the launcher; null clears it. */
export const setFactoryPlanning = (planning: FactoryUiState['planning']) => {
  const same = planning?.projectId === state.planning?.projectId && planning?.status === state.planning?.status;
  if (!same) update({ planning });
};
export const closeContentFactory = () => update({ open: false });

let settingsRead: Promise<void> | null = null;
/** Reads the saved panel language once per session (the WebView storage does not persist). */
export function loadFactorySettings(): Promise<void> {
  settingsRead ??= call<{ language?: unknown }>('get_content_factory_settings')
    .then(saved => { if (isFactoryLanguage(saved?.language)) update({ language: saved.language }); })
    .catch(() => { settingsRead = null; });
  return settingsRead;
}
/** Applies the language at once and saves it; resolves false if saving failed. */
export async function setFactoryLanguage(language: FactoryLanguage): Promise<boolean> {
  update({ language });
  try { await call('save_content_factory_settings', { p_settings: { language } }); return true; }
  catch { return false; }
}

let refreshRevision = 0;
/** Re-reads the project summaries; a late answer never replaces a newer one. */
export async function refreshFactoryProjects(): Promise<ProjectSummary[] | null> {
  const revision = ++refreshRevision;
  try {
    const projects = await listFactoryProjects();
    if (revision === refreshRevision) update({ projects });
    return projects;
  } catch { return null; }
}
export const setFocusProject = (id: string | null) => update({ focusProjectId: id });
