// Fork: Content Factory sound (step 5) and clip trims (step 4), pure.
//
// A track plays either a file the user brings (uploaded into the library or
// picked from it) or the sound generated for it on Wiro (generate/: one paid
// item per track, audio:<trackId>). A picked library file wins; without one the
// track's selected generated sound plays. Nothing here costs money. One project
// keeps its mix on its record under `mix` (next to `planState` and `production`):
//
//   mix   = { version, revision, clips: { [sceneId]: Trim }, tracks: { [trackId]: Track }, voice }
//   voice = the episode's narrator voice for new Eleven v4 runs (av/audio.mjs TTS_VOICES)
//   Trim  = { inSec, outSec|null }               part of the clip that fills the scene
//   Track = { source: { storagePath, name } | null, enabled, gain, duck, duckLevel,
//             offsetSec, durationSec|null, mediaStartSec, fadeInSec, fadeOutSec, loop }
//
// Track ids come from the plan (mixSlots): vo-<scene> per narration line,
// sfx-<scene>-<n> per sound cue, music for the bed. They map 1:1 onto the
// HyperFrames timeline audio[] entries (hyperframes/timeline.mjs).

import { DEFAULT_VOICE, isVoice } from './audio.mjs';

export const MIX_VERSION = 1;
export const TRACK_ROLES = Object.freeze(['narration', 'sfx', 'music']);
// The app's local media server plays these three (desktop/server/http.mjs); others would download, not play.
export const AUDIO_FILE = /\.(mp3|wav|m4a)$/i;
/** Defaults per role, the same mix planTimeline.mjs used (music 0.8 and ducked under the voice, sfx 0.9). */
export const ROLE_DEFAULTS = Object.freeze({
  narration: Object.freeze({ gain: 1, duck: false, duckLevel: 0.35, fadeInSec: 0, fadeOutSec: 0, loop: false }),
  sfx: Object.freeze({ gain: 0.9, duck: false, duckLevel: 0.35, fadeInSec: 0, fadeOutSec: 0, loop: false }),
  music: Object.freeze({ gain: 0.8, duck: true, duckLevel: 0.35, fadeInSec: 0, fadeOutSec: 1, loop: true }),
});
export const LIMITS = Object.freeze({ gain: 3.98, fadeSec: 30, offsetSec: 600, mediaStartSec: 600, durationSec: 600, playbackRate: [0.25, 4] });

export class MixError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const round3 = value => Math.round(value * 1000) / 1000;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const timelineId = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30);

export const emptyMix = () => ({ version: MIX_VERSION, revision: 0, clips: {}, tracks: {}, voice: DEFAULT_VOICE });
export function normalizeMix(value) {
  if (!isObject(value) || value.version !== MIX_VERSION) return emptyMix();
  return {
    version: MIX_VERSION,
    revision: Number.isSafeInteger(value.revision) ? value.revision : 0,
    clips: isObject(value.clips) ? value.clips : {},
    tracks: isObject(value.tracks) ? value.tracks : {},
    voice: isVoice(value.voice) ? value.voice : DEFAULT_VOICE,
  };
}

/**
 * Every track the plan asks for, in timeline order: one narration line per
 * scene that has one (in the plan's language), one per sound cue, one music bed.
 */
export function mixSlots(plan) {
  const scenes = Array.isArray(plan?.scenes) ? plan.scenes : [];
  const lang = plan?.language === 'en' ? 'en' : 'tr';
  const out = [];
  for (const scene of scenes) {
    const sceneId = typeof scene?.id === 'string' ? scene.id : null;
    const ref = timelineId(sceneId);
    if (!sceneId || !ref) continue;
    if (typeof scene.narration === 'string' && scene.narration.trim()) out.push({ id: `vo-${ref}`, role: 'narration', sceneId, lang, text: scene.narration.trim(), name: null });
    (Array.isArray(scene.sfx) ? scene.sfx : []).filter(name => typeof name === 'string' && name).forEach((name, n) => {
      out.push({ id: `sfx-${ref}-${n + 1}`, role: 'sfx', sceneId, lang: null, text: name, name });
    });
  }
  const style = typeof plan?.audio?.musicStyle === 'string' ? plan.audio.musicStyle.trim() : '';
  out.push({ id: 'music', role: 'music', sceneId: null, lang: null, text: style || null, name: null });
  return out;
}

/** The settings of a track with the role's defaults filled in. */
export function trackSettings(slot, saved) {
  const base = ROLE_DEFAULTS[slot.role];
  const value = isObject(saved) ? saved : {};
  const pick = (key, ok, fallback) => (ok(value[key]) ? value[key] : fallback);
  return {
    source: isObject(value.source) && typeof value.source.storagePath === 'string' ? { storagePath: value.source.storagePath, name: String(value.source.name ?? '') } : null,
    enabled: value.enabled !== false,
    gain: pick('gain', v => finite(v) && v >= 0 && v <= LIMITS.gain, base.gain),
    duck: slot.role === 'narration' ? false : pick('duck', v => typeof v === 'boolean', base.duck),
    duckLevel: pick('duckLevel', v => finite(v) && v >= 0 && v <= 1, base.duckLevel),
    offsetSec: pick('offsetSec', v => finite(v) && Math.abs(v) <= LIMITS.offsetSec, 0),
    durationSec: pick('durationSec', v => finite(v) && v > 0 && v <= LIMITS.durationSec, null),
    mediaStartSec: pick('mediaStartSec', v => finite(v) && v >= 0 && v <= LIMITS.mediaStartSec, 0),
    fadeInSec: pick('fadeInSec', v => finite(v) && v >= 0 && v <= LIMITS.fadeSec, base.fadeInSec),
    fadeOutSec: pick('fadeOutSec', v => finite(v) && v >= 0 && v <= LIMITS.fadeSec, base.fadeOutSec),
    loop: pick('loop', v => typeof v === 'boolean', base.loop),
  };
}

const SETTING_KEYS = ['enabled', 'gain', 'duck', 'duckLevel', 'offsetSec', 'durationSec', 'mediaStartSec', 'fadeInSec', 'fadeOutSec', 'loop'];

/** Checks one settings patch; returns the cleaned patch or throws MixError('invalid_setting'). */
function cleanSettings(role, patch) {
  if (!isObject(patch)) throw new MixError('invalid_setting');
  const out = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!SETTING_KEYS.includes(key)) throw new MixError('invalid_setting');
    const number = (min, max) => { if (!finite(value) || value < min || value > max) throw new MixError('invalid_setting'); return round3(value); };
    switch (key) {
      case 'enabled': case 'loop': if (typeof value !== 'boolean') throw new MixError('invalid_setting'); out[key] = value; break;
      case 'duck': if (typeof value !== 'boolean' || (role === 'narration' && value)) throw new MixError('invalid_setting'); out[key] = value; break;
      case 'gain': out[key] = number(0, LIMITS.gain); break;
      case 'duckLevel': out[key] = number(0, 1); break;
      case 'offsetSec': out[key] = number(-LIMITS.offsetSec, LIMITS.offsetSec); break;
      case 'durationSec': if (value === null) out[key] = null; else { out[key] = number(0.05, LIMITS.durationSec); } break;
      case 'mediaStartSec': out[key] = number(0, LIMITS.mediaStartSec); break;
      default: out[key] = number(0, LIMITS.fadeSec);
    }
  }
  return out;
}

/**
 * One change to the mix. Returns a new mix (revision + 1). Throws MixError.
 *   { op: 'clip', sceneId, inSec, outSec|null }      trim of a video scene's clip
 *   { op: 'clearClip', sceneId }
 *   { op: 'track', trackId, settings }                volume, ducking, timing, fades
 *   { op: 'source', trackId, storagePath, name }      a library file for the track
 *   { op: 'clearSource', trackId }                    back to the generated sound (if any)
 *   { op: 'voice', voice }                            narrator voice for new narration runs
 * `isLibraryFile(storagePath)` says whether a path is an audio file in the library.
 */
export function applyMixChange(current, plan, change, { isLibraryFile = () => false } = {}) {
  const mix = normalizeMix(current);
  const next = { ...mix, clips: { ...mix.clips }, tracks: { ...mix.tracks }, revision: mix.revision + 1 };
  if (!isObject(change)) throw new MixError('invalid');
  if (change.op === 'voice') {
    if (!isVoice(change.voice)) throw new MixError('invalid_voice');
    next.voice = change.voice;
    return next;
  }
  if (change.op === 'clip' || change.op === 'clearClip') {
    const scene = (plan?.scenes ?? []).find(s => s?.id === change.sceneId);
    if (!scene || scene.kind !== 'video') throw new MixError('not_video_scene', 409);
    if (change.op === 'clearClip') { delete next.clips[scene.id]; return next; }
    const inSec = change.inSec, outSec = change.outSec ?? null;
    if (!finite(inSec) || inSec < 0 || inSec > LIMITS.mediaStartSec) throw new MixError('invalid_trim');
    if (outSec !== null && (!finite(outSec) || outSec <= inSec + 0.05 || outSec > LIMITS.mediaStartSec)) throw new MixError('invalid_trim');
    next.clips[scene.id] = { inSec: round3(inSec), outSec: outSec === null ? null : round3(outSec) };
    return next;
  }
  const slot = mixSlots(plan).find(s => s.id === change.trackId);
  if (!slot) throw new MixError('unknown_track', 404);
  const saved = isObject(next.tracks[slot.id]) ? next.tracks[slot.id] : {};
  if (change.op === 'track') { next.tracks[slot.id] = { ...saved, ...cleanSettings(slot.role, change.settings) }; return next; }
  if (change.op === 'source') {
    if (typeof change.storagePath !== 'string' || !AUDIO_FILE.test(change.storagePath) || !isLibraryFile(change.storagePath)) throw new MixError('invalid_source');
    const name = typeof change.name === 'string' && change.name.trim() ? change.name.trim().slice(0, 120) : change.storagePath.split('/').at(-1);
    next.tracks[slot.id] = { ...saved, source: { storagePath: change.storagePath, name } };
    return next;
  }
  if (change.op === 'clearSource') { next.tracks[slot.id] = { ...saved, source: null }; return next; }
  throw new MixError('invalid');
}

/**
 * Which part of the clip plays in the scene. The trim [in, out] fills the
 * scene exactly; a trim longer or shorter than the scene changes the speed
 * (playbackRate, kept within 0.25×..4×). No `out` means "from in, at 1×".
 */
export function clipTiming(trim, sceneDurationSec, clipDurationSec = null) {
  const scene = finite(sceneDurationSec) && sceneDurationSec > 0 ? sceneDurationSec : 1;
  const inSec = isObject(trim) && finite(trim.inSec) && trim.inSec >= 0 ? trim.inSec : 0;
  let outSec = isObject(trim) && finite(trim.outSec) && trim.outSec > inSec ? trim.outSec : null;
  if (finite(clipDurationSec) && clipDurationSec > 0 && outSec !== null) outSec = Math.min(outSec, clipDurationSec);
  const [min, max] = LIMITS.playbackRate;
  const rate = outSec === null ? 1 : Math.min(max, Math.max(min, (outSec - inSec) / scene));
  return { mediaStartSec: round3(inSec), playbackRate: round3(rate), outSec: round3(inSec + scene * rate) };
}

/**
 * Timeline audio[] for the montage/preview. `scenes` gives each plan scene's
 * start and length on the timeline; `fileOf(storagePath)` returns the absolute
 * file (or null when it is missing). `generated` maps a track id to the storage
 * key of its selected generated sound, used when no library file is picked.
 * Tracks without a file are skipped and listed in `missing`.
 */
export function audioTracks(plan, mix, { scenes, totalSec, fileOf, generated = {} }) {
  const state = normalizeMix(mix);
  const tracks = [], missing = [];
  const total = finite(totalSec) && totalSec > 0 ? totalSec : 0;
  for (const slot of mixSlots(plan)) {
    const settings = trackSettings(slot, state.tracks[slot.id]);
    if (!settings.enabled) continue;
    // A picked library file wins; a missing one falls back to the generated sound.
    const file = (settings.source ? fileOf(settings.source.storagePath) : null) ?? (generated[slot.id] ? fileOf(generated[slot.id]) : null);
    if (!file) { missing.push(slot.id); continue; }
    const scene = slot.sceneId ? scenes[slot.sceneId] : null;
    if (slot.sceneId && !scene) continue;
    const startSec = round3(Math.max(0, (scene?.startSec ?? 0) + settings.offsetSec));
    if (total && startSec >= total) continue;
    // Narration needs a length (the music ducks under it): the scene's rest unless set.
    let durationSec = settings.durationSec ?? (slot.role === 'narration' ? Math.max(0.05, scene.startSec + scene.durationSec - startSec) : null);
    if (durationSec !== null && total) durationSec = round3(Math.min(durationSec, total - startSec));
    tracks.push({
      id: slot.id, role: slot.role, src: file, startSec,
      ...(durationSec !== null ? { durationSec } : {}),
      mediaStartSec: settings.mediaStartSec, gain: settings.gain, fadeInSec: settings.fadeInSec, fadeOutSec: settings.fadeOutSec, loop: settings.loop,
      ...(settings.duck ? { duck: { level: settings.duckLevel } } : {}),
    });
  }
  // Ducking needs a voice to duck under; without narration it is dropped (the timeline would warn).
  if (!tracks.some(track => track.role === 'narration')) for (const track of tracks) delete track.duck;
  return { tracks, missing };
}
