// Fork: "preview draft" for the Content Factory panel.
//
// Builds a HyperFrames project from the saved plan with placeholder frames,
// so the montage can be watched before any image exists. No AI or image
// generation: every frame is a small gradient PNG encoded here (zlib only),
// coloured by the scene's character; the beat text is drawn over it as a
// text layer of the composition (real font, Turkish glyphs).
//
// Disk layout (inside the app data folder, never the repo):
//   <dataDir>/content-factory/previews/<projectId>/frames/<sceneId>.png
//   <dataDir>/content-factory/previews/<projectId>/draft/   (composed project)

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { composeProject } from './hyperframes/compose.mjs';
import { planToTimeline } from './planTimeline.mjs';
import { audioTracks, clipTiming, mixSlots } from './av/mix.mjs';

export const PLACEHOLDER_SIZE = Object.freeze({ '9:16': [270, 480], '16:9': [480, 270], '1:1': [360, 360], '4:5': [360, 450] });
const PALETTE = ['#2fe6d8', '#ff7a1a', '#b48cff', '#ffd23f', '#ff4d6d', '#4dabf7'];
const HEX = /^#[0-9a-fA-F]{6}$/;
const STILL_EXT = /\.(png|jpe?g|webp)$/i;
const CLIP_EXT = /\.(mp4|webm|mov|m4v)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;

/** Puts a generated file into the asset folder: a hard link when the disk allows it, else a copy. */
function place(fsImpl, from, to) {
  fsImpl.rmSync(to, { force: true });
  try { fsImpl.linkSync(from, to); } catch { fsImpl.copyFileSync(from, to); }
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/**
 * Vertical gradient PNG (RGB, 8 bit): `top` colour fading to `bottom`, with a
 * soft lighter band at `bandAt` (0..1) so consecutive frames look different.
 */
export function gradientPng({ width, height, top, bottom, bandAt = 0.5 }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 4096 || height > 4096) throw new Error('Invalid placeholder size.');
  const a = rgb(top), b = rgb(bottom);
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const t = height === 1 ? 0 : y / (height - 1);
    const band = Math.max(0, 1 - Math.abs(t - bandAt) * 6) * 0.22;
    const [r, g, bl] = mix(mix(a, b, t), [255, 255, 255], band);
    const row = y * stride;
    raw[row] = 0; // filter: none
    for (let x = 0; x < width; x++) { const o = row + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = bl; }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Placeholder colours for scene `index`: its first character's signature colour, else a palette colour. */
export function placeholderColors(plan, scene, index) {
  const byId = new Map((plan.characters ?? []).map(c => [c.id, c.signatureColor]));
  // Rotate through the scene's characters so a run of two-fighter scenes alternates colours.
  const colors = (scene.characterIds ?? []).map(id => byId.get(id)).filter(c => typeof c === 'string' && HEX.test(c));
  const accent = colors.length ? colors[index % colors.length] : PALETTE[index % PALETTE.length];
  const dark = '#0b0d14';
  return { top: `#${mix(rgb(accent), rgb(dark), 0.35).map(v => v.toString(16).padStart(2, '0')).join('')}`, bottom: dark, bandAt: 0.3 + ((index * 0.17) % 0.4) };
}

/** Folder names come from the project id (already ^[A-Za-z0-9_-]{1,80}$); scene files from timeline-safe ids. */
const safeName = value => String(value).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'project';

/**
 * Compose the draft preview for one project and register it.
 * @param {{ project: { id: string, planState?: { plan?: any, planRevision?: number } }, dataDir: string,
 *   runtimeScriptPath: string|null, previews: { register(runId: string, dir: string): string }, fs?: typeof fs }} options
 * @returns {{ url: string, runId: string, durationSec: number, sceneCount: number, warnings: object[], cues: object[] }}
 */
export function composePreviewDraft({ project, dataDir, runtimeScriptPath, previews, stills = {}, clips = {}, mix = null, audioFileOf = () => null, generatedAudio = {}, fs: fsImpl = fs }) {
  const plan = project?.planState?.plan;
  if (!plan || !Array.isArray(plan.scenes) || !plan.scenes.length) throw Object.assign(new Error('No plan to preview.'), { code: 'no_plan' });
  if (!runtimeScriptPath || !fsImpl.existsSync(runtimeScriptPath)) throw Object.assign(new Error('The HyperFrames runtime is not installed.'), { code: 'runtime_missing' });
  const root = path.join(dataDir, 'content-factory', 'previews');
  const base = path.join(root, safeName(project.id));
  const framesDir = path.join(base, 'frames');
  fsImpl.rmSync(framesDir, { recursive: true, force: true });
  fsImpl.mkdirSync(framesDir, { recursive: true });
  const [width, height] = PLACEHOLDER_SIZE[plan.aspectRatio] ?? PLACEHOLDER_SIZE['9:16'];
  const media = {};
  let realCount = 0, clipCount = 0;
  plan.scenes.forEach((scene, i) => {
    const key = typeof scene?.id === 'string' ? scene.id : `s${i + 1}`;
    // A generated still (production core) replaces the placeholder; it is copied in, so the frame folder stays the only asset root.
    const real = typeof stills[key] === 'string' && STILL_EXT.test(stills[key]) && fsImpl.existsSync(stills[key]) ? stills[key] : null;
    const file = path.join(framesDir, `${String(i + 1).padStart(2, '0')}${real ? path.extname(real).toLowerCase() : '.png'}`);
    if (real) fsImpl.copyFileSync(real, file);
    else fsImpl.writeFileSync(file, gradientPng({ width, height, ...placeholderColors(plan, scene ?? {}, i) }));
    media[key] = { still: file };
    if (real) realCount += 1;
    // A generated clip of a video scene plays instead of its still, trimmed as set in the Video step.
    const clip = scene?.kind === 'video' && clips[key] && typeof clips[key].file === 'string' && CLIP_EXT.test(clips[key].file) && fsImpl.existsSync(clips[key].file) ? clips[key] : null;
    if (clip) {
      const target = path.join(framesDir, `${String(i + 1).padStart(2, '0')}-clip${path.extname(clip.file).toLowerCase()}`);
      place(fsImpl, clip.file, target);
      const timing = clipTiming(mix?.clips?.[key] ?? null, Number(scene.durationSec), clip.seconds ?? null);
      media[key] = { still: file, video: target, mediaStartSec: timing.mediaStartSec, playbackRate: timing.playbackRate };
      clipCount += 1;
    }
  });
  const { timeline: drafted, warnings, cues } = planToTimeline(plan, { media, beatLabels: true });
  // Sound from the Ses step: every enabled track with a library file, copied next to the frames.
  const starts = {};
  plan.scenes.forEach((scene, i) => { const s = drafted.scenes[i]; if (s && typeof scene?.id === 'string') starts[scene.id] = { startSec: s.startSec, durationSec: s.durationSec }; });
  const sound = audioTracks(plan, mix, {
    scenes: starts, totalSec: drafted.durationSec, generated: generatedAudio,
    fileOf: storagePath => {
      const from = audioFileOf(storagePath);
      if (!from || !AUDIO_EXT.test(from) || !fsImpl.existsSync(from)) return null;
      const target = path.join(framesDir, `audio-${String(storagePath).split('/').at(-1).replace(/[^A-Za-z0-9._-]/g, '_').slice(-80)}`);
      if (!fsImpl.existsSync(target)) place(fsImpl, from, target);
      return target;
    },
  });
  const timeline = sound.tracks.length ? { ...drafted, audio: sound.tracks } : drafted;
  // A sound cue with its own file is heard, so it is no longer listed as a cue.
  const voicedIds = new Set(sound.tracks.map(track => track.id));
  const voiced = new Set(mixSlots(plan).filter(slot => slot.role === 'sfx' && voicedIds.has(slot.id)).map(slot => `${slot.sceneId}|${slot.name}`));
  const heard = cues.filter(cue => !(cue.kind === 'sfx' && voiced.has(`${cue.sceneId}|${cue.name}`)));
  const composed = composeProject(timeline, { root, projectDir: path.join(base, 'draft'), assetRoots: [framesDir], runtimeScriptPath, title: plan.episode?.title || 'Content Factory', fs: fsImpl });
  const runId = `draft-${safeName(project.id)}`.slice(0, 64);
  const url = previews.register(runId, composed.projectDir);
  // Placeholders stand in for every image, so "no image yet" is expected here, not a warning.
  return { url, runId, stillCount: realCount, clipCount, audioCount: sound.tracks.length, durationSec: composed.timeline.durationSec, sceneCount: composed.timeline.scenes.length, warnings: warnings.filter(w => w.code !== 'no_media' && w.code !== 'video_as_still'), cues: heard };
}
