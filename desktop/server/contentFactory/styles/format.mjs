// Fork: a custom style (src/lib/contentFactory/styles.ts) → a plan-engine format
// card of the same shape as formats/*.mjs. The style keeps the world of its base
// preset (setting, roles, landmarks, palette) or uses a generic short-video
// world, and overrides tempo, length, scene lengths and the six recipe rows.
// Locked rows reach the planner as "do not change", open rows as hints.
// Pure: no provider calls, keys or network.

import { planFormatId, resolveFormat } from '../plan/formats/index.mjs';
import { STYLE_FIELDS, sanitizeStyle, styleBeats, styleSceneCount } from '../../../../src/lib/contentFactory/styles.ts';
import { STYLE_DRAFT_MODES } from '../../../../src/lib/contentFactory/project.ts';

const ROW_NAMES = { tempo: 'Tempo and pacing', hook: 'Hook pattern', camera: 'Camera language', captions: 'On-screen text style', audio: 'Music and SFX', look: 'Visual language' };
const round1 = value => Math.round(value * 10) / 10;

/** Generic world for styles without a base preset: the planner picks place and cast from the topic. */
const GENERIC = Object.freeze({
  version: 1,
  roles: ['protagonist', 'antagonist', 'host', 'sidekick', 'narrator', 'mystery'],
  zones: ['main_location', 'secondary_location', 'close_detail', 'split', 'abstract'],
  motionIfStill: ['ken-burns-in', 'ken-burns-out', 'parallax', 'shake', 'zoom-punch', 'impact-flash', 'whip-pan'],
  setting: {
    place: 'Chosen by the planner to fit the topic; keep one recognisable place for the whole episode.',
    timeOfDay: 'Chosen by the planner; keep it consistent across scenes.',
    composition: 'Vertical 9:16, subject in the middle third, top 18–35% and bottom 20% kept clear for captions and platform UI.',
    sides: [],
    sharedLandmarks: ['Recognisable elements of the chosen place (named objects, buildings, props); every scene names at least one.'],
  },
  sfxPalette: ['whoosh', 'bass_hit', 'riser_1s', 'impact', 'click', 'pop', 'swoosh_transition', 'heartbeat_low', 'crowd_gasp_short', 'ambience_room', 'ambience_street', 'notification_ding'],
  stylePrompt: 'High-quality vertical 9:16 key visual, clear subject in the middle third, strong silhouette, cinematic lighting, no text.',
  characterSheetStylePrompt: 'Character design sheet, flat neutral light-grey background, even soft lighting, full body front view, side view and back view plus one close-up face, same outfit in every view, no background scenery.',
  negativePrompt: 'text, letters, captions, watermark, logo, signature, subtitles, existing copyrighted characters, celebrity likeness, extra limbs, extra fingers, fused hands, deformed face, blurry, low resolution, jpeg artifacts, duplicate character, gore, blood',
  guidance: [
    'Characters are ORIGINAL. No resemblance to existing characters, franchise costumes, brands or real people.',
    'Every scene names at least one recognisable element of the chosen place in location.landmarksInFrame.',
    'Image prompts never ask the model to draw text, letters or logos; all text is added in the montage.',
    'Two consecutive still scenes never use the same motionIfStill.',
  ],
  qaChecklist: [
    'Muted viewing: the first 2 s read as the hook without sound.',
    'Characters keep their identityAnchors and colours in every scene.',
    'No character, logo or brand copies existing intellectual property.',
    'Narration fits its scene and does not spill into the next cut.',
    'Music is royalty-free or licensed; no popular songs.',
  ],
});

const rowLine = (field, row) => `${row.locked ? 'LOCKED (keep exactly, whatever the topic)' : 'HINT (adapt to the topic)'} · ${ROW_NAMES[field]}: ${row.text}`;

/** Base beats rescaled to the style's length (a 45 s copy of a 30 s preset keeps its shape). */
function scaledBaseBeats(base, totalSeconds) {
  const factor = totalSeconds / base.rules.totalSeconds;
  return base.card.beats.map(beat => ({ ...beat, t_start: round1(beat.t_start * factor), t_end: round1(beat.t_end * factor) }));
}

/**
 * @param {import('../../../../src/lib/contentFactory/styles.ts').CustomStyle} input
 * @returns {import('../plan/schema.mjs').FormatCard}
 */
export function buildStyleFormat(input) {
  const checked = sanitizeStyle(input);
  if (!checked.ok) return null;
  const style = checked.style;
  const base = style.baseFormatId ? resolveFormat(style.baseFormatId) : null;
  const world = base ?? GENERIC;
  const sceneCount = styleSceneCount(style);
  let beats;
  if (style.beats.length && base && style.beats.length === base.card.beats.length) {
    // The preset's own strip (maybe retimed): keep its rich beat notes.
    beats = base.card.beats.map((beat, index) => ({ ...beat, t_start: style.beats[index].start, t_end: style.beats[index].end }));
  } else if (style.beats.length) {
    beats = style.beats.map(beat => ({ t_start: beat.start, t_end: beat.end, purpose: beat.label || 'scene', shotType: '', camera: '', motion: beat.video ? 'video' : 'still' }));
  } else if (base) {
    beats = scaledBaseBeats(base, style.totalSeconds);
  } else {
    beats = styleBeats(style, index => index === 0 ? 'hook' : `scene ${index + 1}`).map(beat => ({ t_start: beat.start, t_end: beat.end, purpose: beat.label, shotType: '', camera: '', motion: beat.video ? 'video' : 'still' }));
  }
  const videoMax = Math.max(style.videoScenes, base ? base.rules.videoScenes.max : Math.min(6, Math.ceil(sceneCount.max / 3)));
  const rows = style.rows;
  const lookChanged = base && rows.look.text.trim() && !base.stylePrompt.toLowerCase().includes(rows.look.text.trim().toLowerCase());
  const rules = {
    ...(base?.rules ?? {
      durationToleranceSec: 0.5, aspectRatio: '9:16', videoClipBillSec: 5, narrationWordsPerSec: 2.5,
      onScreenTextMaxChars: 40, hookTextMaxChars: 40, narrationMaxChars: 90, charactersPerScene: 2,
      characters: { min: 1, max: 4 }, identityAnchors: { min: 3, max: 6 }, landmarksPerScene: { min: 1 }, nextEpisodeSuggestions: { max: 3 },
    }),
    totalSeconds: style.totalSeconds,
    sceneCount,
    sceneDurationSec: { min: style.sceneSec.min, max: style.sceneSec.max },
    videoScenes: { min: 0, max: videoMax, preferred: Math.min(style.videoScenes, videoMax) },
  };
  return Object.freeze({
    id: `custom-${(style.id === 'draft' ? 'draft' : style.id).replace(/[^a-zA-Z0-9_-]/g, '')}`.slice(0, 80),
    version: 1,
    title: style.name,
    description: style.description || (base ? `Custom copy of ${base.title}` : 'Custom short-form style'),
    tags: [...(base?.tags ?? []), 'custom'],
    rules,
    roles: [...world.roles],
    zones: [...world.zones],
    motionIfStill: [...world.motionIfStill],
    setting: world.setting,
    card: {
      ...(base?.card ?? {}),
      bpm: style.bpm,
      beats,
      hookPattern: rows.hook.text || base?.card.hookPattern || 'Open on the most surprising moment; the first 2 s read with the sound off.',
      pacing: `${rows.tempo.text ? `${rows.tempo.text}. ` : ''}${style.bpm} BPM grid; scenes ${style.sceneSec.min}–${style.sceneSec.max} s; ${sceneCount.min}–${sceneCount.max} scenes in ${style.totalSeconds} s.`,
      captionStyle: rows.captions.text || base?.card.captionStyle || 'Bold sans-serif, white with black outline, top 18–35% band. Text is added in the montage.',
      colorGrade: rows.look.text || base?.card.colorGrade || '',
      cameraLanguage: rows.camera.text,
      transitions: base?.card.transitions ?? 'Hard cuts on the beat; short white flash on drops; no dissolves.',
      sfxPalette: [...(base?.card.sfxPalette ?? GENERIC.sfxPalette)],
      music: `${rows.audio.text ? `${rows.audio.text}. ` : ''}Royalty-free or licensed track only, never a popular song. ${style.bpm} BPM.`,
    },
    stylePrompt: base
      ? (lookChanged ? `${rows.look.text}. Setting: ${base.setting.place}, ${base.setting.timeOfDay}.` : base.stylePrompt)
      : (rows.look.text ? `${rows.look.text}. ${GENERIC.stylePrompt}` : GENERIC.stylePrompt),
    characterSheetStylePrompt: world.characterSheetStylePrompt,
    negativePrompt: world.negativePrompt,
    guidance: [
      ...STYLE_FIELDS.filter(field => rows[field].text).map(field => rowLine(field, rows[field])),
      ...world.guidance.filter(line => !/140 BPM|9\.0 s and 18\.0 s/.test(line) || (style.bpm === 140 && style.totalSeconds === 30)),
    ],
    qaChecklist: world.qaChecklist.map(line => line.replace(/Total 30\.0 ± 0\.5 s; no scene over 3\.5 s except the final one\./, `Total ${style.totalSeconds}.0 ± 0.5 s; scenes ${style.sceneSec.min}–${style.sceneSec.max} s.`)),
    style,
  });
}

/** The format a project plans with: its own style in the custom/suggest/reel modes, else the preset, else (stilsiz) the free card for its length. */
export function projectFormat(project) {
  if (project && STYLE_DRAFT_MODES.includes(project.styleMode) && project.style) return buildStyleFormat(project.style);
  return resolveFormat(planFormatId(project));
}

/** The format a stored plan was written for (custom styles travel with the plan state). */
export const planStateFormat = state => state?.style ? buildStyleFormat(state.style) : resolveFormat(state?.formatId);
