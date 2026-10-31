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

const round3 = value => Math.round(value * 1000) / 1000;
const warning = (sceneId, code, en, tr) => ({ sceneId, code, en, tr });
/** The video adapter asks Seedance for max(4, round(plan duration)) seconds (generate/adapters.mjs). */
export const clipSeconds = planDurationSec => Math.max(4, Math.round(Number(planDurationSec) || 5));
export const BEAT_LABEL_PREFIX = 'beat-';

/** Plan scene ids, in plan order (only ids the production core also accepts). */
export const planSceneIds = plan => (Array.isArray(plan?.scenes) ? plan.scenes : []).map(scene => scene?.id).filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id));

/**
 * @param {any} plan saved episode plan
 * @param {import('../../../../src/lib/contentFactory/montage.ts').MontageEdits | null} edits
 * @param {{ media?: Record<string, { still?: string, video?: string, placeholder?: boolean }>, beatLabels?: boolean, audio?: object, fps?: number }} [options]
 *   media: absolute files by plan scene id; `placeholder` marks a stand-in frame (draft preview only).
 * @returns {{ timeline: object, scenes: object[], warnings: object[], cues: object[], placeholders: string[] }}
 */
export function buildMontageTimeline(plan, edits, { media = {}, beatLabels = false, audio = {}, fps = 30 } = {}) {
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
    const clipSec = isVideo ? clipSeconds(planScene.durationSec) : null;
    let durationSec = round3(edit.durationSec ?? scene.durationSec);
    let trimStartSec = isVideo ? round3(edit.trimStartSec ?? 0) : 0;
    if (isVideo && trimStartSec + durationSec > clipSec + 1e-6) {
      // The clip is only so long: keep the trim, shorten the scene to what is left.
      trimStartSec = Math.min(trimStartSec, round3(clipSec - 0.3));
      durationSec = round3(Math.min(durationSec, clipSec - trimStartSec));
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
      ...(caption ? { caption } : {}),
      ...(subtitle ? { subtitle } : {}),
    };
    return { out, info: {
      sceneId, index: i, kind: scene.kind, wantsVideo: planScene.kind === 'video', hasMedia: !!scene.src && !files.placeholder,
      startSec, durationSec, planDurationSec: Number(planScene.durationSec) || durationSec, trimStartSec, clipSec,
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
  const audioTracks = base.timeline.audio.map(track => ({ ...track, gain: Math.min(3.98, volumes[track.role] ?? 1) }));
  // Narration and sfx sit on their scene: move them with it.
  const sceneStart = new Map(scenes.map(({ out }) => [out.id, out.startSec]));
  for (const track of audioTracks) {
    const owner = track.id.match(/^(?:vo|sfx)-([a-z0-9][a-z0-9_-]*?)(?:-\d+)?$/)?.[1];
    if (owner && sceneStart.has(owner)) track.startSec = sceneStart.get(owner);
    if (track.role === 'narration') track.durationSec = scenes.find(({ out }) => out.id === owner)?.out.durationSec ?? track.durationSec;
    if (track.role === 'music' && track.fadeOutSec) track.fadeOutSec = Math.min(1, totalSec / 4);
  }
  const cueStart = new Map(scenes.map(({ info, out }) => [info.sceneId, out.startSec]));
  const cues = base.cues.filter(cue => cue.kind === 'sfx' || cue.name !== 'drop').map(cue => ({ ...cue, startSec: cueStart.get(cue.sceneId) ?? cue.startSec }));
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
