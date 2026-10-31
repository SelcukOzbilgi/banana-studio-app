// Fork: episode plan → HyperFrames timeline (hyperframes/timeline.mjs).
//
// Pure: no disk, no network, no clock. The caller says where each scene's
// media is (`media`) and which audio files exist (`audio`); everything the
// timeline cannot carry comes back as `warnings` (shown in the panel) or as
// `cues` (sound effects and music notes without a file yet).
//
// Mapping:
//   scenes[]        back to back from 0 s, in plan order; durations rounded to 1/1000 s
//   kind            'video' only when a clip file is given; a video scene without its
//                   clip plays its still (or placeholder) with motion, plus a warning
//   motionIfStill   → scene.motion (unknown names fall back to ken-burns-in + warning)
//   speedRamp       not applied (HyperFrames has no in-clip ramps); warning per scene
//   onScreenText    → scene.caption (hook style); scene 1 falls back to plan.hookText
//   narration       → scene.subtitle; with a narration file → audio track (role narration)
//   sfx             → audio track when a file is given for that name, otherwise a cue
//   musicCue/drops  → cues; plan music file → one music track that ducks under narration
//   transition      cut, except: flash sfx → flash, whoosh sfx → whip (see TRANSITION_BY_SFX)

import { ID_PATTERN, LIMITS } from './hyperframes/timeline.mjs';
import { MOTION_NAMES, MOTION_PRESETS } from './hyperframes/presets.mjs';

/** Draft label layer in the preview: the scene's beat over its placeholder frame. */
export const BEAT_LABEL_PREFIX = 'beat-';
/** Hook text is the bold text of the first 2 s (format rule). */
export const HOOK_SECONDS = 2;
export const TRANSITION_BY_SFX = Object.freeze({ white_flash_whoosh: 'flash', wind_whoosh_doppler: 'whip' });

const HEX = /^#[0-9a-fA-F]{6}$/;
const round3 = value => Math.round(value * 1000) / 1000;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clip = (text, max = LIMITS.textChars) => {
  if (typeof text !== 'string') return null;
  // Control characters would make the timeline reject the whole text.
  const clean = text.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

const warning = (sceneId, code, en, tr) => ({ sceneId, code, en, tr });

/** Timeline-safe scene id; plan ids are s01… already, anything else gets s<index>. */
function sceneIds(scenes) {
  const seen = new Set();
  return scenes.map((scene, i) => {
    let id = typeof scene?.id === 'string' ? scene.id.trim().toLowerCase() : '';
    if (!ID_PATTERN.test(id) || seen.has(id)) id = `s${String(i + 1).padStart(2, '0')}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    return id;
  });
}

/**
 * @param {any} plan episode plan (plan/schema.mjs)
 * @param {{
 *   media?: Record<string, { still?: string, video?: string, mediaStartSec?: number, playbackRate?: number } | undefined>,  // by plan scene id; absolute paths
 *   audio?: { narration?: Record<string, string>, sfx?: Record<string, string>, music?: string | null },
 *   beatLabels?: boolean,   // draft preview: show "S01 · beat" over each scene
 *   fps?: number,
 * }} [options]
 * @returns {{ timeline: object, warnings: {sceneId:string|null, code:string, en:string, tr:string}[], cues: {sceneId:string, startSec:number, kind:'sfx'|'music', name:string}[] }}
 */
export function planToTimeline(plan, { media = {}, audio = {}, beatLabels = false, fps = 30 } = {}) {
  if (!isObject(plan) || !Array.isArray(plan.scenes) || !plan.scenes.length) throw Object.assign(new Error('The plan has no scenes.'), { code: 'no_scenes' });
  const warnings = [];
  const cues = [];
  const characters = new Map((Array.isArray(plan.characters) ? plan.characters : []).filter(isObject).map(c => [c.id, c]));
  const ids = sceneIds(plan.scenes);
  const narrationFiles = isObject(audio.narration) ? audio.narration : {};
  const sfxFiles = isObject(audio.sfx) ? audio.sfx : {};
  const tracks = [];
  const texts = [];

  let cursor = 0;
  const scenes = plan.scenes.map((scene, i) => {
    const id = ids[i];
    const planId = typeof scene?.id === 'string' ? scene.id : id;
    let durationSec = Number(scene?.durationSec);
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      warnings.push(warning(planId, 'bad_duration', 'Scene has no valid duration; using 1 s.', 'Sahnenin geçerli süresi yok; 1 sn kullanıldı.'));
      durationSec = 1;
    }
    durationSec = round3(durationSec);
    const startSec = round3(cursor);
    cursor += durationSec;

    const files = isObject(media[planId]) ? media[planId] : {};
    const wantsVideo = scene?.kind === 'video';
    const kind = wantsVideo && files.video ? 'video' : 'still';
    const src = kind === 'video' ? files.video : files.still;
    if (!src) warnings.push(warning(planId, 'no_media', 'No image for this scene yet.', 'Bu sahnenin görseli henüz yok.'));
    if (wantsVideo && kind === 'still') warnings.push(warning(planId, 'video_as_still', 'Video clip not generated yet; the still is shown with motion.', 'Video klip henüz üretilmedi; durağan görsel hareketle gösteriliyor.'));

    let motion;
    if (kind === 'video') motion = 'none';
    else {
      const asked = scene?.motionIfStill;
      if (typeof asked === 'string' && MOTION_NAMES.includes(asked) && MOTION_PRESETS[asked].kinds.includes('still')) motion = asked;
      else {
        motion = 'ken-burns-in';
        if (asked != null && !wantsVideo) warnings.push(warning(planId, 'unknown_motion', `Motion "${asked}" is not available; using ken-burns-in.`, `"${asked}" hareketi yok; ken-burns-in kullanıldı.`));
      }
    }

    const ramp = clip(scene?.speedRamp, 200);
    if (ramp) warnings.push(kind === 'video' || wantsVideo
      ? warning(planId, 'speed_ramp_skipped', `Speed ramp inside the video clip is not applied: ${ramp}`, `Video klip içindeki hız rampası uygulanmadı: ${ramp}`)
      : warning(planId, 'speed_ramp_skipped', `Speed ramp is not applied to stills: ${ramp}`, `Hız rampası durağan sahneye uygulanmadı: ${ramp}`));

    const sfx = Array.isArray(scene?.sfx) ? scene.sfx.filter(name => typeof name === 'string' && name) : [];
    const transition = i === 0 ? 'cut' : sfx.map(name => TRANSITION_BY_SFX[name]).find(Boolean) ?? 'cut';

    const accent = (Array.isArray(scene?.characterIds) ? scene.characterIds : []).map(cid => characters.get(cid)?.signatureColor).find(c => typeof c === 'string' && HEX.test(c)) ?? null;
    const onScreen = clip(scene?.onScreenText) ?? (i === 0 ? clip(plan.hookText) : null);
    const caption = onScreen ? {
      text: onScreen, style: 'hook',
      ...(accent ? { accentColor: accent, accentWords: onScreen.split(/\s+/).filter(w => w.length > 2 && w === w.toLocaleUpperCase('tr') && /\p{L}/u.test(w)).slice(0, 6) } : {}),
      ...(i === 0 && !clip(scene?.onScreenText) ? { durationSec: Math.min(HOOK_SECONDS, durationSec) } : {}),
    } : null;
    const narration = clip(scene?.narration);
    const subtitle = narration ? { text: narration, style: 'subtitle' } : null;

    if (narration && typeof narrationFiles[planId] === 'string') tracks.push({ id: `vo-${id}`, role: 'narration', src: narrationFiles[planId], startSec, durationSec });
    sfx.forEach((name, n) => {
      if (typeof sfxFiles[name] === 'string') tracks.push({ id: `sfx-${id}-${n}`, role: 'sfx', src: sfxFiles[name], startSec, gain: 0.9 });
      else cues.push({ sceneId: planId, startSec, kind: 'sfx', name });
    });
    const musicCue = clip(scene?.musicCue, 120);
    if (musicCue) cues.push({ sceneId: planId, startSec, kind: 'music', name: musicCue });

    if (beatLabels) {
      const beat = clip(scene?.beat, 120);
      texts.push({ id: `${BEAT_LABEL_PREFIX}${id}`, text: beat ? `${id.toUpperCase()} · ${beat}` : id.toUpperCase(), startSec, durationSec, style: 'subtitle', position: 'center', color: '#ffffff' });
    }

    // A trimmed clip (av/mix.mjs clipTiming) plays from its in point at the speed that fills the scene.
    const trim = kind === 'video' ? {
      ...(Number.isFinite(files.mediaStartSec) && files.mediaStartSec > 0 ? { mediaStartSec: round3(files.mediaStartSec) } : {}),
      ...(Number.isFinite(files.playbackRate) && files.playbackRate > 0 && files.playbackRate !== 1 ? { playbackRate: Math.min(10, Math.max(0.1, files.playbackRate)) } : {}),
    } : {};
    return {
      id, kind, src: src ?? null, startSec, durationSec, motion, transition, ...trim,
      ...(caption ? { caption } : {}),
      ...(subtitle ? { subtitle } : {}),
    };
  });

  const totalSec = round3(cursor);
  const target = Number(plan.durationSec);
  if (Number.isFinite(target) && Math.abs(target - totalSec) > 0.5) warnings.push(warning(null, 'duration_mismatch', `Scenes add up to ${totalSec} s, the plan says ${target} s.`, `Sahneler toplam ${totalSec} sn, plan ${target} sn diyor.`));

  for (const drop of Array.isArray(plan.audio?.drops) ? plan.audio.drops : []) {
    if (!Number.isFinite(drop) || drop < 0 || drop >= totalSec) continue;
    const index = scenes.findIndex(s => drop >= s.startSec && drop < s.startSec + s.durationSec);
    cues.push({ sceneId: plan.scenes[index]?.id ?? ids[index], startSec: round3(drop), kind: 'music', name: 'drop' });
  }
  const hasNarration = tracks.some(t => t.role === 'narration');
  if (typeof audio.music === 'string' && audio.music) tracks.push({ id: 'music', role: 'music', src: audio.music, startSec: 0, gain: 0.8, fadeOutSec: Math.min(1, totalSec / 4), ...(hasNarration ? { duck: true } : {}) });
  cues.sort((a, b) => a.startSec - b.startSec);

  const aspect = ['9:16', '16:9', '1:1', '4:5'].includes(plan.aspectRatio) ? plan.aspectRatio : '9:16';
  return {
    timeline: {
      version: 1, fps, aspect, durationSec: totalSec, background: '#000000',
      lang: plan.language === 'en' ? 'en' : 'tr',
      scenes, texts, audio: tracks,
    },
    warnings, cues,
  };
}
