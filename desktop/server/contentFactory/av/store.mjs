// Fork: Content Factory sound and clips, persistence. The mix lives on the
// project record (`mix`); the audio library is one folder in the workspace
// media store, so its files are served by the app's own media URLs and the
// user can also drop files into it in Finder. No provider calls here.

import fs from 'node:fs';
import { isCurrent, normalizeProduction, selectedAttempt } from '../generate/model.mjs';
import { PROJECTS, readFactoryProject } from '../generate/store.mjs';
import { AUDIO_FILE, MixError, applyMixChange, normalizeMix } from './mix.mjs';

export const LIBRARY_DIR = 'content-factory/audio-library';
export const LIBRARY_MAX_FILES = 500;
export const LIBRARY_MAX_BYTES = 200 * 1024 * 1024;

const transaction = (workspace, run) => {
  workspace.db.exec('BEGIN IMMEDIATE');
  try { const value = run(); workspace.db.exec('COMMIT'); return value; }
  catch (error) { workspace.db.exec('ROLLBACK'); throw error; }
};

/** Storage key prefix of the library (inside the signed-in user's media). */
export const libraryPrefix = workspace => `${workspace.user.id}/${LIBRARY_DIR}/`;

/** Absolute library folder, created on first use (shown so the user can add files in Finder). */
export function libraryFolder(workspace) {
  const folder = workspace.mediaPath(libraryPrefix(workspace).slice(0, -1));
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

/** A storage key is a library file when it is a direct child of the folder, an audio type, and exists. */
export function isLibraryFile(workspace, storagePath) {
  if (typeof storagePath !== 'string' || !storagePath.startsWith(libraryPrefix(workspace))) return false;
  const name = storagePath.slice(libraryPrefix(workspace).length);
  if (!name || name.includes('/') || !AUDIO_FILE.test(name)) return false;
  try { const stat = fs.statSync(workspace.mediaPath(storagePath)); return stat.isFile() && stat.size > 0 && stat.size <= LIBRARY_MAX_BYTES; }
  catch { return false; }
}

/** Library files, newest first: { storagePath, name, bytes, modifiedAt, url }. */
export function listLibrary(workspace) {
  const folder = libraryFolder(workspace);
  const prefix = libraryPrefix(workspace);
  const out = [];
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith('.') || !AUDIO_FILE.test(entry.name)) continue;
    const storagePath = `${prefix}${entry.name}`;
    if (!isLibraryFile(workspace, storagePath)) continue;
    const stat = fs.statSync(workspace.mediaPath(storagePath));
    out.push({ storagePath, name: entry.name, bytes: stat.size, modifiedAt: Math.round(stat.mtimeMs), url: workspace.mediaUrl(storagePath) });
  }
  return out.sort((a, b) => b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name)).slice(0, LIBRARY_MAX_FILES);
}

/** Read-modify-write of one project's mix in one immediate transaction. */
export function mutateMix(workspace, projectId, change) {
  return transaction(workspace, () => {
    const project = readFactoryProject(workspace, projectId);
    if (!project) throw new MixError('not_found', 404);
    const plan = project.planState?.plan;
    if (!plan) throw new MixError('no_plan', 409);
    if (Number.isSafeInteger(change?.basedOnRevision) && change.basedOnRevision !== normalizeMix(project.mix).revision) throw new MixError('conflict', 409);
    const mix = applyMixChange(project.mix, plan, change, { isLibraryFile: key => isLibraryFile(workspace, key) });
    workspace.put(PROJECTS, project.id, { ...project, mix });
    return mix;
  });
}

const existing = (workspace, key) => {
  try { const file = workspace.mediaPath(key); return fs.existsSync(file) ? file : null; } catch { return null; }
};

/** Each video scene's chosen clip: { [sceneId]: { file, seconds } } (seconds = the length that was requested). */
export function selectedClipFiles(workspace, project) {
  const production = normalizeProduction(project?.production);
  const out = {};
  for (const item of Object.values(production.items)) {
    if (item?.kind !== 'video') continue;
    const attempt = selectedAttempt(item);
    if (!isCurrent(attempt, project?.planState?.generation ?? null)) continue;
    const file = attempt?.asset?.storagePath ? existing(workspace, attempt.asset.storagePath) : null;
    if (file) out[item.ref] = { file, seconds: Number.isFinite(attempt.seconds) ? attempt.seconds : null };
  }
  return out;
}

/** Resolver for the mix's library files (missing or foreign paths → null). */
export const mixFileResolver = workspace => storagePath => (isLibraryFile(workspace, storagePath) ? existing(workspace, storagePath) : null);
