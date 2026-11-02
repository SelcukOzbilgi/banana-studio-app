// Fork: Content Factory generation core, persistence. The production lives on
// the project record (`production`), next to `planState`; every change is one
// immediate transaction on the shared workspace database, so a second app build
// on the same workspace waits instead of interleaving. No provider calls here.

import fs from 'node:fs';
import { PROJECT_SCHEMA_VERSION } from '../../../../src/lib/contentFactory/project.ts';
import { wiroFixedPrice } from '../../../../src/lib/contentFactory/planReview.ts';
import { isCurrent, normalizeProduction, selectedAttempt } from './model.mjs';

export const PROJECTS = 'content_factory_projects';
/** Wiro image model the factory uses for character sheets and scene stills (app model id, served by Wiro). */
export const FACTORY_IMAGE_MODEL = 'gemini-nano-banana-2.1';
export const FACTORY_IMAGE_SLUG = 'google/nano-banana-2-1';
export const FACTORY_IMAGE_RESOLUTION = '1K';
/**
 * Wiro audio models of the Ses step and their prices (Wiro catalog, read 2026-11-02).
 * Eleven v4 bills every prompt character; Lyria 3 is one 30 s clip per request;
 * Sound Effects v3 is "$0.002 to $0.06 per request" with no published rule, so
 * the upper bound is quoted and marked unverified.
 */
export const FACTORY_AUDIO = Object.freeze({
  narration: Object.freeze({ slug: 'elevenlabs/eleven-v4', usdPerChar: 0.00008, verified: true }),
  music: Object.freeze({ slug: 'google/lyria-3', usd: 0.04, verified: true }),
  sfx: Object.freeze({ slug: 'elevenlabs/sound-effects-v3', usd: 0.06, verified: false }),
});

export class ProductionError extends Error {
  constructor(code, status = 400, detail = null) { super(code); this.code = code; this.status = status; this.detail = detail; }
}

const transaction = (workspace, run) => {
  workspace.db.exec('BEGIN IMMEDIATE');
  try { const value = run(); workspace.db.exec('COMMIT'); return value; }
  catch (error) { workspace.db.exec('ROLLBACK'); throw error; }
};

export function readFactoryProject(workspace, id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new ProductionError('invalid_id', 400);
  const row = workspace.get(PROJECTS, id);
  return row && row.schemaVersion === PROJECT_SCHEMA_VERSION ? row : null;
}

/**
 * Read-modify-write of one project's production. `change(production, project)`
 * mutates the fresh copy it is given and returns a result; returning
 * `{ unchanged: true }` skips the write. Throws ProductionError('not_found').
 */
export function mutateProduction(workspace, projectId, change) {
  return transaction(workspace, () => {
    const project = readFactoryProject(workspace, projectId);
    if (!project) throw new ProductionError('not_found', 404);
    const production = normalizeProduction(project.production);
    const result = change(production, project);
    if (result?.unchanged) return { project, production, result };
    production.revision += 1;
    const next = { ...project, ...(result?.projectPatch ?? {}), production };
    workspace.put(PROJECTS, project.id, next);
    return { project: next, production, result };
  });
}

/** Projects that have unfinished production work (queued, sent or unknown attempts). */
export function activeProjects(workspace, isActive) {
  return workspace.all(PROJECTS).filter(row => row?.schemaVersion === PROJECT_SCHEMA_VERSION && row.production && isActive(normalizeProduction(row.production)));
}

/**
 * Gallery folders for the series and the episode, created once with the app's
 * own folder rows (same shape the gallery writes: id, user_id, name, created_at,
 * parent_id). Ids are derived from the series and project, so they never duplicate.
 * Must run inside a transaction (mutateProduction).
 */
export function ensureEpisodeFolders(workspace, project, production, now) {
  const seriesId = `cf-series-${project.seriesId}`.slice(0, 120);
  const episodeId = `cf-episode-${project.id}`.slice(0, 120);
  const userId = workspace.user?.id;
  const name = (value, fallback) => (String(value || '').replace(/\s+/g, ' ').trim() || fallback).slice(0, 100);
  if (!workspace.get('folders', seriesId)) workspace.put('folders', seriesId, { id: seriesId, user_id: userId, name: name(project.seriesTitle, 'Content Factory'), created_at: now, parent_id: null });
  const title = project.title?.trim() ? `#${project.episodeNumber} · ${project.title.trim()}` : `#${project.episodeNumber}`;
  if (!workspace.get('folders', episodeId)) workspace.put('folders', episodeId, { id: episodeId, user_id: userId, name: name(title, `#${project.episodeNumber}`), created_at: now + 1, parent_id: seriesId });
  production.folder = { seriesFolderId: seriesId, episodeFolderId: episodeId };
  return production.folder;
}

/**
 * Prices the app already knows: the saved Wiro catalog row of the factory image
 * model at 1K. Seedance clips have no Wiro catalog price in the app (null → the
 * design estimate, marked unverified). Audio prices are the fixed Wiro rules above.
 */
export function factoryUnitPrices(workspace) {
  const saved = workspace.setting('wiroModels');
  const entry = (Array.isArray(saved?.models) ? saved.models : []).find(model => model?.slug === FACTORY_IMAGE_SLUG);
  return {
    imageUsd: wiroFixedPrice(entry?.prices, { resolution: FACTORY_IMAGE_RESOLUTION }), videoClipUsd: null,
    audio: { ttsUsdPerChar: FACTORY_AUDIO.narration.usdPerChar, musicUsd: FACTORY_AUDIO.music.usd, sfxMaxUsd: FACTORY_AUDIO.sfx.usd },
  };
}

/** Whether Wiro keys are present (never their values). */
export const wiroConfigured = () => Boolean(process.env.WIRO_API_KEY?.trim() && process.env.WIRO_API_SECRET?.trim());

/**
 * Absolute file of each scene's selected still, for the draft animatic
 * (previewDraft swaps its placeholder for these). Missing files are skipped.
 */
export function selectedStillFiles(workspace, project) {
  const production = normalizeProduction(project?.production);
  const out = {};
  for (const item of Object.values(production.items)) {
    if (item?.kind !== 'still') continue;
    if (!isCurrent(selectedAttempt(item), project?.planState?.generation ?? null)) continue;
    const asset = selectedAttempt(item)?.asset;
    if (!asset?.storagePath) continue;
    try {
      const file = workspace.mediaPath(asset.storagePath);
      if (fs.existsSync(file)) out[item.ref] = file;
    } catch { /* an invalid stored path is ignored */ }
  }
  return out;
}
