// Timeline input for the HyperFrames montage.
//
// A small, plan-independent description of one finished video: the scenes on
// screen, the text over them and the audio under them. An integrator maps the
// Content Factory plan onto this; compose.mjs turns it into a HyperFrames
// project and render.mjs renders that project.
//
// Shape (all times in seconds, absolute from the start of the video):
//
// {
//   version: 1,
//   fps: 30,                                  // integer 1..120
//   width: 1080, height: 1920,                // even integers 16..4096 …
//   aspect: '9:16',                           // … or an aspect (sizes in ASPECT_SIZES)
//   durationSec: 30,                          // optional; defaults to the last scene/text end
//   background: '#000000',                    // optional hex colour behind the scenes
//   lang: 'tr',                               // optional, written to <html lang>
//   scenes: [{
//     id: 's01',                              // ^[a-z0-9][a-z0-9_-]{0,39}$, unique
//     kind: 'still' | 'video',
//     src: '/abs/path/frame.png',             // absolute; compose checks it is inside the root
//     startSec: 0, durationSec: 2.5,          // scenes may not overlap
//     motion: 'ken-burns-in',                 // MOTION_NAMES; default still → ken-burns-in, video → none
//     transition: 'cut',                      // incoming transition, TRANSITION_NAMES; default cut
//     fit: 'cover' | 'contain',               // default cover
//     mediaStartSec: 0,                       // video only: trim into the source
//     playbackRate: 1,                        // video only: 0.1..10
//     keepAudio: false,                       // video only: keep the clip's own sound
//     caption: 'AVRUPA mı ASYA mı?' | { text, style, position, color, accentWords, accentColor, offsetSec, durationSec },
//     subtitle: 'Boğaz’da bu akşam…' | { …same fields… },
//   }],
//   texts: [{ id, text, startSec, durationSec, style, position, color, accentWords, accentColor }],
//   audio: [{
//     id: 'music', role: 'narration' | 'sfx' | 'music',
//     src: '/abs/path/track.mp3', startSec: 0,
//     durationSec,                            // optional; defaults to the rest of the video
//     mediaStartSec: 0, gain: 1,              // gain 0..3.98 (1 = 0 dB)
//     fadeInSec: 0, fadeOutSec: 0, loop: false,
//     duck: true | { level: 0.35, attackSec: 0.15, releaseSec: 0.35 },  // music/sfx only: dip under narration
//   }],
//   fonts: [{ family: 'Duel Display', src: '/abs/path/font.woff2', weight: 900, style: 'normal' }],
//   textFont: 'Duel Display',                 // family used for captions; must be in fonts[] if given
// }
//
// validateTimeline() never throws: it returns { ok, errors, warnings, timeline }
// with defaults filled in. normalizeTimeline() throws a TimelineError instead.

import path from 'node:path';
import { MOTION_NAMES, MOTION_PRESETS, TEXT_POSITION_NAMES, TEXT_STYLE_NAMES, TEXT_STYLES, TRANSITION_NAMES } from './presets.mjs';

export const TIMELINE_VERSION = 1;
export const ASPECT_SIZES = Object.freeze({ '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080], '4:5': [1080, 1350] });
export const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const FONT_FAMILY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;
export const COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
export const STILL_EXTENSIONS = Object.freeze(['.png', '.jpg', '.jpeg', '.webp', '.avif']);
export const VIDEO_EXTENSIONS = Object.freeze(['.mp4', '.webm', '.mov', '.m4v']);
export const AUDIO_EXTENSIONS = Object.freeze(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac']);
export const FONT_EXTENSIONS = Object.freeze(['.woff2', '.woff', '.ttf', '.otf']);
export const AUDIO_ROLES = Object.freeze(['narration', 'sfx', 'music']);
export const MAX_DURATION_SEC = 600;
export const MAX_GAIN = 3.98;
export const LIMITS = Object.freeze({ scenes: 64, texts: 400, audio: 64, fonts: 8, textChars: 160 });
const EPS = 1e-6;

export class TimelineError extends Error {
  constructor(errors) {
    super(`Invalid timeline: ${errors.slice(0, 5).map(e => `${e.path}: ${e.message}`).join('; ')}${errors.length > 5 ? ` (+${errors.length - 5} more)` : ''}`);
    this.name = 'TimelineError'; this.code = 'invalid-timeline'; this.errors = errors;
  }
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = v => typeof v === 'number' && Number.isFinite(v);
const round = v => Math.round(v * 1e6) / 1e6;

function checker() {
  const errors = []; const warnings = [];
  return {
    errors, warnings,
    fail(at, message) { errors.push({ path: at, message }); },
    warn(at, message) { warnings.push({ path: at, message }); },
  };
}

function absolutePath(c, at, value, extensions) {
  if (typeof value !== 'string' || !value || value.length > 4096) return c.fail(at, 'must be a non-empty path string');
  if (value.includes('\0')) return c.fail(at, 'must not contain NUL');
  if (!path.isAbsolute(value)) return c.fail(at, 'must be an absolute path');
  const ext = path.extname(value).toLowerCase();
  if (extensions && !extensions.includes(ext)) return c.fail(at, `extension must be one of ${extensions.join(', ')}`);
  return path.normalize(value);
}

function number(c, at, value, { min = -Infinity, max = Infinity, fallback, integer = false, exclusiveMin = false } = {}) {
  if (value === undefined || value === null) {
    if (fallback === undefined) c.fail(at, 'is required');
    return fallback;
  }
  if (!finite(value)) { c.fail(at, 'must be a finite number'); return fallback; }
  if (integer && !Number.isInteger(value)) { c.fail(at, 'must be an integer'); return fallback; }
  if (exclusiveMin ? value <= min : value < min) { c.fail(at, `must be ${exclusiveMin ? '>' : '>='} ${min}`); return fallback; }
  if (value > max) { c.fail(at, `must be <= ${max}`); return fallback; }
  return value;
}

function oneOf(c, at, value, allowed, fallback) {
  if (value === undefined || value === null) return fallback;
  if (!allowed.includes(value)) { c.fail(at, `must be one of ${allowed.join(', ')}`); return fallback; }
  return value;
}

function color(c, at, value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string' || !COLOR_PATTERN.test(value)) { c.fail(at, 'must be a hex colour like #ffcc00'); return fallback; }
  return value.toLowerCase();
}

function text(c, at, value) {
  if (typeof value !== 'string' || !value.trim()) { c.fail(at, 'must be a non-empty string'); return ''; }
  if (value.length > LIMITS.textChars) { c.fail(at, `must be at most ${LIMITS.textChars} characters`); return ''; }
  // Control characters (other than newline) would break the layout or the HTML.
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(value)) { c.fail(at, 'must not contain control characters'); return ''; }
  return value.trim();
}

function textBlock(c, at, value, defaultStyle) {
  if (value === undefined || value === null) return null;
  const raw = typeof value === 'string' ? { text: value } : value;
  if (!isObject(raw)) { c.fail(at, 'must be a string or an object'); return null; }
  const style = oneOf(c, `${at}.style`, raw.style, TEXT_STYLE_NAMES, defaultStyle);
  const accentWords = raw.accentWords === undefined ? [] : raw.accentWords;
  if (!Array.isArray(accentWords) || accentWords.some(w => typeof w !== 'string' || !w.trim() || w.length > 40)) c.fail(`${at}.accentWords`, 'must be an array of short strings');
  return {
    text: text(c, `${at}.text`, raw.text),
    style,
    position: oneOf(c, `${at}.position`, raw.position, TEXT_POSITION_NAMES, TEXT_STYLES[style]?.defaultPosition ?? 'center'),
    color: color(c, `${at}.color`, raw.color, '#ffffff'),
    accentColor: color(c, `${at}.accentColor`, raw.accentColor, null),
    accentWords: Array.isArray(accentWords) ? accentWords.filter(w => typeof w === 'string').map(w => w.trim()) : [],
    offsetSec: number(c, `${at}.offsetSec`, raw.offsetSec, { min: 0, fallback: 0 }),
    durationSec: raw.durationSec === undefined ? null : number(c, `${at}.durationSec`, raw.durationSec, { min: 0, exclusiveMin: true, fallback: null }),
  };
}

function uniqueId(c, at, value, seen) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) { c.fail(at, 'must match ^[a-z0-9][a-z0-9_-]{0,39}$'); return null; }
  if (seen.has(value)) { c.fail(at, `duplicate id "${value}"`); return null; }
  seen.add(value); return value;
}

function list(c, at, value, max, { required = false } = {}) {
  if (value === undefined || value === null) { if (required) c.fail(at, 'is required'); return []; }
  if (!Array.isArray(value)) { c.fail(at, 'must be an array'); return []; }
  if (required && !value.length) c.fail(at, 'must not be empty');
  if (value.length > max) { c.fail(at, `must have at most ${max} entries`); return value.slice(0, max); }
  return value;
}

function size(c, input) {
  let width = input.width; let height = input.height;
  if (width === undefined && height === undefined && input.aspect !== undefined) {
    const known = ASPECT_SIZES[input.aspect];
    if (!known) { c.fail('aspect', `must be one of ${Object.keys(ASPECT_SIZES).join(', ')}`); return [1080, 1920]; }
    [width, height] = known;
  }
  width = number(c, 'width', width, { min: 16, max: 4096, integer: true, fallback: 1080 });
  height = number(c, 'height', height, { min: 16, max: 4096, integer: true, fallback: 1920 });
  if (width % 2 || height % 2) c.fail('width', 'width and height must be even (H.264 4:2:0)');
  if (input.aspect !== undefined && ASPECT_SIZES[input.aspect]) {
    const [aw, ah] = ASPECT_SIZES[input.aspect];
    if (Math.abs(width / height - aw / ah) > 0.01) c.fail('aspect', `does not match ${width}x${height}`);
  }
  return [width, height];
}

/** Merge [start, end) windows that touch or overlap. Input need not be sorted. */
export function mergeWindows(windows, joinGapSec = 0) {
  const sorted = windows.filter(w => w.end > w.start).map(w => ({ ...w })).sort((a, b) => a.start - b.start);
  const out = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && w.start <= last.end + joinGapSec) last.end = Math.max(last.end, w.end);
    else out.push({ start: w.start, end: w.end });
  }
  return out;
}

/**
 * Validate and normalize a timeline. Never throws.
 * @returns {{ ok: boolean, errors: {path:string,message:string}[], warnings: {path:string,message:string}[], timeline: object|null }}
 */
export function validateTimeline(input) {
  const c = checker();
  if (!isObject(input)) { c.fail('', 'timeline must be an object'); return { ok: false, errors: c.errors, warnings: c.warnings, timeline: null }; }
  const version = input.version === undefined ? TIMELINE_VERSION : input.version;
  if (version !== TIMELINE_VERSION) c.fail('version', `must be ${TIMELINE_VERSION}`);
  const fps = number(c, 'fps', input.fps, { min: 1, max: 120, integer: true, fallback: 30 });
  const [width, height] = size(c, input);
  const background = color(c, 'background', input.background, '#000000');
  const lang = input.lang === undefined ? 'tr' : (typeof input.lang === 'string' && /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(input.lang) ? input.lang : (c.fail('lang', 'must be a BCP 47 tag like tr or en-US'), 'tr'));
  const minClip = 1 / fps;

  // Fonts first: textFont must reference one of them.
  const fontSeen = new Set();
  const fonts = list(c, 'fonts', input.fonts, LIMITS.fonts).map((raw, i) => {
    const at = `fonts[${i}]`;
    if (!isObject(raw)) { c.fail(at, 'must be an object'); return null; }
    let family = raw.family;
    if (typeof family !== 'string' || !FONT_FAMILY_PATTERN.test(family)) { c.fail(`${at}.family`, 'must be letters, digits, spaces, _ or - (max 64)'); family = null; }
    const key = family && `${family}|${raw.weight ?? 400}|${raw.style ?? 'normal'}`;
    if (key && fontSeen.has(key)) c.fail(`${at}.family`, 'duplicate family/weight/style');
    if (key) fontSeen.add(key);
    return {
      family,
      src: absolutePath(c, `${at}.src`, raw.src, FONT_EXTENSIONS),
      weight: number(c, `${at}.weight`, raw.weight, { min: 100, max: 1000, integer: true, fallback: 400 }),
      style: oneOf(c, `${at}.style`, raw.style, ['normal', 'italic'], 'normal'),
    };
  }).filter(Boolean);
  let textFont = null;
  if (input.textFont !== undefined && input.textFont !== null) {
    if (typeof input.textFont !== 'string' || !fonts.some(f => f.family === input.textFont)) c.fail('textFont', 'must name a family declared in fonts[]');
    else textFont = input.textFont;
  } else if (fonts.length) textFont = fonts[0].family;

  const ids = new Set();
  const scenes = list(c, 'scenes', input.scenes, LIMITS.scenes, { required: true }).map((raw, i) => {
    const at = `scenes[${i}]`;
    if (!isObject(raw)) { c.fail(at, 'must be an object'); return null; }
    const id = uniqueId(c, `${at}.id`, raw.id, ids);
    const kind = oneOf(c, `${at}.kind`, raw.kind, ['still', 'video'], null);
    if (!kind) c.fail(`${at}.kind`, 'is required (still or video)');
    const src = absolutePath(c, `${at}.src`, raw.src, kind === 'video' ? VIDEO_EXTENSIONS : STILL_EXTENSIONS);
    const startSec = number(c, `${at}.startSec`, raw.startSec, { min: 0, max: MAX_DURATION_SEC, fallback: 0 });
    const durationSec = number(c, `${at}.durationSec`, raw.durationSec, { min: minClip - EPS, max: MAX_DURATION_SEC, fallback: 1 });
    const motion = oneOf(c, `${at}.motion`, raw.motion, MOTION_NAMES, kind === 'video' ? 'none' : 'ken-burns-in');
    if (kind && motion && !MOTION_PRESETS[motion].kinds.includes(kind)) c.fail(`${at}.motion`, `"${motion}" is not available for ${kind} scenes`);
    const isVideo = kind === 'video';
    for (const key of ['mediaStartSec', 'playbackRate', 'keepAudio']) if (!isVideo && raw[key] !== undefined) c.fail(`${at}.${key}`, 'is only allowed on video scenes');
    if (raw.keepAudio !== undefined && typeof raw.keepAudio !== 'boolean') c.fail(`${at}.keepAudio`, 'must be a boolean');
    const scene = {
      id, kind, src, startSec, durationSec, motion,
      transition: oneOf(c, `${at}.transition`, raw.transition, TRANSITION_NAMES, 'cut'),
      fit: oneOf(c, `${at}.fit`, raw.fit, ['cover', 'contain'], 'cover'),
      mediaStartSec: isVideo ? number(c, `${at}.mediaStartSec`, raw.mediaStartSec, { min: 0, fallback: 0 }) : 0,
      playbackRate: isVideo ? number(c, `${at}.playbackRate`, raw.playbackRate, { min: 0.1, max: 10, fallback: 1 }) : 1,
      keepAudio: isVideo && raw.keepAudio === true,
      caption: textBlock(c, `${at}.caption`, raw.caption, 'hook'),
      subtitle: textBlock(c, `${at}.subtitle`, raw.subtitle, 'subtitle'),
    };
    for (const key of ['caption', 'subtitle']) {
      const block = scene[key];
      if (block && block.offsetSec >= durationSec) c.fail(`${at}.${key}.offsetSec`, 'must be inside the scene');
      if (block && block.durationSec !== null && block.offsetSec + block.durationSec > durationSec + EPS) c.fail(`${at}.${key}.durationSec`, 'must end inside the scene');
    }
    return scene;
  }).filter(Boolean);

  const ordered = [...scenes].sort((a, b) => a.startSec - b.startSec);
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1]; const cur = ordered[i];
    const gap = cur.startSec - (prev.startSec + prev.durationSec);
    if (gap < -EPS) c.fail(`scenes.${cur.id}`, `overlaps scene ${prev.id} by ${round(-gap)}s`);
    else if (gap > EPS) c.warn(`scenes.${cur.id}`, `${round(gap)}s gap after scene ${prev.id} shows the background`);
  }
  if (ordered.length && ordered[0].startSec > EPS) c.warn(`scenes.${ordered[0].id}`, `video starts with ${round(ordered[0].startSec)}s of background`);

  const textIds = new Set();
  const texts = list(c, 'texts', input.texts, LIMITS.texts).map((raw, i) => {
    const at = `texts[${i}]`;
    if (!isObject(raw)) { c.fail(at, 'must be an object'); return null; }
    const block = textBlock(c, at, raw, 'subtitle');
    if (!block) return null;
    if (raw.offsetSec !== undefined) c.fail(`${at}.offsetSec`, 'is not used on texts[]; use startSec');
    return {
      id: uniqueId(c, `${at}.id`, raw.id, textIds), ...block, offsetSec: 0,
      startSec: number(c, `${at}.startSec`, raw.startSec, { min: 0, max: MAX_DURATION_SEC, fallback: 0 }),
      durationSec: number(c, `${at}.durationSec`, raw.durationSec, { min: minClip - EPS, max: MAX_DURATION_SEC, fallback: 1 }),
    };
  }).filter(Boolean);

  const sceneEnd = Math.max(0, ...scenes.map(s => s.startSec + s.durationSec));
  const textEnd = Math.max(0, ...texts.map(t => t.startSec + t.durationSec));
  let durationSec;
  if (input.durationSec === undefined || input.durationSec === null) durationSec = Math.max(sceneEnd, textEnd);
  else durationSec = number(c, 'durationSec', input.durationSec, { min: minClip, max: MAX_DURATION_SEC, fallback: Math.max(sceneEnd, textEnd) });
  if (durationSec > MAX_DURATION_SEC) c.fail('durationSec', `must be <= ${MAX_DURATION_SEC}`);
  if (sceneEnd > durationSec + EPS) c.fail('durationSec', `scenes end at ${round(sceneEnd)}s, after the video ends`);
  if (textEnd > durationSec + EPS) c.fail('durationSec', `texts end at ${round(textEnd)}s, after the video ends`);
  if (durationSec - sceneEnd > EPS && scenes.length) c.warn('durationSec', `last ${round(durationSec - sceneEnd)}s show only the background`);

  const audioIds = new Set();
  const audio = list(c, 'audio', input.audio, LIMITS.audio).map((raw, i) => {
    const at = `audio[${i}]`;
    if (!isObject(raw)) { c.fail(at, 'must be an object'); return null; }
    const role = oneOf(c, `${at}.role`, raw.role, AUDIO_ROLES, null);
    if (!role) c.fail(`${at}.role`, 'is required');
    const startSec = number(c, `${at}.startSec`, raw.startSec, { min: 0, max: MAX_DURATION_SEC, fallback: 0 });
    if (startSec >= durationSec && durationSec > 0) c.fail(`${at}.startSec`, 'starts after the video ends');
    let duration = raw.durationSec === undefined || raw.durationSec === null ? null : number(c, `${at}.durationSec`, raw.durationSec, { min: 0, exclusiveMin: true, max: MAX_DURATION_SEC, fallback: null });
    if (duration !== null && startSec + duration > durationSec + EPS) { c.warn(`${at}.durationSec`, 'is cut at the end of the video'); duration = durationSec - startSec; }
    let duck = null;
    if (raw.duck !== undefined && raw.duck !== null && raw.duck !== false) {
      if (role === 'narration') c.fail(`${at}.duck`, 'narration is what other tracks duck under; it cannot duck itself');
      const d = raw.duck === true ? {} : raw.duck;
      if (!isObject(d)) c.fail(`${at}.duck`, 'must be true or an object');
      else duck = {
        level: number(c, `${at}.duck.level`, d.level, { min: 0, max: 1, fallback: 0.35 }),
        attackSec: number(c, `${at}.duck.attackSec`, d.attackSec, { min: 0, max: 5, fallback: 0.15 }),
        releaseSec: number(c, `${at}.duck.releaseSec`, d.releaseSec, { min: 0, max: 5, fallback: 0.35 }),
      };
    }
    if (raw.loop !== undefined && typeof raw.loop !== 'boolean') c.fail(`${at}.loop`, 'must be a boolean');
    return {
      id: uniqueId(c, `${at}.id`, raw.id, audioIds), role,
      src: absolutePath(c, `${at}.src`, raw.src, AUDIO_EXTENSIONS),
      startSec, durationSec: duration,
      mediaStartSec: number(c, `${at}.mediaStartSec`, raw.mediaStartSec, { min: 0, fallback: 0 }),
      gain: number(c, `${at}.gain`, raw.gain, { min: 0, max: MAX_GAIN, fallback: 1 }),
      fadeInSec: number(c, `${at}.fadeInSec`, raw.fadeInSec, { min: 0, max: 30, fallback: 0 }),
      fadeOutSec: number(c, `${at}.fadeOutSec`, raw.fadeOutSec, { min: 0, max: 30, fallback: 0 }),
      loop: raw.loop === true,
      duck,
    };
  }).filter(Boolean);
  if (audio.some(a => a.duck)) {
    const narration = audio.filter(a => a.role === 'narration');
    if (!narration.length) c.warn('audio', 'duck is set but there is no narration track to duck under');
    for (const n of narration) if (n.durationSec === null) c.fail(`audio.${n.id}.durationSec`, 'narration needs durationSec when another track ducks under it');
  }

  const timeline = { version: TIMELINE_VERSION, fps, width, height, durationSec: round(durationSec), background, lang, fonts, textFont, scenes, texts, audio };
  return { ok: c.errors.length === 0, errors: c.errors, warnings: c.warnings, timeline: c.errors.length ? null : timeline };
}

/** Validate and return the normalized timeline, or throw TimelineError. */
export function normalizeTimeline(input) {
  const result = validateTimeline(input);
  if (!result.ok) throw new TimelineError(result.errors);
  return result.timeline;
}

/** Narration windows ([start, end) in seconds) that ducked tracks dip under. */
export function narrationWindows(timeline) {
  return mergeWindows(timeline.audio.filter(a => a.role === 'narration' && a.durationSec !== null).map(a => ({ start: a.startSec, end: a.startSec + a.durationSec })));
}
