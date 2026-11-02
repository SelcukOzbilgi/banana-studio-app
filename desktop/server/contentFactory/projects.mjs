// Fork: Content Factory drafts in the local store. Episodes live in the shared
// `records` table under their own collection (no new table, no schema change),
// so two app builds that share one workspace.sqlite stay compatible. The
// collection is not in the store's TABLES list: the WebView reaches it only
// through these RPCs, never through generic /local/query table plans.
// Slice 1 has no provider calls, keys or network here.
import { randomUUID } from 'node:crypto';
import {
  LIMITS, PROJECT_SCHEMA_VERSION, applyDraftPatch, defaultDraftFields, migrateProject, sanitizeDraftPatch, summarizeProject, usesDraftStyle,
} from '../../../src/lib/contentFactory/project.ts';
import { findFormat } from '../../../src/lib/contentFactory/formats.ts';
import { productionActivity, reachedStep, recordProgress } from '../../../src/lib/contentFactory/steps.ts';
import { updatePlan } from './planStore.mjs';
import { STYLE_RPCS, styleRpc } from './styles/store.mjs';
import { IN_FLIGHT, normalizeProduction } from './generate/model.mjs';

export const PROJECTS = 'content_factory_projects';
const SETTINGS_KEY = 'contentFactorySettings';
const LANGUAGES = new Set(['tr', 'en']);

/** The store answers only with an error code; the panel maps codes to messages. */
const failure = (code, message) => Object.assign(new Error(message), { code });
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id);
const requireId = (id, what = 'project') => { if (!validId(id)) throw failure('CF_INVALID', `Invalid ${what} id.`); return id; };

export const CONTENT_FACTORY_RPCS = new Set([
  'list_content_factory_projects', 'get_content_factory_project', 'create_content_factory_project',
  'update_content_factory_project', 'delete_content_factory_project',
  'get_content_factory_settings', 'save_content_factory_settings', 'update_content_factory_plan',
  ...STYLE_RPCS,
]);
export const isContentFactoryRpc = name => CONTENT_FACTORY_RPCS.has(name);

const sanitizeSettings = value => ({ language: LANGUAGES.has(value?.language) ? value.language : 'tr' });

// Read-modify-write under one immediate transaction: another process that
// shares the database waits instead of interleaving with this write.
const transaction = (workspace, run) => {
  workspace.db.exec('BEGIN IMMEDIATE');
  try { const value = run(); workspace.db.exec('COMMIT'); return value; }
  catch (error) { workspace.db.exec('ROLLBACK'); throw error; }
};

// Rows are migrated on read (older builds stored the budget cap as text).
const projects = workspace => workspace.all(PROJECTS).filter(row => row && row.schemaVersion === PROJECT_SCHEMA_VERSION).map(migrateProject);

function create(workspace, args) {
  const result = sanitizeDraftPatch(args.p_draft ?? {});
  if (!result.ok) throw failure('CF_INVALID', result.error);
  return transaction(workspace, () => {
    const all = projects(workspace);
    if (all.length >= LIMITS.projects) throw failure('CF_LIMIT', 'Too many drafts.');
    let draft = applyDraftPatch(defaultDraftFields(), result.patch);
    if (!draft.topic.trim()) throw failure('CF_INVALID', 'A draft needs a topic.');
    // A new episode joins an existing series (next number, same title) or starts one.
    let seriesId = randomUUID(), episodeNumber = 1;
    if (args.p_series_id != null) {
      requireId(args.p_series_id, 'series');
      const episodes = all.filter(row => row.seriesId === args.p_series_id);
      if (!episodes.length) throw failure('CF_NOT_FOUND', 'Series not found.');
      seriesId = args.p_series_id;
      episodeNumber = Math.max(...episodes.map(row => row.episodeNumber)) + 1;
      draft = { ...draft, seriesTitle: episodes[0].seriesTitle };
    }
    if (!draft.seriesTitle) draft = { ...draft, seriesTitle: (usesDraftStyle(draft) ? draft.style.name : findFormat(draft.formatId)?.title) ?? 'Content Factory' };
    const now = Date.now();
    const project = { ...draft, id: randomUUID(), schemaVersion: PROJECT_SCHEMA_VERSION, seriesId, episodeNumber, step: 'setup', status: 'draft', createdAt: now, updatedAt: now, revision: 1 };
    workspace.put(PROJECTS, project.id, project);
    return project;
  });
}

function update(workspace, args) {
  const id = requireId(args.p_id);
  const result = sanitizeDraftPatch(args.p_patch ?? {});
  if (!result.ok) throw failure('CF_INVALID', result.error);
  if (!Number.isSafeInteger(args.p_revision)) throw failure('CF_INVALID', 'An update needs the revision it was based on.');
  return transaction(workspace, () => {
    const current = workspace.get(PROJECTS, id);
    if (!current || current.schemaVersion !== PROJECT_SCHEMA_VERSION) throw failure('CF_NOT_FOUND', 'Draft not found.');
    // Another window (or the other app build) saved first: refuse instead of overwriting.
    if (current.revision !== args.p_revision) throw failure('CF_CONFLICT', 'The draft changed elsewhere.');
    const next = { ...applyDraftPatch(migrateProject(current), result.patch), updatedAt: Math.max(Date.now(), current.updatedAt + 1), revision: current.revision + 1 };
    // A series always has a name; clearing the field keeps the current one.
    if (!next.seriesTitle) next.seriesTitle = current.seriesTitle;
    if (!next.topic.trim()) throw failure('CF_INVALID', 'A draft needs a topic.');
    workspace.put(PROJECTS, id, next);
    return next;
  });
}

const deleteListeners = new WeakMap();
/** Runs `listener(id)` after a project is deleted from this workspace (plan routes stop its run, drop its preview). */
export function onProjectDeleted(workspace, listener) {
  if (!deleteListeners.has(workspace)) deleteListeners.set(workspace, new Set());
  deleteListeners.get(workspace).add(listener);
  return () => deleteListeners.get(workspace)?.delete(listener);
}

/** Dispatches one Content Factory RPC; the store calls this only for names in CONTENT_FACTORY_RPCS. */
export function contentFactoryRpc(workspace, name, args = {}) {
  switch (name) {
    case 'list_content_factory_projects':
      // The works list and the launcher see real progress and the paid jobs in flight.
      return projects(workspace).map(project => ({ ...summarizeProject(project), step: reachedStep(recordProgress(project)), activity: productionActivity(project.production, project.planState?.plan ?? null) })).sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)).slice(0, 500);
    case 'get_content_factory_project': {
      const row = workspace.get(PROJECTS, requireId(args.p_id));
      return row && row.schemaVersion === PROJECT_SCHEMA_VERSION ? migrateProject(row) : null;
    }
    case 'create_content_factory_project': return create(workspace, args);
    case 'update_content_factory_project': return update(workspace, args);
    case 'delete_content_factory_project': {
      const id = requireId(args.p_id);
      transaction(workspace, () => {
        const row = workspace.get(PROJECTS, id);
        if (!row) throw failure('CF_NOT_FOUND', 'Draft not found.');
        // A sent (paid) job is only fetched and logged through its episode: deleting it now would leave the run unchecked.
        const sent = Object.values(normalizeProduction(row.production).items).some(item => (item?.attempts ?? []).some(attempt => IN_FLIGHT.has(attempt?.status)));
        if (sent) throw failure('CF_BUSY', 'Paid jobs of this episode are still running.');
        workspace.db.prepare('DELETE FROM records WHERE collection=? AND id=?').run(PROJECTS, id);
      });
      for (const listener of deleteListeners.get(workspace) ?? []) { try { listener(id); } catch { /* a listener never fails the delete */ } }
      return true;
    }
    case 'get_content_factory_settings': return sanitizeSettings(workspace.setting(SETTINGS_KEY));
    case 'save_content_factory_settings': {
      const value = args.p_settings;
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => key !== 'language') || !LANGUAGES.has(value.language)) throw failure('CF_INVALID', 'Invalid Content Factory settings.');
      return workspace.setting(SETTINGS_KEY, { ...sanitizeSettings(workspace.setting(SETTINGS_KEY)), language: value.language });
    }
    case 'update_content_factory_plan': return updatePlan(workspace, args);
    case 'list_content_factory_styles': case 'save_content_factory_style': case 'rename_content_factory_style': case 'delete_content_factory_style':
      return styleRpc(workspace, name, args);
    default: throw failure('CF_INVALID', 'Unknown Content Factory operation.');
  }
}
