// Timeline → HyperFrames project directory.
//
// Writes index.html (one root composition, CSS-only motion, no GSAP/CDN),
// hyperframes.json + meta.json (so `hyperframes open` / the HyperFrames app
// treat the folder as a project) and copies every asset into assets/ under a
// name derived from its validated id, never from the source file name.
//
// Path safety:
//   - `root` is the only tree compose may read from or write to. Every source
//     asset is resolved with realpath (symlinks followed) and must stay inside
//     `root` (or inside one of `assetRoots`, which must themselves be in root).
//   - `projectDir` must resolve inside `root`, must not be `root` itself, and
//     must be new, empty or a folder compose wrote before (marker file).
//   - A source inside `projectDir` is refused: recomposing clears the generated
//     asset folders, which would delete it.
//   - Destination names come from ^[a-z0-9_-]+$ ids plus an allow-listed
//     extension, and are re-checked to stay inside projectDir.

import fs from 'node:fs';
import path from 'node:path';
import { mergeWindows, normalizeTimeline, narrationWindows } from './timeline.mjs';
import { KEYFRAME_PROPERTIES, MOTION_PRESETS, OVERLAY_STYLES, TEXT_POP, TEXT_POSITIONS, TEXT_STYLES, TRANSITIONS } from './presets.mjs';

export const COMPOSITION_ID = 'main';
export const MARKER_FILE = 'cf-composition.json';
export const RUNTIME_FILE = 'hyperframe.runtime.iife.js';
export const GENERATED_DIRS = Object.freeze(['assets/scenes', 'assets/audio', 'assets/fonts', 'vendor']);
/** Fallback display face when the timeline brings no font: local macOS faces with Turkish glyphs. */
export const DEFAULT_TEXT_FONT = Object.freeze({ family: 'CF Display', local: ['Impact', 'Arial Black', 'Helvetica Neue Condensed Black'] });
export const TEXT_SAFE = Object.freeze({ left: 0.08, right: 0.15 });
const MAX_AUTOMATION_POINTS = 512;

export class ComposeError extends Error {
  constructor(code, message, extra = {}) { super(message); this.name = 'ComposeError'; this.code = code; Object.assign(this, extra); }
}

const esc = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const num = value => { const n = Number(Number(value).toFixed(4)); return Object.is(n, -0) ? '0' : String(n); };
const px = value => `${num(value)}px`;

/** True when `child` (already resolved) is `parent` or below it. */
export function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel));
}

/** realpath of `target`, or of its nearest existing ancestor joined with the rest. */
function resolveMaybeMissing(fsImpl, target) {
  const parts = []; let current = target;
  for (;;) {
    try { return path.join(fsImpl.realpathSync(current), ...parts.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      parts.push(path.basename(current)); current = parent;
    }
  }
}

function assertAbsolute(name, value) {
  if (typeof value !== 'string' || !value || value.includes('\0') || !path.isAbsolute(value)) throw new ComposeError('bad-path', `${name} must be an absolute path.`);
  return path.normalize(value);
}

/** Resolve and check the project directory against the root. */
export function resolveProjectDir({ root, projectDir, fs: fsImpl = fs }) {
  const rootPath = assertAbsolute('root', root);
  let rootReal;
  try { rootReal = fsImpl.realpathSync(rootPath); } catch { throw new ComposeError('bad-root', 'The project root does not exist.'); }
  if (!fsImpl.statSync(rootReal).isDirectory()) throw new ComposeError('bad-root', 'The project root is not a directory.');
  const wanted = assertAbsolute('projectDir', projectDir);
  const real = resolveMaybeMissing(fsImpl, wanted);
  if (!isInside(rootReal, real) || real === rootReal) throw new ComposeError('outside-root', 'The project folder must be a subfolder of the project root.');
  let stat = null;
  try { stat = fsImpl.lstatSync(real); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (stat) {
    if (!stat.isDirectory()) throw new ComposeError('bad-project-dir', 'The project folder path is not a directory.');
    const entries = fsImpl.readdirSync(real);
    if (entries.length && !entries.includes(MARKER_FILE)) throw new ComposeError('not-ours', 'The project folder is not empty and was not created by Content Factory.');
  }
  return { rootReal, projectReal: real };
}

function resolveSource({ fsImpl, label, src, allowedRoots, projectReal }) {
  let real;
  try { real = fsImpl.realpathSync(src); } catch { throw new ComposeError('missing-asset', `${label}: source file not found.`, { asset: label }); }
  if (!allowedRoots.some(r => isInside(r, real))) throw new ComposeError('outside-root', `${label}: source is outside the project root.`, { asset: label });
  if (isInside(projectReal, real)) throw new ComposeError('source-in-project', `${label}: source is inside the composition folder; keep sources outside it.`, { asset: label });
  const stat = fsImpl.statSync(real);
  if (!stat.isFile()) throw new ComposeError('missing-asset', `${label}: source is not a regular file.`, { asset: label });
  return { real, bytes: stat.size };
}

const fontSlug = font => `${font.family.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'font'}-${font.weight}-${font.style}`;

/** Project-relative asset paths for a normalized timeline (pure). */
export function assetPlan(timeline) {
  const plan = [];
  for (const scene of timeline.scenes) plan.push({ key: `scene:${scene.id}`, src: scene.src, rel: `assets/scenes/${scene.id}${path.extname(scene.src).toLowerCase()}` });
  for (const track of timeline.audio) plan.push({ key: `audio:${track.id}`, src: track.src, rel: `assets/audio/${track.id}${path.extname(track.src).toLowerCase()}` });
  for (const font of timeline.fonts) plan.push({ key: `font:${fontSlug(font)}`, src: font.src, rel: `assets/fonts/${fontSlug(font)}${path.extname(font.src).toLowerCase()}` });
  return plan;
}

// ---------------------------------------------------------------- keyframes

function frameSeconds(frame, spanSec, fps) {
  const units = ['p', 's', 'f'].filter(k => frame[k] !== undefined);
  if (units.length !== 1) throw new ComposeError('bad-preset', 'Each keyframe needs exactly one of p, s or f.');
  if (frame.p !== undefined) return frame.p * spanSec;
  if (frame.s !== undefined) return frame.s;
  return frame.f / fps;
}

function cssDeclarations(frame) {
  const decls = [];
  for (const [key, value] of Object.entries(frame)) {
    if (key === 'p' || key === 's' || key === 'f') continue;
    if (!KEYFRAME_PROPERTIES.includes(key)) throw new ComposeError('bad-preset', `Keyframe property "${key}" is not allowed.`);
    if (typeof value !== 'string' && typeof value !== 'number') throw new ComposeError('bad-preset', `Keyframe value for ${key} must be a string or number.`);
    if (/[;{}<>\\]/.test(String(value))) throw new ComposeError('bad-preset', `Keyframe value for ${key} contains a forbidden character.`);
    decls.push(`${key}: ${value}`);
  }
  return decls;
}

/**
 * Resolve preset frames for one span into sorted [offset%, declarations].
 * Times are clamped to the span; a later frame at the same offset wins; the
 * first/last frames are held out to 0 % and 100 %.
 */
export function resolveKeyframes(frames, spanSec, fps) {
  const out = [];
  for (const frame of frames) {
    const t = Math.min(Math.max(frameSeconds(frame, spanSec, fps), 0), spanSec);
    const offset = spanSec > 0 ? Number(((t / spanSec) * 100).toFixed(4)) : 0;
    const decls = cssDeclarations(frame);
    const sameIndex = out.findIndex(k => k.offset === offset);
    if (sameIndex >= 0) out[sameIndex] = { offset, decls }; else out.push({ offset, decls });
  }
  out.sort((a, b) => a.offset - b.offset);
  if (!out.length) return out;
  if (out[0].offset > 0) out.unshift({ offset: 0, decls: out[0].decls });
  if (out[out.length - 1].offset < 100) out.push({ offset: 100, decls: out[out.length - 1].decls });
  return out;
}

function keyframesRule(name, frames, spanSec, fps) {
  const body = resolveKeyframes(frames, spanSec, fps).map(k => `  ${num(k.offset)}% { ${k.decls.join('; ')}; }`).join('\n');
  return `@keyframes ${name} {\n${body}\n}`;
}

function animationRule(selector, name, { durationSec, delaySec, easing }) {
  if (/[;{}<>\\]/.test(easing)) throw new ComposeError('bad-preset', 'Easing contains a forbidden character.');
  return `${selector} { animation-name: ${name}; animation-duration: ${num(Math.max(durationSec, 0.001))}s; animation-timing-function: ${easing}; animation-delay: ${num(delaySec)}s; animation-iteration-count: 1; animation-fill-mode: both; }`;
}

function overlayStyleRule(kind) {
  const style = OVERLAY_STYLES[kind];
  if (!style) throw new ComposeError('bad-preset', `Unknown overlay kind "${kind}".`);
  return `.cf-ov-${kind} { ${Object.entries(style).map(([k, v]) => `${k}: ${v}`).join('; ')}; }`;
}

// ---------------------------------------------------------------- audio

/**
 * Volume lane for a ducked track: full level before narration, `level`
 * while narration plays, back up after. Times are relative to the clip start
 * (HyperFrames automation is clip-relative) and the first point sits at t=0.
 */
export function duckingLane({ clipStartSec, clipDurationSec, windows, level, attackSec, releaseSec }) {
  const points = [{ t: 0, v: 1 }];
  const push = (t, v) => {
    const time = Number(Math.min(Math.max(t, 0), clipDurationSec).toFixed(4));
    const last = points[points.length - 1];
    if (time < last.t) return;
    if (time === last.t) { last.v = v; return; }
    points.push({ t: time, v });
  };
  // Windows closer than one attack+release stay ducked in between.
  for (const w of mergeWindows(windows, attackSec + releaseSec)) {
    const start = w.start - clipStartSec; const end = w.end - clipStartSec;
    if (end <= 0 || start >= clipDurationSec) continue;
    push(start - attackSec, 1);
    push(start, level);
    push(end, level);
    push(end + releaseSec, 1);
  }
  if (points.length > MAX_AUTOMATION_POINTS) throw new ComposeError('too-many-points', 'Ducking needs more than 512 automation points; merge narration clips.');
  return points;
}

// ---------------------------------------------------------------- text

function textHtml(block) {
  const accents = new Set(block.accentWords.map(w => w.toLocaleUpperCase('tr')));
  const color = block.accentColor;
  return block.text.split('\n').map(line => line.split(/(\s+)/).map(token => {
    if (!token || /^\s+$/.test(token)) return token ? ' ' : '';
    const bare = token.replace(/[.,!?:;…"'“”‘’)(]+/g, '');
    const safe = esc(token);
    return color && bare && accents.has(bare.toLocaleUpperCase('tr')) ? `<span class="cf-accent" style="color: ${color}">${safe}</span>` : safe;
  }).join('')).join('<br>');
}

function textRules(timeline, fontFamily) {
  const w = timeline.width; const h = timeline.height;
  const rules = [
    `.cf-text { position: absolute; left: 0; right: 0; box-sizing: border-box; padding: 0 ${px(w * TEXT_SAFE.right)} 0 ${px(w * TEXT_SAFE.left)}; text-align: center; pointer-events: none; z-index: 600; font-family: '${fontFamily}', sans-serif; line-height: 1.04; overflow: visible; }`,
    `.cf-text-inner { display: inline-block; transform-origin: 50% 60%; paint-order: stroke fill; -webkit-text-stroke-color: #000000; text-shadow: 0 ${px(w * 0.006)} ${px(w * 0.012)} rgba(0, 0, 0, 0.55); white-space: pre-wrap; }`,
  ];
  for (const [name, style] of Object.entries(TEXT_STYLES)) {
    rules.push(`.cf-text-${name} .cf-text-inner { font-size: ${px(w * style.sizeOfWidth)}; font-weight: ${style.weight}; -webkit-text-stroke-width: ${px(w * style.strokeOfWidth)}; }`);
  }
  for (const [name, pos] of Object.entries(TEXT_POSITIONS)) {
    rules.push(`.cf-pos-${name} { ${pos.top !== undefined ? `top: ${px(h * pos.top)}` : `bottom: ${px(h * pos.bottom)}`}; }`);
  }
  return rules;
}

// ---------------------------------------------------------------- html

/**
 * Pure: normalized timeline + asset paths → index.html text.
 * @param {object} timeline normalized (see timeline.mjs)
 * @param {Map<string,string>} rel asset key → project-relative path
 * @param {{ title?: string, runtimeSrc?: string|null }} options
 */
export function buildCompositionHtml(timeline, rel, { title = 'Content Factory', runtimeSrc = null } = {}) {
  const { width: W, height: H, fps, durationSec: D } = timeline;
  const css = []; const body = [];
  const usedOverlays = new Set();
  const fontFamily = timeline.textFont || DEFAULT_TEXT_FONT.family;

  css.push('* { margin: 0; padding: 0; box-sizing: border-box; }');
  css.push(`html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; background: ${timeline.background}; }`);
  css.push(`#root { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; }`);
  css.push(`.cf-bg { position: absolute; inset: 0; background: ${timeline.background}; z-index: 0; }`);
  css.push('.cf-scene, .cf-trans, .cf-move { position: absolute; inset: 0; overflow: hidden; }');
  css.push('.cf-trans, .cf-move { transform-origin: 50% 50%; will-change: transform; }');
  css.push(`.cf-media { position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; object-fit: cover; }`);
  css.push('.cf-fit-contain { object-fit: contain; }');
  css.push('.cf-overlay { position: absolute; inset: 0; pointer-events: none; transform-origin: 50% 50%; }');
  css.push('.cf-flash-layer { z-index: 900; }');
  if (timeline.textFont) {
    for (const font of timeline.fonts) {
      const file = rel.get(`font:${fontSlug(font)}`);
      css.push(`@font-face { font-family: '${font.family}'; src: url('${esc(file)}'); font-weight: ${font.weight}; font-style: ${font.style}; font-display: block; }`);
    }
  } else {
    css.push(`@font-face { font-family: '${DEFAULT_TEXT_FONT.family}'; src: ${DEFAULT_TEXT_FONT.local.map(n => `local('${n}')`).join(', ')}; font-weight: 100 1000; font-display: block; }`);
  }
  css.push(...textRules(timeline, fontFamily));

  body.push('<div id="cf-bg" class="cf-bg"></div>');

  const scenes = [...timeline.scenes].sort((a, b) => a.startSec - b.startSec);
  scenes.forEach((scene, index) => {
    const id = scene.id; const z = 10 + index;
    const src = rel.get(`scene:${id}`);
    const timing = `data-start="${num(scene.startSec)}" data-duration="${num(scene.durationSec)}"`;
    const preset = MOTION_PRESETS[scene.motion];
    const transition = TRANSITIONS[scene.transition];
    css.push(`#scene-${id}-wrap { z-index: ${z}; }`);

    // Untimed wrappers: their CSS clock is the root's, so delays are absolute.
    if (transition.wrap) {
      css.push(keyframesRule(`cf-${id}-trans`, transition.wrap.frames, transition.durationSec, fps));
      css.push(animationRule(`#scene-${id}-trans`, `cf-${id}-trans`, { durationSec: transition.durationSec, delaySec: scene.startSec, easing: transition.wrap.easing }));
    }
    if (preset.move) {
      css.push(keyframesRule(`cf-${id}-move`, preset.move.frames, scene.durationSec, fps));
      css.push(animationRule(`#scene-${id}-move`, `cf-${id}-move`, { durationSec: scene.durationSec, delaySec: scene.startSec, easing: preset.move.easing }));
    }

    const fit = scene.fit === 'contain' ? ' cf-fit-contain' : '';
    let media;
    if (scene.kind === 'video') {
      const audioAttrs = scene.keepAudio ? 'data-has-audio="true" data-volume="1"' : 'muted';
      const rate = scene.playbackRate !== 1 ? ` data-playback-rate="${num(scene.playbackRate)}"` : '';
      media = `<video id="scene-${id}" class="clip cf-media${fit}" src="${esc(src)}" ${timing} data-media-start="${num(scene.mediaStartSec)}"${rate} data-track-index="0" ${audioAttrs} playsinline preload="auto"></video>`;
    } else {
      media = `<img id="scene-${id}" class="clip cf-media${fit}" src="${esc(src)}" alt="" ${timing} data-track-index="0">`;
    }

    // Timed overlays: their CSS clock starts at their own data-start.
    const overlays = preset.overlays.map((layer, i) => {
      usedOverlays.add(layer.kind);
      const name = `cf-${id}-ov${i}`;
      css.push(keyframesRule(name, layer.frames, scene.durationSec, fps));
      css.push(animationRule(`#scene-${id}-ov${i}`, name, { durationSec: scene.durationSec, delaySec: 0, easing: layer.easing }));
      return `      <div id="scene-${id}-ov${i}" class="clip cf-overlay cf-ov-${layer.kind}" ${timing} data-track-index="1" data-layout-ignore></div>`;
    });

    body.push(
      `<div id="scene-${id}-wrap" class="cf-scene" data-layout-allow-overflow>`,
      `  <div id="scene-${id}-trans" class="cf-trans">`,
      `    <div id="scene-${id}-move" class="cf-move">`,
      `      ${media}`,
      '    </div>',
      ...overlays,
      '  </div>',
      '</div>',
    );

    if (transition.overlay) {
      usedOverlays.add(transition.overlay.kind);
      const name = `cf-${id}-tov`;
      const span = Math.min(transition.durationSec, scene.durationSec);
      css.push(keyframesRule(name, transition.overlay.frames, span, fps));
      css.push(animationRule(`#scene-${id}-tov`, name, { durationSec: span, delaySec: 0, easing: transition.overlay.easing }));
      body.push(`<div id="scene-${id}-tov" class="clip cf-overlay cf-flash-layer cf-ov-${transition.overlay.kind}" data-start="${num(scene.startSec)}" data-duration="${num(span)}" data-track-index="1" data-layout-ignore></div>`);
    }
  });
  for (const kind of [...usedOverlays].sort()) css.push(overlayStyleRule(kind));

  // Text: scene captions/subtitles first, then free texts, all as timed clips.
  const texts = [];
  for (const scene of scenes) {
    for (const key of ['caption', 'subtitle']) {
      const block = scene[key];
      if (!block) continue;
      const start = scene.startSec + block.offsetSec;
      texts.push({ id: `${scene.id}-${key}`, block, start, duration: block.durationSec ?? scene.durationSec - block.offsetSec });
    }
  }
  for (const t of timeline.texts) texts.push({ id: `t-${t.id}`, block: t, start: t.startSec, duration: t.durationSec });
  for (const t of texts) {
    if (TEXT_STYLES[t.block.style].pop) {
      // The pop is a fixed few-frame curve followed by a hold, so each text
      // needs keyframes resolved against its own duration.
      css.push(keyframesRule(`cf-text-${t.id}`, TEXT_POP.frames, t.duration, fps));
      css.push(animationRule(`#text-${t.id} .cf-text-inner`, `cf-text-${t.id}`, { durationSec: t.duration, delaySec: 0, easing: TEXT_POP.easing }));
    }
    body.push(`<div id="text-${t.id}" class="clip cf-text cf-text-${t.block.style} cf-pos-${t.block.position}" data-start="${num(t.start)}" data-duration="${num(t.duration)}" data-track-index="2"><span class="cf-text-inner" style="color: ${t.block.color}">${textHtml(t.block)}</span></div>`);
  }

  // Audio.
  const windows = narrationWindows(timeline);
  const trackIndex = { narration: 3, sfx: 4, music: 5 };
  for (const track of timeline.audio) {
    const duration = track.durationSec ?? Math.max(D - track.startSec, 0);
    const attrs = [
      `id="audio-${track.id}"`, 'class="clip"', `src="${esc(rel.get(`audio:${track.id}`))}"`,
      `data-start="${num(track.startSec)}"`, `data-duration="${num(duration)}"`, `data-media-start="${num(track.mediaStartSec)}"`,
      `data-volume="${num(track.gain)}"`, `data-track-index="${trackIndex[track.role]}"`, `data-cf-role="${track.role}"`,
    ];
    if (track.fadeInSec) attrs.push(`data-fade-in="${num(track.fadeInSec)}"`);
    if (track.fadeOutSec) attrs.push(`data-fade-out="${num(track.fadeOutSec)}"`);
    if (track.loop) attrs.push('loop');
    if (track.duck && windows.length) {
      const points = duckingLane({ clipStartSec: track.startSec, clipDurationSec: duration, windows, ...track.duck });
      if (points.length > 1) attrs.push(`data-automation="${esc(JSON.stringify({ version: 1, lanes: [{ target: 'volume', points }] }))}"`);
    }
    body.push(`<audio ${attrs.join(' ')} preload="auto"></audio>`);
  }

  const runtime = runtimeSrc ? `\n    <script src="${esc(runtimeSrc)}"></script>` : '';
  return `<!doctype html>
<html lang="${esc(timeline.lang)}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${W}, height=${H}" />
    <meta name="generator" content="banana-studio content-factory" />
    <title>${esc(title)}</title>${runtime}
    <style>
${css.map(rule => rule.split('\n').map(line => `      ${line}`).join('\n')).join('\n')}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="${COMPOSITION_ID}" data-start="0" data-duration="${num(D)}" data-width="${W}" data-height="${H}" data-fps="${fps}" data-no-timeline>
${body.map(line => `      ${line}`).join('\n')}
    </div>
  </body>
</html>
`;
}

// ---------------------------------------------------------------- project

function writeAtomic(fsImpl, file, content) {
  const tmp = `${file}.tmp-${process.pid}`;
  fsImpl.writeFileSync(tmp, content);
  fsImpl.renameSync(tmp, file);
}

/**
 * Compose a HyperFrames project from a timeline.
 * @param {object} timelineInput raw or normalized timeline (validated here)
 * @param {object} options
 * @param {string} options.root absolute root every read/write must stay in
 * @param {string} options.projectDir absolute folder to write (inside root)
 * @param {string[]} [options.assetRoots] narrower source roots (each inside root); default [root]
 * @param {string|null} [options.runtimeScriptPath] absolute path of hyperframe.runtime.iife.js to embed for offline preview
 * @param {string} [options.title]
 * @param {() => Date} [options.now]
 * @param {typeof fs} [options.fs]
 * @returns {{ projectDir: string, indexPath: string, files: string[], assets: {key:string, from:string, to:string, bytes:number}[], timeline: object }}
 */
export function composeProject(timelineInput, { root, projectDir, assetRoots, runtimeScriptPath = null, title, now = () => new Date(), fs: fsImpl = fs } = {}) {
  const timeline = normalizeTimeline(timelineInput);
  const { rootReal, projectReal } = resolveProjectDir({ root, projectDir, fs: fsImpl });
  const allowedRoots = (assetRoots?.length ? assetRoots : [rootReal]).map(r => {
    let real; try { real = fsImpl.realpathSync(assertAbsolute('assetRoots[]', r)); } catch (e) { if (e instanceof ComposeError) throw e; throw new ComposeError('bad-root', 'An asset root does not exist.'); }
    if (!isInside(rootReal, real)) throw new ComposeError('outside-root', 'Every asset root must be inside the project root.');
    return real;
  });

  // Resolve every source before touching the disk, so a bad asset leaves no half-written project.
  const plan = assetPlan(timeline).map(item => ({ ...item, ...resolveSource({ fsImpl, label: item.key, src: item.src, allowedRoots, projectReal }) }));
  let runtime = null;
  if (runtimeScriptPath) {
    const file = assertAbsolute('runtimeScriptPath', runtimeScriptPath);
    if (path.basename(file) !== RUNTIME_FILE) throw new ComposeError('bad-runtime', `runtimeScriptPath must point at ${RUNTIME_FILE}.`);
    if (!fsImpl.statSync(file).isFile()) throw new ComposeError('bad-runtime', 'runtimeScriptPath is not a file.');
    runtime = { from: file, rel: `vendor/${RUNTIME_FILE}` };
  }

  fsImpl.mkdirSync(projectReal, { recursive: true });
  for (const dir of GENERATED_DIRS) fsImpl.rmSync(path.join(projectReal, dir), { recursive: true, force: true });
  const files = [];
  const assets = [];
  const copy = (from, relPath) => {
    const to = path.join(projectReal, relPath);
    if (!isInside(projectReal, to) || to === projectReal) throw new ComposeError('outside-project', `Refusing to write outside the project: ${relPath}`);
    fsImpl.mkdirSync(path.dirname(to), { recursive: true });
    // APFS clone when possible (instant, copy-on-write), plain copy otherwise.
    fsImpl.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE);
    files.push(relPath);
    return to;
  };
  const rel = new Map();
  for (const item of plan) { copy(item.real, item.rel); rel.set(item.key, item.rel); assets.push({ key: item.key, from: item.real, to: item.rel, bytes: item.bytes }); }
  if (runtime) copy(runtime.from, runtime.rel);

  const html = buildCompositionHtml(timeline, rel, { title, runtimeSrc: runtime?.rel ?? null });
  const name = path.basename(projectReal);
  const created = now().toISOString();
  const write = (relPath, content) => { writeAtomic(fsImpl, path.join(projectReal, relPath), content); files.push(relPath); };
  write('index.html', html);
  write('hyperframes.json', `${JSON.stringify({ $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json', paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' } }, null, 2)}\n`);
  write('meta.json', `${JSON.stringify({ id: name, name, createdAt: created }, null, 2)}\n`);
  write(MARKER_FILE, `${JSON.stringify({ generator: 'banana-studio/content-factory', format: 1, composedAt: created, timeline: { ...timeline, scenes: timeline.scenes.map(s => ({ ...s, src: rel.get(`scene:${s.id}`) })), audio: timeline.audio.map(a => ({ ...a, src: rel.get(`audio:${a.id}`) })), fonts: timeline.fonts.map(f => ({ ...f, src: rel.get(`font:${fontSlug(f)}`) })) } }, null, 2)}\n`);
  return { projectDir: projectReal, indexPath: path.join(projectReal, 'index.html'), files, assets, timeline };
}
