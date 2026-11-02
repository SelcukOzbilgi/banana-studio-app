// Fork: Content Factory sound generation (step 5), pure. What one Wiro audio
// request is, per mix track (av/mix.mjs mixSlots): a narration line through
// ElevenLabs Eleven v4 (TTS), the music bed through Google Lyria 3, a sound cue
// through ElevenLabs Sound Effects v3. Field names come from the Wiro model
// schemas (read 2026-11-02). Prices live in generate/store.mjs (FACTORY_AUDIO).
// No disk, no network, no clock.

/** Eleven v4 voices on Wiro (the `voice` select). */
export const TTS_VOICES = Object.freeze(['adam', 'alice', 'bella', 'bill', 'brian', 'callum', 'charlie', 'chris', 'daniel', 'eric', 'george',
  'harry', 'jessica', 'laura', 'liam', 'lily', 'matilda', 'river', 'roger', 'sarah', 'will']);
export const DEFAULT_VOICE = 'brian';
export const isVoice = value => typeof value === 'string' && TTS_VOICES.includes(value);
/** Eleven v4 reads at most this many prompt characters; every one is billed. */
export const TTS_MAX_CHARS = 10_000;
/** Sound Effects v3 accepts 1..30 s. */
export const SFX_SECONDS = Object.freeze([1, 30]);
export const AUDIO_OUTPUT_FORMAT = 'mp3_44100_128';
/** Lyria 3 always returns one 30 s clip; the mix loops it under a longer episode. */
export const MUSIC_CLIP_SEC = 30;

const clean = (text, max) => String(text ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** The exact narration text sent (and billed per character). */
export const narrationText = text => clean(text, TTS_MAX_CHARS);

/** Seconds of a sound cue: its scene's length (a cue has no length of its own), rounded up, inside 1..30. */
export function sfxSeconds(sceneDurationSec) {
  const [min, max] = SFX_SECONDS;
  const seconds = Number.isFinite(sceneDurationSec) && sceneDurationSec > 0 ? Math.ceil(sceneDurationSec - 1e-9) : min;
  return Math.min(max, Math.max(min, seconds));
}

/** A cue name from the plan ("bass_hit_808") as a short sound description. */
export const sfxPrompt = name => clean(String(name ?? '').replace(/[_-]+/g, ' '), 400) || 'impact';

/** The music bed's prompt: style, tempo and mix notes from the plan, never vocals. */
export function musicPrompt(plan) {
  const style = clean(plan?.audio?.musicStyle, 400);
  const bpm = Number.isFinite(plan?.audio?.bpm) && plan.audio.bpm > 0 ? `${Math.round(plan.audio.bpm)} BPM.` : '';
  const notes = clean(plan?.audio?.mixNotes, 200);
  return [style ? `${style}.` : '', bpm, notes ? `Mood and mix: ${notes}.` : '', 'Instrumental only, no vocals.'].filter(Boolean).join(' ').slice(0, 1000);
}

/** Wiro languageCode for the narration: the episode's output language, else the plan's, else auto. */
export function narrationLanguage(project, plan) {
  const lang = project?.outputLang ?? plan?.language ?? null;
  return lang === 'tr' || lang === 'en' ? lang : 'auto';
}

/**
 * The text each generated track is made from (the narration is billed per
 * character of exactly this text). `slot` is one mixSlots entry.
 */
export function audioPromptFor(plan, slot) {
  if (slot.role === 'narration') return narrationText(slot.text);
  if (slot.role === 'sfx') return sfxPrompt(slot.name ?? slot.text);
  return musicPrompt(plan);
}

/**
 * The Wiro Run for one track. `prompt` is the approved text, `seconds` the
 * approved cue length, `voice` the episode's narrator voice.
 * Returns { slug, fields } (all values strings: Wiro reads form fields).
 */
export function audioRun(role, { prompt, seconds = null, voice = DEFAULT_VOICE, languageCode = 'auto' }, models) {
  if (role === 'narration') {
    return { slug: models.narration.slug, fields: { prompt: narrationText(prompt), voice: isVoice(voice) ? voice : DEFAULT_VOICE, outputFormat: AUDIO_OUTPUT_FORMAT,
      languageCode: ['tr', 'en'].includes(languageCode) ? languageCode : 'auto', stability: '0.5' } };
  }
  if (role === 'sfx') {
    return { slug: models.sfx.slug, fields: { prompt: clean(prompt, 400) || 'impact', duration: String(sfxSeconds(seconds)), outputFormat: AUDIO_OUTPUT_FORMAT, loop: 'false' } };
  }
  return { slug: models.music.slug, fields: { prompt: clean(prompt, 1000) || 'Instrumental only, no vocals.' } };
}
