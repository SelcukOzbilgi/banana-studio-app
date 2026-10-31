/** Fork: placeholder scenes for the persistent preview and the scene strip
 * before a plan exists. Uses the format's beats stretched to the chosen length,
 * or even 2.5 s scenes in free mode. Pure. */
import { estimateSceneCount, type FormatCard, type LocalizedText } from './formats.ts';

export interface PreviewScene {
  index: number;
  start: number;
  end: number;
  video: boolean;
  label: LocalizedText | null;
  overlay: string | null;
}

const round = (value: number) => Math.round(value * 100) / 100;

export function previewScenes(format: FormatCard | null | undefined, durationSec: number): PreviewScene[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return [];
  if (format && format.beats.length) {
    const scale = durationSec / format.totalSeconds;
    return format.beats.map((beat, index) => ({
      index, start: round(beat.start * scale), end: index === format.beats.length - 1 ? durationSec : round(beat.end * scale),
      video: beat.video, label: beat.label, overlay: placeholderOverlay(beat.overlay ?? null),
    }));
  }
  const count = estimateSceneCount(durationSec, null), length = durationSec / count;
  return Array.from({ length: count }, (_, index) => ({
    index, start: round(index * length), end: index === count - 1 ? durationSec : round((index + 1) * length),
    video: false, label: null, overlay: null,
  }));
}

/** On-screen text before a plan exists: the format's `{hookText}` and `{A.name}`
 * placeholders become short stand-ins instead of showing raw braces. */
export function placeholderOverlay(text: string | null): string | null {
  if (!text) return null;
  return text.replace(/\{hookText\}/g, 'HOOK').replace(/\{([A-Z])\.(name|power)\}/g, (_, side: string) => side);
}

/** The scene playing at time `t` (seconds); the last scene owns the end point. */
export function sceneIndexAt(scenes: readonly PreviewScene[], t: number): number {
  if (!scenes.length) return -1;
  if (t <= 0) return 0;
  const index = scenes.findIndex(scene => t >= scene.start && t < scene.end);
  return index === -1 ? scenes.length - 1 : index;
}
