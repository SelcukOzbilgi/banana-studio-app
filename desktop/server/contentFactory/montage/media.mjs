// Fork: the media one montage uses, gathered into the episode's montage folder.
//
// compose.mjs only reads assets inside the roots it is given, so the selected
// still and clip of every scene (production core, gallery files under media/)
// are copied next to the composition once; a scene without a still gets a
// placeholder frame when placeholders are allowed (draft preview and draft
// render). Disk layout, inside the app data folder:
//   <dataDir>/content-factory/montage/<projectId>/media/      stills, clips, placeholders
//   <dataDir>/content-factory/montage/<projectId>/preview/    composed in-panel preview
//   <dataDir>/content-factory/montage/<projectId>/timeline/   composed project the renders use
//   <dataDir>/content-factory/montage/<projectId>/studio/     copy opened in HyperFrames Studio
//   <dataDir>/content-factory/montage/<projectId>/export/     composed for "export the project folder"
//   <dataDir>/content-factory/montage/<projectId>/renders/    MP4s

import fs from 'node:fs';
import path from 'node:path';
import { isCurrent, normalizeProduction, selectedAttempt } from '../generate/model.mjs';
import { gradientPng, placeholderColors, PLACEHOLDER_SIZE } from '../previewDraft.mjs';

const STILL = /\.(png|jpe?g|webp)$/i;
const CLIP = /\.(mp4|webm|mov|m4v)$/i;
const AUDIO = /\.(mp3|wav|m4a)$/i;
const safeName = value => String(value).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'project';

export const montageDir = (dataDir, projectId) => path.join(dataDir, 'content-factory', 'montage', safeName(projectId));

/** Selected still / clip of each plan scene: { [sceneId]: { still?: {file, storagePath}, video?: {file, storagePath} } } (existing files only). */
export function selectedSceneMedia(workspace, project) {
  const production = normalizeProduction(project?.production);
  const out = {};
  for (const item of Object.values(production.items)) {
    if (item?.kind !== 'still' && item?.kind !== 'video') continue;
    // A result made for an older plan is not this plan's media (the scene id may mean another scene now).
    if (!isCurrent(selectedAttempt(item), project?.planState?.generation ?? null)) continue;
    const storagePath = selectedAttempt(item)?.asset?.storagePath;
    if (!storagePath) continue;
    let file;
    try { file = workspace.mediaPath(storagePath); } catch { continue; }
    if (!fs.existsSync(file) || !(item.kind === 'still' ? STILL : CLIP).test(file)) continue;
    const seconds = selectedAttempt(item)?.seconds;
    (out[item.ref] ??= {})[item.kind] = { file, storagePath, ...(item.kind === 'video' && Number.isFinite(seconds) && seconds > 0 ? { seconds } : {}) };
  }
  return out;
}

function copyIfChanged(from, to, fsImpl) {
  try {
    const a = fsImpl.statSync(from), b = fsImpl.statSync(to);
    if (a.size === b.size && b.mtimeMs >= a.mtimeMs) return;
  } catch { /* missing target */ }
  fsImpl.copyFileSync(from, to);
}

/**
 * Copies the episode's media into the montage folder.
 * `audioSources`: storage keys of the Ses step's library files (av/mix.mjs); each is copied in as audio-<name>.
 * @returns {{ base: string, mediaDir: string, media: Record<string, {still?: string, video?: string, clipSec?: number, placeholder?: boolean}>, missing: string[], thumbs: Record<string, string>, audioFiles: Record<string, string> }}
 *   missing: scenes that would play without a picture of their own (no still, no clip).
 */
export function gatherMedia({ workspace, project, dataDir, placeholders = true, audioSources = [], fs: fsImpl = fs }) {
  const plan = project.planState.plan;
  const base = montageDir(dataDir, project.id);
  const mediaDir = path.join(base, 'media');
  fsImpl.mkdirSync(mediaDir, { recursive: true });
  const selected = selectedSceneMedia(workspace, project);
  const media = {}, missing = [], thumbs = {}, keep = new Set();
  const [width, height] = PLACEHOLDER_SIZE[plan.aspectRatio] ?? PLACEHOLDER_SIZE['9:16'];
  plan.scenes.forEach((scene, i) => {
    const id = scene?.id;
    if (typeof id !== 'string') return;
    const found = selected[id] ?? {};
    const entry = {};
    if (found.still) {
      const to = path.join(mediaDir, `${safeName(id)}${path.extname(found.still.file).toLowerCase()}`);
      copyIfChanged(found.still.file, to, fsImpl); keep.add(path.basename(to));
      entry.still = to;
      try { thumbs[id] = workspace.mediaUrl(found.still.storagePath); } catch { /* no thumb */ }
    }
    if (found.video && scene.kind === 'video') {
      const to = path.join(mediaDir, `${safeName(id)}-clip${path.extname(found.video.file).toLowerCase()}`);
      copyIfChanged(found.video.file, to, fsImpl); keep.add(path.basename(to));
      entry.video = to;
      if (found.video.seconds) entry.clipSec = found.video.seconds;
    }
    if (!entry.still && !entry.video) {
      missing.push(id);
      if (placeholders) {
        const to = path.join(mediaDir, `${safeName(id)}-placeholder.png`);
        if (!fsImpl.existsSync(to)) fsImpl.writeFileSync(to, gradientPng({ width, height, ...placeholderColors(plan, scene ?? {}, i) }));
        keep.add(path.basename(to));
        entry.still = to; entry.placeholder = true;
      }
    }
    media[id] = entry;
  });
  // Sound files picked in the Ses step (free, user-supplied).
  const audioFiles = {};
  for (const storagePath of new Set(audioSources)) {
    if (typeof storagePath !== 'string' || !AUDIO.test(storagePath)) continue;
    let from;
    try { from = workspace.mediaPath(storagePath); } catch { continue; }
    if (!fsImpl.existsSync(from)) continue;
    const to = path.join(mediaDir, `audio-${safeName(storagePath.split('/').at(-1).replace(/\.[^.]+$/, ''))}${path.extname(storagePath).toLowerCase()}`);
    copyIfChanged(from, to, fsImpl); keep.add(path.basename(to));
    audioFiles[storagePath] = to;
  }
  // Files of scenes that left the plan (or replaced stills with another extension) go.
  for (const name of fsImpl.readdirSync(mediaDir)) if (!keep.has(name)) fsImpl.rmSync(path.join(mediaDir, name), { force: true });
  return { base, mediaDir, media, missing, thumbs, audioFiles };
}
