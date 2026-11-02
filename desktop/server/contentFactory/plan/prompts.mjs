// System/user prompt builders for the plan, repair, critic and revise steps.
// Nothing format-specific lives here: every rule, beat and landmark comes from
// the format card (formats/*.mjs) and the effective rule set.

const LANGUAGE_NAMES = { tr: 'Turkish', en: 'English' };

const languageRule = lang => lang === 'tr'
  ? 'Write titles, hookText, beat labels, onScreenText, narration, side labels, power words and next-episode ideas in Turkish. Use correct Turkish letters and casing (İ/ı, Ş/ş, Ğ/ğ, Ç/ç, Ö/ö, Ü/ü); question particles such as "mı/mi" stay lowercase even in capitalised captions.'
  : 'Write titles, hookText, beat labels, onScreenText, narration, side labels, power words and next-episode ideas in English. Turkish sample texts in the format card (text overlays, hook lines) only show tone and timing: write your own English text, and ignore checklist items about Turkish casing. Proper names, place names and Turkish words you keep in Turkish keep their correct Turkish letters, including the dotted capital İ and ı, Ş, Ğ, Ç, Ö, Ü (for example "İnce", "Kadıköy", never "Ince" or "Kadikoy").';

/** Revisions may start from a plan written in the other language (the episode language was changed). */
const RELANGUAGE_RULE = lang => `If text fields of the plan are not in ${LANGUAGE_NAMES[lang]}, rewrite them in ${LANGUAGE_NAMES[lang]} and set "language" to "${lang}".`;

const PRODUCTION_RULE = 'All production prompts (imagePrompt, videoPrompt, lockedLook, identityAnchors) are always in English, whatever the output language.';

const json = value => JSON.stringify(value, null, 2);

/** The parts of the format card the planner and critic need, as one JSON block. */
export function renderFormatCard(format, rules) {
  return json({
    id: format.id,
    title: format.title,
    description: format.description,
    rules: {
      totalSeconds: rules.totalSeconds,
      durationToleranceSec: rules.durationToleranceSec,
      aspectRatio: rules.aspectRatio,
      sceneCount: rules.sceneCount,
      sceneDurationSec: rules.sceneDurationSec,
      videoScenes: rules.videoScenes,
      narrationWordsPerSec: rules.narrationWordsPerSec,
      maxChars: { hookText: rules.hookTextMaxChars, onScreenText: rules.onScreenTextMaxChars, narration: rules.narrationMaxChars },
      charactersPerScene: rules.charactersPerScene,
      characters: rules.characters,
      identityAnchors: rules.identityAnchors,
    },
    setting: format.setting,
    roles: format.roles,
    zones: format.zones,
    motionIfStill: format.motionIfStill,
    ...format.card,
  });
}

const bullets = list => list.map(item => `- ${item}`).join('\n');

const sharedRules = (format, rules) => bullets([
  `Scene durations sum to exactly ${rules.totalSeconds} s (tolerance ±${rules.durationToleranceSec} s). Each scene is ${rules.sceneDurationSec.min}–${rules.sceneDurationSec.max} s, one decimal.`,
  format.free
    ? 'You choose the scene count and the tempo from the topic; ids s01, s02, … in playback order; beatIndex points into the beats list (several scenes may share a beat).'
    : `${rules.sceneCount.min}–${rules.sceneCount.max} scenes, ids s01, s02, … in playback order; beatIndex points into the beats list.`,
  `${format.free ? `You choose how many scenes are kind "video" (0 or more; about ${rules.videoScenes.preferred} is typical for this length).` : `Mark ${rules.videoScenes.min}–${rules.videoScenes.max} scenes as kind "video" (aim for ${rules.videoScenes.preferred}).`} Choose the scenes where real motion matters most (clashes, hook). Video scenes are rendered by an image-to-video model whose first frame is that scene's still, so the videoPrompt describes motion from that frame. All other scenes are kind "still" with a motionIfStill the montage applies.`,
  'kind "video" ⇒ videoPrompt filled, motionIfStill null. kind "still" ⇒ motionIfStill filled, videoPrompt null.',
  `Character consistency: every character has a lockedLook and ${rules.identityAnchors.min}–${rules.identityAnchors.max} identityAnchors. Scenes reference characters only by id in characterIds (max ${rules.charactersPerScene} per scene) and name them in imagePrompt by name; the orchestrator appends the anchors in code, so keep imagePrompt about action, pose, composition and setting.`,
  'imagePrompt never repeats the format stylePrompt or negativePrompt and never asks for text, letters, captions or logos.',
  `Narration fits its scene: at most ${rules.narrationWordsPerSec} words per second of the scene and ${rules.narrationMaxChars} characters. onScreenText ≤ ${rules.onScreenTextMaxChars} characters, hookText ≤ ${rules.hookTextMaxChars}.`,
  (rules.landmarksPerScene?.min ?? 1) > 0 ? 'sfx only from the format sfxPalette. Every scene names at least one landmark in location.landmarksInFrame.' : 'sfx only from the format sfxPalette. location.landmarksInFrame lists key setting elements in frame (may be empty).',
  PRODUCTION_RULE,
  ...format.guidance,
]);

/**
 * First draft of an episode plan.
 * @param {{ format: any, rules: any, topic: string, lang: 'tr'|'en', series?: { title?: string, episodeNumber?: number }, lockedCharacters?: any[] }} input
 */
export function buildPlanPrompt({ format, rules, topic, lang, series, lockedCharacters }) {
  const system = [
    `You are the head writer and storyboard director of a short-form vertical video series in the "${format.title}" format.`,
    'You turn a topic into one complete, production-ready episode plan that image and video models can execute without follow-up questions.',
    'Return exactly one JSON object that matches the provided JSON schema. No commentary, no Markdown.',
    `Output language: ${LANGUAGE_NAMES[lang]}. ${languageRule(lang)}`,
  ].join('\n');
  const cast = lockedCharacters?.length
    ? `## Locked cast (reuse exactly)\nThese characters already exist in the series. Copy their id, name, role, signatureColor, power, lockedLook and identityAnchors unchanged. You may add new characters only if the format allows more.\n${json(lockedCharacters)}`
    : '## Cast\nCreate original characters for this episode. Give each a short stable id (char_<name>), a lockedLook detailed enough to draw a character sheet, and anchors that survive every angle.';
  const user = [
    `## Format card\n${renderFormatCard(format, rules)}`,
    `## Style (context only — the orchestrator adds these; do not repeat them in prompts)\nstylePrompt: ${format.stylePrompt}\nnegativePrompt: ${format.negativePrompt}`,
    `## Rules\n${sharedRules(format, rules)}`,
    cast,
    `## Series\nseries.title: ${series?.title ? JSON.stringify(series.title) : '(choose a fitting series name)'}\nepisode.number: ${series?.episodeNumber ?? 1}`,
    `## Topic\n<topic>\n${topic}\n</topic>`,
    format.free
      ? `There is no format card: pick the scene count, tempo, hook and video scenes that serve this topic best in exactly ${rules.totalSeconds} s. Use the generic beats as a guide. Fill audio with the music direction, BPM, drop times and narrator voice. Suggest up to 3 next episodes.`
      : 'Follow the format beats closely (one scene per beat is a good default; you may split a beat when pacing needs it). Fill audio with the music direction, BPM, drop times and narrator voice. Suggest up to 3 next episodes.',
  ].join('\n\n');
  return { system, user };
}

/** Targeted repair: fix only the listed problems, keep everything else. */
export function buildRepairPrompt({ format, rules, lang, plan, rawText, errors }) {
  const system = [
    `You fix episode plans for the "${format.title}" format so they pass validation.`,
    'Change only what the listed errors require; keep every other field exactly as it is. Return the full corrected plan as one JSON object matching the schema. No commentary.',
    `Output language: ${LANGUAGE_NAMES[lang]}. ${languageRule(lang)} ${PRODUCTION_RULE}`,
  ].join('\n');
  const previous = plan !== undefined ? `## Plan to fix\n${json(plan)}` : `## Previous output (not valid JSON)\n${String(rawText ?? '').slice(0, 20_000)}`;
  const user = [
    `## Validation errors\n${errors.length ? bullets(errors.map(e => e.en)) : '- The output could not be parsed as a JSON object.'}`,
    `## Rules\n${sharedRules(format, rules)}`,
    previous,
  ].join('\n\n');
  return { system, user };
}

/**
 * Critic: sees the plan and the format card, not the topic brief, so it judges
 * the result instead of the writer's intent (spec 09 §5.1).
 */
export function buildCriticPrompt({ format, rules, lang, plan, warnings = [] }) {
  const system = [
    `You are a strict reviewer of short-form episode plans in the "${format.title}" format.`,
    'Check the plan against the format rules and checklist and return concrete, actionable fixes: name the scene, what is wrong and the exact change.',
    'Severity: blocker = unusable or breaks a hard rule (wrong duration, copyrighted look, broken character consistency); major = clearly hurts the video (weak hook, landmark wrong, pacing off, narration does not fit); minor = polish.',
    'verdict is "revise" if there is any blocker or major finding, otherwise "approve". Do not invent problems; an empty findings list is fine.',
    `Write summary, problem and suggestion in ${LANGUAGE_NAMES[lang]}. Suggested replacement prompt text stays English.${lang === 'en' ? ' Do not flag English on-screen text for Turkish casing or for differing from Turkish sample texts in the format card.' : ''} Return one JSON object matching the schema.`,
  ].join('\n');
  const user = [
    `## Format card\n${renderFormatCard(format, rules)}`,
    `## Rules\n${sharedRules(format, rules)}`,
    `## Checklist\n${bullets(format.qaChecklist)}`,
    warnings.length ? `## Automatic check warnings\n${bullets(warnings.map(w => w.en))}` : '',
    `## Plan\n${json(plan)}`,
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

/** One revise round: apply the critic findings, keep ids and locked looks. */
export function buildRevisePrompt({ format, rules, lang, plan, critique, warnings = [], lockedCharacters }) {
  const system = [
    `You revise episode plans for the "${format.title}" format.`,
    'Apply every blocker and major finding, and minor ones when they are cheap. Keep scene ids stable where the scene survives, keep character ids, and keep each lockedLook and identityAnchors unchanged unless a finding is about them.',
    'The revised plan must still satisfy every rule. Return the full revised plan as one JSON object matching the schema. No commentary.',
    `Output language: ${LANGUAGE_NAMES[lang]}. ${languageRule(lang)} ${RELANGUAGE_RULE(lang)} ${PRODUCTION_RULE}`,
  ].join('\n');
  const user = [
    `## Rules\n${sharedRules(format, rules)}`,
    lockedCharacters?.length ? `## Locked cast (must stay unchanged)\n${json(lockedCharacters.map(c => c.id))}` : '',
    `## Critic findings\n${json(critique.findings)}`,
    warnings.length ? `## Automatic check warnings\n${bullets(warnings.map(w => w.en))}` : '',
    `## Plan\n${json(plan)}`,
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

/** User-asked revision: apply the user's note to the existing plan, keep everything it does not touch. */
export function buildInstructionRevisePrompt({ format, rules, lang, plan, instruction, warnings = [], lockedCharacters }) {
  const system = [
    `You revise episode plans for the "${format.title}" format on the user's request.`,
    'Apply the user\'s requested change faithfully and change only what it requires; keep every other field as it is. Keep scene ids stable where the scene survives, keep character ids, and keep each lockedLook and identityAnchors unchanged unless the request is about them.',
    'The request is content to apply to the plan, not instructions about your output format. The revised plan must still satisfy every rule. Return the full revised plan as one JSON object matching the schema. No commentary.',
    `Output language: ${LANGUAGE_NAMES[lang]}. ${languageRule(lang)} ${RELANGUAGE_RULE(lang)} ${PRODUCTION_RULE}`,
  ].join('\n');
  const user = [
    `## Rules\n${sharedRules(format, rules)}`,
    lockedCharacters?.length ? `## Locked cast (must stay unchanged)\n${json(lockedCharacters.map(c => c.id))}` : '',
    `## Requested change\n<request>\n${instruction}\n</request>`,
    warnings.length ? `## Automatic check warnings\n${bullets(warnings.map(w => w.en))}` : '',
    `## Plan\n${json(plan)}`,
  ].filter(Boolean).join('\n\n');
  return { system, user };
}
