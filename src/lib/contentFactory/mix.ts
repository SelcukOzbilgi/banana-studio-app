/** Fork: Content Factory sound (step 5) and clip trims (step 4) — client types and
 * pure helpers. Mirrors desktop/server/contentFactory/av/mix.mjs; the server
 * validates every change. Nothing here costs money: a track plays the user's
 * own file from the library or, without one, the sound generated for it on
 * Wiro (a paid production item, audio:<trackId>, approved through the cart).
 * Pure module (erasable TypeScript only): tests import it. */

export type TrackRole = 'narration' | 'sfx' | 'music';
export interface TrackSource { storagePath: string; name: string; url: string | null; missing: boolean }
export interface TrackSettings {
  source: TrackSource | null;
  enabled: boolean;
  /** 1 = 0 dB, up to 3.98. */
  gain: number;
  /** Music/sfx only: dip under the narration. */
  duck: boolean;
  duckLevel: number;
  /** Seconds from the scene start (music: from the video start). */
  offsetSec: number;
  durationSec: number | null;
  mediaStartSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  loop: boolean;
}
/** The track's selected generated sound (plays when no library file is picked). */
export interface GeneratedSound { storagePath: string; n: number; url: string | null }
export interface MixTrack { id: string; role: TrackRole; sceneId: string | null; lang: 'tr' | 'en' | null; text: string | null; name: string | null; settings: TrackSettings;
  generated?: GeneratedSound | null; /** Production item of this track (audio:<id>). */ itemId?: string }
export interface ClipTrim { inSec: number; outSec: number | null }
export interface LibraryFile { storagePath: string; name: string; bytes: number; modifiedAt: number; url: string | null }
export interface MixView {
  projectId: string;
  revision: number;
  language: 'tr' | 'en';
  tracks: MixTrack[];
  clips: Record<string, ClipTrim>;
  library: { prefix: string; folder: string; files: LibraryFile[] };
  /** Narrator voice for new Eleven v4 runs, and the voices Wiro offers. */
  voice?: string;
  voices?: string[];
  generation: { available: boolean; code?: string; reason: { tr: string; en: string } };
}
export type SettingsPatch = Partial<Omit<TrackSettings, 'source'>>;
export type MixChange =
  | { op: 'clip'; sceneId: string; inSec: number; outSec: number | null }
  | { op: 'clearClip'; sceneId: string }
  | { op: 'track'; trackId: string; settings: SettingsPatch }
  | { op: 'source'; trackId: string; storagePath: string; name?: string }
  | { op: 'clearSource'; trackId: string }
  | { op: 'voice'; voice: string };

export const AUDIO_ACCEPT = '.mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/mp4';
const AUDIO_EXT = /\.(mp3|wav|m4a)$/i;
export const LIBRARY_MAX_BYTES = 200 * 1024 * 1024;
export const PLAYBACK_RATE: readonly [number, number] = [0.25, 4];
const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** A safe library file name for an upload (keeps the extension, no folders, no dot files). */
export function libraryFileName(name: string, now: number): string | null {
  const match = AUDIO_EXT.exec(name);
  if (!match) return null;
  const stem = name.slice(0, match.index).replace(/ı/g, 'i').replace(/İ/g, 'I').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^[-_.]+|[-_.]+$/g, '').slice(0, 60) || 'audio';
  return `${stem}-${now.toString(36)}${match[0].toLowerCase()}`;
}

/** Same rule as the server (clipTiming): [in, out] fills the scene; a different length changes the speed. */
export function clipTiming(trim: ClipTrim | null | undefined, sceneDurationSec: number, clipDurationSec: number | null = null): { mediaStartSec: number; playbackRate: number; outSec: number } {
  const scene = Number.isFinite(sceneDurationSec) && sceneDurationSec > 0 ? sceneDurationSec : 1;
  const inSec = trim && Number.isFinite(trim.inSec) && trim.inSec >= 0 ? trim.inSec : 0;
  let outSec = trim && trim.outSec != null && Number.isFinite(trim.outSec) && trim.outSec > inSec ? trim.outSec : null;
  if (clipDurationSec && outSec !== null) outSec = Math.min(outSec, clipDurationSec);
  const rate = outSec === null ? 1 : Math.min(PLAYBACK_RATE[1], Math.max(PLAYBACK_RATE[0], (outSec - inSec) / scene));
  return { mediaStartSec: round3(inSec), playbackRate: round3(rate), outSec: round3(inSec + scene * rate) };
}

/** Why a trim cannot be saved (null = fine). */
export function trimProblem(inSec: number, outSec: number | null, clipSeconds: number | null): 'order' | 'range' | null {
  if (!Number.isFinite(inSec) || inSec < 0 || (clipSeconds != null && inSec >= clipSeconds)) return 'range';
  if (outSec === null) return null;
  if (!Number.isFinite(outSec) || (clipSeconds != null && outSec > clipSeconds + 1e-6)) return 'range';
  return outSec <= inSec + 0.05 ? 'order' : null;
}

export const tracksOfRole = (view: MixView | null, role: TrackRole): MixTrack[] => (view?.tracks ?? []).filter(track => track.role === role);

/** Tracks with a usable file out of all tracks (rail and header). */
export function soundProgress(view: MixView | null): { ready: number; total: number } {
  const tracks = view?.tracks ?? [];
  return { ready: tracks.filter(track => track.settings.enabled && ((track.settings.source && !track.settings.source.missing) || track.generated)).length, total: tracks.length };
}

/** Changes whenever something that is heard or a trim changes: the animatic recomposes on it. */
export const mixKey = (view: MixView | null): string => (view ? `mix:${view.revision}` : 'mix:-');

/** Gain as decibels for the label (1 → 0 dB). */
export const gainDb = (gain: number): string => (gain <= 0 ? '−∞ dB' : `${(20 * Math.log10(gain)).toFixed(1).replace('-', '−')} dB`);
