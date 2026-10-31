// "Stilsiz (serbest)" mode: no format card from the user, so the engine plans
// against this generic card. The planner picks scene count, tempo, hook and
// video scenes; validation keeps only the chosen total length, readable
// captions that fit the safe area and the schema's structural basics.
// One card per offered length (15/30/45/60 s), id `free-<seconds>`.

export const FREE_DURATIONS = Object.freeze([15, 30, 45, 60]);
export const FREE_FORMAT_PREFIX = 'free-';

const cache = new Map();

/** `free-<seconds>` for an offered length; anything else falls back to 30 s. */
export const freeFormatId = durationSec => `${FREE_FORMAT_PREFIX}${FREE_DURATIONS.includes(durationSec) ? durationSec : 30}`;

/** Returns the generic card for `free-<seconds>`, or null for any other id. */
export function freeFormat(id) {
  if (typeof id !== 'string' || !id.startsWith(FREE_FORMAT_PREFIX)) return null;
  const seconds = Number(id.slice(FREE_FORMAT_PREFIX.length));
  if (!FREE_DURATIONS.includes(seconds)) return null;
  if (!cache.has(seconds)) cache.set(seconds, build(seconds));
  return cache.get(seconds);
}

function build(seconds) {
  const maxScenes = Math.ceil(seconds / 0.5);
  return Object.freeze({
    id: freeFormatId(seconds),
    version: 1,
    free: true,
    title: 'Serbest (stilsiz)',
    description: `Free-form ${seconds} s vertical short: the planner chooses tempo, scene count, hook and look from the topic.`,
    tags: ['free', 'stilsiz'],
    rules: {
      totalSeconds: seconds,
      durationToleranceSec: 0.5,
      aspectRatio: '9:16',
      // Wide on purpose: the planner decides; only the total length is a hard rule.
      sceneCount: { min: 1, max: maxScenes },
      sceneDurationSec: { min: 0.5, max: seconds },
      videoScenes: { min: 0, max: maxScenes, preferred: Math.max(1, Math.round(seconds / 10)) },
      videoClipBillSec: 5,
      // Caption limits keep text readable inside the safe area (≤ 2 lines).
      narrationWordsPerSec: 2.5,
      onScreenTextMaxChars: 40,
      hookTextMaxChars: 40,
      narrationMaxChars: 90,
      charactersPerScene: 4,
      characters: { min: 0, max: 8 },
      identityAnchors: { min: 1, max: 8 },
      landmarksPerScene: { min: 0 },
      nextEpisodeSuggestions: { max: 3 },
    },
    roles: ['lead', 'rival', 'sidekick', 'mascot', 'narrator', 'mystery', 'other'],
    zones: ['left', 'center', 'right', 'split', 'full_frame'],
    motionIfStill: ['ken-burns-in', 'ken-burns-out', 'parallax', 'shake', 'zoom-punch', 'impact-flash', 'whip-pan'],
    setting: {
      place: 'chosen by the planner from the topic',
      timeOfDay: 'chosen by the planner',
      composition: 'Vertical 9:16, subject in the middle third; keep the top 18%, right 15% and bottom 22% free of key action (captions and platform UI).',
    },
    card: {
      beats: [
        { purpose: 'hook (first 1.5 s): open on the most striking moment or question; readable with the sound off' },
        { purpose: 'setup: who or what, and the stakes' },
        { purpose: 'build: escalation, contrast or reveal' },
        { purpose: 'turn or payoff' },
        { purpose: 'cliffhanger or comment call-to-action' },
      ],
      hookPattern: 'Within the first 1.5 s the viewer must understand what the video is about and why to keep watching, with the sound off.',
      pacing: `Choose the tempo from the topic. Total ${seconds} s; faster cuts in the hook and the climax, a deliberate breath before the payoff.`,
      captionStyle: 'Bold sans-serif, white fill with a dark outline, max 2 lines and 3–4 words per line, in the 18–35% band from the top. Narration subtitles above the bottom 22%. Right 15% and bottom 20% stay clear (platform UI). Text is added in the montage, never drawn by the image model.',
      sfxPalette: ['whoosh', 'impact_hit', 'bass_drop', 'riser_1s', 'pop', 'click', 'swoosh_transition', 'crowd_gasp_short', 'heartbeat_low', 'ding', 'record_scratch', 'ambient_room'],
      music: 'Royalty-free or licensed track only, never a popular song. Genre and BPM chosen to fit the topic.',
    },
    stylePrompt: 'Vertical 9:16 composition with the subject in the middle third, clean readable shapes, strong silhouette, consistent art style and colour palette across all scenes.',
    characterSheetStylePrompt: 'Character design sheet, flat neutral light-grey background, even soft lighting, full body front view, side view and back view plus one close-up face, same outfit in every view, no background scenery.',
    negativePrompt: 'text, letters, captions, watermark, logo, signature, subtitles, existing copyrighted characters, mascots or franchise costumes, brand logos, celebrity likeness, extra limbs, extra fingers, fused hands, deformed face, blurry, low resolution, jpeg artifacts, duplicate character, gore',
    guidance: [
      'There is no fixed format: choose the scene count, tempo, hook and which scenes are video from the topic. Fewer, stronger scenes beat many weak ones.',
      'Pick ONE visual art style that fits the topic and open every imagePrompt with the same short style phrase so all scenes match.',
      'The hook lands in the first 1.5 s: the first scene shows the conflict or the question immediately.',
      'On-screen text is short and readable (≤ 2 lines); it sits in the caption band, never in the right 15% or bottom 20%.',
      'Characters, mascots and brands are ORIGINAL. No resemblance to existing characters, mascots, logos, franchises or real people.',
      'Every recurring character keeps the same look, colours and identity anchors in every scene.',
      'End with a cliffhanger or a comment call-to-action.',
    ],
    qaChecklist: [
      'Hook: the first 1.5 s read clearly with the sound off and give a reason to keep watching.',
      'Readable text: hookText and onScreenText are short (≤ 2 lines), never overlapping key action or platform UI.',
      'Character consistency: identityAnchors are restated or clearly implied in every scene that shows the character; colours never swap.',
      'Ends with a cliffhanger or a clear comment call-to-action.',
      'No copying of known IP: no existing characters, mascots, logos, brand designs, franchise costumes or celebrity likeness.',
      'One consistent art style across all imagePrompts.',
      'Pacing fits the topic; scene lengths sum to the target duration.',
      'Narration fits its scene (~2.5 words/s) and does not spill into the next cut.',
      'Video scenes are where real motion matters most; their videoPrompt describes motion from the first frame.',
      'Music is royalty-free or licensed; no popular songs.',
    ],
  });
}
