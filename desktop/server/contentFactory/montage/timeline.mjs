// Fork: Content Factory montage (step 6) → HyperFrames timeline. Pure: no
// disk, no network, no clock.
//
// Starts from the plan mapper (planTimeline.mjs: captions, subtitles, cues,
// audio tracks) on the plan's scenes in montage order, then applies the light
// timeline edits (src/lib/contentFactory/montage.ts): durations and clip trims,
// motion per still, transition per cut, caption/subtitle text and position,
// the caption/subtitle switches and the track volumes. Start times are laid
// back to back again after every change.

import { planToTimeline } from '../planTimeline.mjs';
import { MOTION_PRESETS } from '../hyperframes/presets.mjs';
import { DEFAULT_VOLUMES, emptyMontageEdits, orderedSceneIds } from '../../../../src/lib/contentFactory/montage.ts';
import { clipSeconds as requestClipSeconds } from '../av/clips.mjs';
import { audioTracks as mixAudioTracks, clipTiming, mixSlots, normalizeMix } from '../av/mix.mjs';

const round3 = value => Math.round(value * 1000) / 1000;
const warning = (sceneId, code, en, tr) => ({ sceneId, code, en, tr });
/** Length of a clip when its approved attempt does not say: what the clip request asks Seedance for (av/clips.mjs). */
export const clipSeconds = planDurationSec => requestClipSeconds(Number(planDurationSec) || 5);
export const BEAT_LABEL_PREFIX = 'beat-';

/** Plan scene ids, in plan order (only ids the production core also accepts). */
export const planSceneIds = plan => (Array.isArray(plan?.scenes) ? plan.scenes : []).map(scene => scene?.id).filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id));

/**
 * @param {any} plan saved episode plan
 * @param {import('../../../../src/lib/contentFactory/montage.ts').MontageEdits | null} edits
 * @param {{ media?: Record<string, { still?: string, video?: string, clipSec?: number, placeholder?: boolean }>, beatLabels?: boolean, audio?: object, fps?: number,
 *   mix?: object | null, audioFiles?: Record<string, string> }} [options]
 *   media: absolute files by plan scene id; `placeholder` marks a stand-in frame (draft preview only).
 *   mix: the Ses/Video step mix (av/mix.mjs): its clip trims are the default trims, its tracks the sound;
 *   audioFiles: storage key → absolute copy of each picked library file.
 * @returns {{ timeline: object, scenes: object[], warnings: object[], cues: object[], placeholders: string[] }}
 */
export function buildMontageTimeline(plan, edits, { media = {}, beatLabels = false, audio = {}, fps = 30, mix = null, audioFiles = {}, generatedAudio = {} } = {}) {
  const mixState = normalizeMix(mix);
  const montage = edits ?? emptyMontageEdits();
  const ids = planSceneIds(plan);
  const byId = new Map(plan.scenes.map(scene => [scene.id, scene]));
  const order = orderedSceneIds(montage, ids);
  const ordered = { ...plan, scenes: order.map(id => byId.get(id)) };
  const base = planToTimeline(ordered, { media, audio, fps });
  const warnings = base.warnings.filter(w => w.code !== 'duration_mismatch' && w.code !== 'no_media');
  const placeholders = [];
  const texts = [];
  let cursor = 0;

  const scenes = base.timeline.scenes.map((scene, i) => {
    const planScene = ordered.scenes[i];
    const sceneId = planScene.id;
    const edit = montage.scenes[sceneId] ?? {};
    const files = media[sceneId] ?? {};
    if (files.placeholder) placeholders.push(sceneId);
    const isVideo = scene.kind === 'video';
    const clipSec = isVideo ? (files.clipSec ?? clipSeconds(planScene.durationSec)) : null;
    let durationSec = round3(edit.durationSec ?? scene.durationSec);
    // Without a montage trim the Video step's trim applies ([in, out] fills the scene, maybe at another speed).
    const stepTrim = isVideo && edit.trimStartSec == null ? mixState.clips[sceneId] ?? null : null;
    const timing = stepTrim ? clipTiming(stepTrim, durationSec, clipSec) : null;
    const rate = timing?.playbackRate ?? 1;
    let trimStartSec = isVideo ? round3(edit.trimStartSec ?? timing?.mediaStartSec ?? 0) : 0;
    if (isVideo && trimStartSec + durationSec * rate > clipSec + 1e-6) {
      // The clip is only so long: keep the trim, shorten the scene to what is left.
      trimStartSec = Math.min(trimStartSec, round3(clipSec - 0.3));
      durationSec = round3(Math.min(durationSec, (clipSec - trimStartSec) / rate));
      warnings.push(warning(sceneId, 'trim_clamped', `The clip is ${clipSec} s long; the scene was shortened to fit the trim.`, `Klip ${clipSec} sn; sahne kırpmaya sığacak kadar kısaltıldı.`));
    }

    let motion = scene.motion;
    if (edit.motion) {
      if (MOTION_PRESETS[edit.motion]?.kinds.includes(scene.kind)) motion = edit.motion;
      else warnings.push(warning(sceneId, 'motion_kind', `"${edit.motion}" only works on stills; the clip plays without it.`, `"${edit.motion}" yalnız durağan sahnede çalışır; klip onsuz oynar.`));
    }
    const transition = edit.transition ?? scene.transition;

    const textOf = (block, edited, style) => {
      if (edited === null) return null;
      if (edited) {
        const keep = block && block.text === edited.text ? block : {};
        return { ...keep, text: edited.text, style, position: edited.position };
      }
      return block ?? null;
    };
    let caption = montage.captions ? textOf(scene.caption, edit.caption, 'hook') : null;
    let subtitle = montage.subtitles ? textOf(scene.subtitle, edit.subtitle, 'subtitle') : null;
    // A text timed inside the old scene length must still end inside the new one.
    const fit = block => {
      if (!block) return null;
      const out = { ...block };
      if (out.offsetSec && out.offsetSec >= durationSec) delete out.offsetSec;
      if (out.durationSec != null && (out.offsetSec ?? 0) + out.durationSec > durationSec) out.durationSec = round3(durationSec - (out.offsetSec ?? 0));
      return out;
    };
    caption = fit(caption); subtitle = fit(subtitle);

    const startSec = round3(cursor);
    cursor += durationSec;
    if (beatLabels && files.placeholder) {
      const beat = typeof planScene.beat === 'string' ? planScene.beat.replace(/\s+/g, ' ').trim().slice(0, 100) : '';
      texts.push({ id: `${BEAT_LABEL_PREFIX}${scene.id}`, text: beat ? `${scene.id.toUpperCase()} · ${beat}` : scene.id.toUpperCase(), startSec, durationSec, style: 'subtitle', position: 'center', color: '#ffffff' });
    }
    const out = {
      id: scene.id, kind: scene.kind, src: scene.src, startSec, durationSec, motion, transition,
      ...(isVideo ? { mediaStartSec: trimStartSec } : {}),
      ...(isVideo && rate !== 1 ? { playbackRate: rate } : {}),
      ...(caption ? { caption } : {}),
      ...(subtitle ? { subtitle } : {}),
    };
    return { out, info: {
      sceneId, index: i, kind: scene.kind, wantsVideo: planScene.kind === 'video', hasMedia: !!scene.src && !files.placeholder,
      startSec, durationSec, planDurationSec: Number(planScene.durationSec) || durationSec, trimStartSec, clipSec, playbackRate: isVideo ? rate : 1,
      motion, transition,
      caption: caption ? { text: caption.text, position: caption.position ?? 'top' } : null,
      subtitle: subtitle ? { text: subtitle.text, position: subtitle.position ?? 'bottom' } : null,
      beat: typeof planScene.beat === 'string' ? planScene.beat : '',
      edited: !!montage.scenes[sceneId] || montage.order.indexOf(sceneId) !== ids.indexOf(sceneId) && montage.order.length > 0,
    } };
  });

  const totalSec = round3(cursor);
  const volumes = { ...DEFAULT_VOLUMES, ...montage.volumes };
  // planToTimeline's own levels (music 0.8, sfx 0.9) are the defaults; the sliders replace them.
  const planTracks = base.timeline.audio.map(track => ({ ...track, gain: Math.min(3.98, volumes[track.role] ?? 1) }));
  // Narration and sfx sit on their scene: move them with it.
  const sceneStart = new Map(scenes.map(({ out }) => [out.id, out.startSec]));
  for (const track of planTracks) {
    const owner = track.id.match(/^(?:vo|sfx)-([a-z0-9][a-z0-9_-]*?)(?:-\d+)?$/)?.[1];
    if (owner && sceneStart.has(owner)) track.startSec = sceneStart.get(owner);
    if (track.role === 'narration') track.durationSec = scenes.find(({ out }) => out.id === owner)?.out.durationSec ?? track.durationSec;
    if (track.role === 'music' && track.fadeOutSec) track.fadeOutSec = Math.min(1, totalSec / 4);
  }
  // Sound from the Ses step: its own levels, scaled by the montage slider (the default slider keeps them as set).
  const timing = Object.fromEntries(scenes.map(({ info, out }) => [info.sceneId, { startSec: out.startSec, durationSec: out.durationSec }]));
  const sound = mixAudioTracks(plan, mixState, { scenes: timing, totalSec: round3(cursor), fileOf: storagePath => audioFiles[storagePath] ?? null, generated: generatedAudio });
  const scale = role => (volumes[role] ?? 1) / (DEFAULT_VOLUMES[role] || 1);
  const mixed = sound.tracks.map(track => ({ ...track, gain: round3(Math.min(3.98, track.gain * scale(track.role))) }));
  const mixedIds = new Set(mixed.map(track => track.id));
  const audioTracks = [...planTracks.filter(track => !mixedIds.has(track.id)), ...mixed];
  const voiced = new Set(mixSlots(plan).filter(slot => slot.role === 'sfx' && mixedIds.has(slot.id)).map(slot => `${slot.sceneId}|${slot.name}`));
  const cueStart = new Map(scenes.map(({ info, out }) => [info.sceneId, out.startSec]));
  const cues = base.cues.filter(cue => !(cue.kind === 'sfx' && voiced.has(`${cue.sceneId}|${cue.name}`))).filter(cue => cue.kind === 'sfx' || cue.name !== 'drop').map(cue => ({ ...cue, startSec: cueStart.get(cue.sceneId) ?? cue.startSec }));
  for (const cue of base.cues) if (cue.kind === 'music' && cue.name === 'drop' && cue.startSec < totalSec) cues.push(cue);
  cues.sort((a, b) => a.startSec - b.startSec);
  const target = Number(plan.durationSec);
  if (Number.isFinite(target) && Math.abs(target - totalSec) > 0.5) warnings.push(warning(null, 'duration_mismatch', `The montage is ${totalSec} s, the plan says ${target} s.`, `Montaj ${totalSec} sn, plan ${target} sn diyor.`));

  return {
    timeline: { ...base.timeline, durationSec: totalSec, scenes: scenes.map(s => s.out), texts, audio: audioTracks.filter(track => track.gain > 0) },
    scenes: scenes.map(s => s.info),
    warnings, cues, placeholders,
    audioTracks: Object.fromEntries(['narration', 'music', 'sfx'].map(role => [role, audioTracks.filter(track => track.role === role).length])),
  };
}

/** Plain-text montage for the critic: one line per scene with its timing, picture, motion, cut and texts. */
export function describeMontage(plan, built, lang = 'tr') {
  const lines = [
    `Episode: ${plan.episode?.title ?? ''} (${plan.series?.title ?? ''}) · ${plan.aspectRatio ?? '9:16'} · ${built.timeline.durationSec}s · plan ${plan.durationSec}s`,
    `Hook text: ${plan.hookText ?? ''}`,
    'Scenes in montage order (start–end s · kind · motion · incoming transition · caption · subtitle):',
  ];
  for (const scene of built.scenes) {
    const end = Math.round((scene.startSec + scene.durationSec) * 100) / 100;
    lines.push(`${scene.sceneId} ${scene.startSec}–${end}s · ${scene.kind}${scene.wantsVideo && scene.kind === 'still' ? ' (clip missing)' : ''}${scene.hasMedia ? '' : ' (no image yet)'}`
      + ` · ${scene.motion} · ${scene.transition}${scene.kind === 'video' ? ` · trim ${scene.trimStartSec}s of ${scene.clipSec}s` : ''}`
      + ` · caption: ${scene.caption ? `"${scene.caption.text}" @${scene.caption.position}` : '—'}`
      + ` · subtitle: ${scene.subtitle ? `"${scene.subtitle.text}" @${scene.subtitle.position}` : '—'} · beat: ${scene.beat}`);
  }
  if (built.cues.length) lines.push(`Sound cues (no files yet): ${built.cues.map(cue => `${cue.startSec}s ${cue.kind}:${cue.name}`).join(', ')}`);
  lines.push(`Answer in ${lang === 'en' ? 'English' : 'Turkish'}.`);
  return lines.join('\n');
}
