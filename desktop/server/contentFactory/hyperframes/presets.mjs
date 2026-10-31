// Motion, transition and text presets for the HyperFrames montage, as data.
//
// compose.mjs turns these into per-scene CSS @keyframes. Nothing here is GSAP:
// the HyperFrames runtime seeks CSS animations itself (time is measured from
// the nearest `[data-start]` ancestor), so the composition needs no CDN script
// and no inline script, which keeps the preview CSP tight.
//
// Keyframe times use exactly one unit:
//   p: fraction of the span (0..1), s: seconds from the span start,
//   f: frames from the span start (converted with the timeline fps).
// Times past the span end are clamped to it. Allowed CSS properties are
// limited to KEYFRAME_PROPERTIES so presets cannot inject arbitrary CSS.

export const KEYFRAME_PROPERTIES = Object.freeze(['transform', 'opacity', 'filter']);

const freezeDeep = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freezeDeep); Object.freeze(value); }
  return value;
};

/** Static looks for overlay layers. Values are fixed CSS owned by this file. */
export const OVERLAY_STYLES = freezeDeep({
  flash: { background: '#ffffff' },
  'impact-negative': { background: '#ffffff', 'mix-blend-mode': 'difference' },
  'speed-lines': {
    background: 'repeating-conic-gradient(from 0deg at 50% 50%, rgba(255,255,255,0.85) 0deg 1.2deg, rgba(255,255,255,0) 1.2deg 7deg)',
    '-webkit-mask-image': 'radial-gradient(circle at 50% 50%, transparent 0 26%, #000 58%)',
    'mask-image': 'radial-gradient(circle at 50% 50%, transparent 0 26%, #000 58%)',
    'mix-blend-mode': 'screen',
  },
  dust: {
    background: 'radial-gradient(circle at 20% 30%, rgba(255,255,255,0.55) 0 2px, transparent 3px) 0 0 / 180px 220px, radial-gradient(circle at 70% 60%, rgba(255,240,220,0.45) 0 1.5px, transparent 2.5px) 0 0 / 240px 160px',
    'mix-blend-mode': 'screen',
  },
  vignette: { background: 'radial-gradient(ellipse at 50% 50%, transparent 55%, rgba(0,0,0,0.55) 100%)' },
});

const SHAKE = [
  { s: 0, transform: 'scale(1.1) translate(0%, 0%)' },
  { s: 0.04, transform: 'scale(1.1) translate(-1.8%, 1.1%)' },
  { s: 0.08, transform: 'scale(1.1) translate(1.6%, -1.3%)' },
  { s: 0.12, transform: 'scale(1.1) translate(-1.2%, -0.8%)' },
  { s: 0.17, transform: 'scale(1.1) translate(1.1%, 1.0%)' },
  { s: 0.22, transform: 'scale(1.1) translate(-0.6%, 0.5%)' },
  { s: 0.3, transform: 'scale(1.1) translate(0%, 0%)' },
];

/**
 * Motion presets. `move` animates the media layer over the whole scene;
 * `overlays` are extra full-frame layers drawn above the media.
 * `kinds` lists the scene kinds a preset is meant for.
 */
export const MOTION_PRESETS = freezeDeep({
  none: { kinds: ['still', 'video'], move: null, overlays: [] },
  'ken-burns-in': {
    kinds: ['still', 'video'],
    move: { easing: 'cubic-bezier(0.33, 0, 0.2, 1)', frames: [{ p: 0, transform: 'scale(1.05) translate(0%, 0%)' }, { p: 1, transform: 'scale(1.18) translate(-1.2%, -1.6%)' }] },
    overlays: [],
  },
  'ken-burns-out': {
    kinds: ['still', 'video'],
    move: { easing: 'cubic-bezier(0.33, 0, 0.2, 1)', frames: [{ p: 0, transform: 'scale(1.2) translate(1.2%, -1.4%)' }, { p: 1, transform: 'scale(1.04) translate(0%, 0%)' }] },
    overlays: [],
  },
  parallax: {
    kinds: ['still'],
    move: { easing: 'linear', frames: [{ p: 0, transform: 'scale(1.2) translate(-2.6%, 0.6%)' }, { p: 1, transform: 'scale(1.24) translate(2.6%, -0.6%)' }] },
    overlays: [{ kind: 'dust', easing: 'linear', frames: [{ p: 0, transform: 'translate(6%, 4%) scale(1.15)', opacity: 0.9 }, { p: 1, transform: 'translate(-6%, -4%) scale(1.15)', opacity: 0.9 }] }],
  },
  shake: {
    kinds: ['still', 'video'],
    move: { easing: 'linear', frames: [...SHAKE, { p: 1, transform: 'scale(1.14) translate(0%, 0%)' }] },
    overlays: [],
  },
  'zoom-punch': {
    kinds: ['still', 'video'],
    move: { easing: 'cubic-bezier(0.2, 0.9, 0.2, 1)', frames: [{ s: 0, transform: 'scale(1.24)' }, { f: 6, transform: 'scale(1.04)' }, { p: 1, transform: 'scale(1.1)' }] },
    overlays: [],
  },
  'impact-flash': {
    kinds: ['still'],
    move: { easing: 'linear', frames: [
      { s: 0, transform: 'scale(1.1) translate(0%, 0%)', filter: 'grayscale(1) contrast(5) brightness(1.15)' },
      ...SHAKE.slice(1),
      { p: 1, transform: 'scale(1.16) translate(0%, 0%)', filter: 'grayscale(1) contrast(5) brightness(1.15)' },
    ] },
    overlays: [
      { kind: 'flash', easing: 'linear', frames: [{ s: 0, opacity: 1 }, { f: 2, opacity: 1 }, { f: 4, opacity: 0 }, { p: 1, opacity: 0 }] },
      { kind: 'speed-lines', easing: 'linear', frames: [{ s: 0, opacity: 0.95, transform: 'rotate(0deg) scale(1.6)' }, { p: 1, opacity: 0.6, transform: 'rotate(4deg) scale(1.6)' }] },
    ],
  },
  'speed-lines': {
    kinds: ['still', 'video'],
    move: { easing: 'cubic-bezier(0.33, 0, 0.2, 1)', frames: [{ p: 0, transform: 'scale(1.06)' }, { p: 1, transform: 'scale(1.16)' }] },
    overlays: [{ kind: 'speed-lines', easing: 'linear', frames: [{ p: 0, opacity: 0.7, transform: 'rotate(0deg) scale(1.6)' }, { p: 1, opacity: 0.7, transform: 'rotate(6deg) scale(1.6)' }] }],
  },
  'whip-pan': {
    kinds: ['still', 'video'],
    move: { easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', frames: [{ s: 0, transform: 'scale(1.08) translateX(34%)', filter: 'blur(18px)' }, { s: 0.18, transform: 'scale(1.08) translateX(0%)', filter: 'blur(0px)' }, { p: 1, transform: 'scale(1.12) translateX(-1%)', filter: 'blur(0px)' }] },
    overlays: [],
  },
});

/**
 * Incoming transitions, played at the start of the scene that carries them.
 * `wrap` animates a wrapper around the media (so it composes with `move`);
 * `overlay` is a short full-frame layer. `durationSec` bounds both.
 */
export const TRANSITIONS = freezeDeep({
  cut: { durationSec: 0, wrap: null, overlay: null },
  flash: { durationSec: 0.15, wrap: null, overlay: { kind: 'flash', easing: 'linear', frames: [{ s: 0, opacity: 1 }, { f: 2, opacity: 1 }, { p: 1, opacity: 0 }] } },
  'impact-negative': { durationSec: 0.1, wrap: null, overlay: { kind: 'impact-negative', easing: 'steps(1, end)', frames: [{ s: 0, opacity: 1 }, { f: 2, opacity: 0 }, { p: 1, opacity: 0 }] } },
  whip: { durationSec: 0.18, wrap: { easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', frames: [{ s: 0, transform: 'translateX(-30%)', filter: 'blur(22px)' }, { p: 1, transform: 'translateX(0%)', filter: 'blur(0px)' }] }, overlay: null },
  'zoom-punch': { durationSec: 0.2, wrap: { easing: 'cubic-bezier(0.2, 0.9, 0.2, 1)', frames: [{ s: 0, transform: 'scale(1.14)' }, { p: 1, transform: 'scale(1)' }] }, overlay: null },
});

/** Text styles. Sizes are fractions of the canvas width so 4K stays proportional. */
export const TEXT_STYLES = freezeDeep({
  hook: { sizeOfWidth: 0.096, weight: 900, strokeOfWidth: 0.0085, maxLines: 2, defaultPosition: 'top', uppercase: false, pop: true },
  title: { sizeOfWidth: 0.08, weight: 900, strokeOfWidth: 0.0075, maxLines: 2, defaultPosition: 'center', uppercase: false, pop: true },
  subtitle: { sizeOfWidth: 0.05, weight: 800, strokeOfWidth: 0.005, maxLines: 2, defaultPosition: 'bottom', uppercase: false, pop: false },
});

/**
 * Vertical bands as fractions of the canvas height. `top` sits in the
 * 18–35 % band of the duel format; `bottom` stays above the platform UI
 * (bottom 22 %); right padding keeps text out of the right 15 % UI column.
 */
export const TEXT_POSITIONS = freezeDeep({
  top: { top: 0.2 },
  center: { top: 0.44 },
  bottom: { bottom: 0.24 },
});

/** Frames of the text pop-in (scale 0.6 → 1.08 → 1). */
export const TEXT_POP = freezeDeep({ easing: 'cubic-bezier(0.2, 0.9, 0.3, 1.2)', frames: [{ s: 0, transform: 'scale(0.6)', opacity: 0 }, { f: 3, transform: 'scale(1.08)', opacity: 1 }, { f: 6, transform: 'scale(1)', opacity: 1 }, { p: 1, transform: 'scale(1)', opacity: 1 }] });

export const MOTION_NAMES = Object.freeze(Object.keys(MOTION_PRESETS));
export const TRANSITION_NAMES = Object.freeze(Object.keys(TRANSITIONS));
export const TEXT_STYLE_NAMES = Object.freeze(Object.keys(TEXT_STYLES));
export const TEXT_POSITION_NAMES = Object.freeze(Object.keys(TEXT_POSITIONS));
