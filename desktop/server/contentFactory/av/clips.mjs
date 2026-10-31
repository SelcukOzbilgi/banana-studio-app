// Fork: Content Factory video clips (step 4), pure. How a video scene becomes
// one request on the app's existing Seedance route (api/seedance-video.ts →
// api/_lib/wiroVideo.ts): the model's duration and aspect limits, the billed
// length, and the prompt with the locked character looks written into it.
// No disk, no network, no clock.

/** The model the factory uses (the app's Wiro Seedance route) and its limits, from
 * src/lib/video/seedanceProviders.ts (Wiro: fixed 4–30 s for 2.5, 4–15 s for 2.0). */
export const VIDEO_MODEL_LIMITS = Object.freeze({
  'seedance-2.5': Object.freeze({ slug: 'bytedance/seedance-2-5', minSec: 4, maxSec: 30, aspects: Object.freeze(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']), firstFrame: true }),
  'seedance-2.0': Object.freeze({ slug: 'bytedance/seedance-2-0', minSec: 4, maxSec: 15, aspects: Object.freeze(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']), firstFrame: true }),
});
export const FACTORY_CLIP_MODEL = 'seedance-2.5';
export const FACTORY_CLIP_QUALITY = '720p';
/** The cheapest useful clip (Wiro tip in seedanceProviders.ts): 5 s; the design price is for 5 s. */
export const BASE_CLIP_SEC = 5;
/** Plan aspects the model does not have map to the nearest one it has. */
const NEAREST_ASPECT = Object.freeze({ '4:5': '3:4' });

/**
 * Seconds to request (and pay for): at least the format's billed length (5 s),
 * enough to cover the scene, inside the model's limits. Whole seconds only.
 */
export function clipSeconds(sceneDurationSec, { model = FACTORY_CLIP_MODEL, billSec = BASE_CLIP_SEC } = {}) {
  const limits = VIDEO_MODEL_LIMITS[model] ?? VIDEO_MODEL_LIMITS[FACTORY_CLIP_MODEL];
  const scene = Number.isFinite(sceneDurationSec) && sceneDurationSec > 0 ? Math.ceil(sceneDurationSec - 1e-9) : 0;
  const floor = Number.isFinite(billSec) && billSec > 0 ? Math.round(billSec) : BASE_CLIP_SEC;
  return Math.min(limits.maxSec, Math.max(limits.minSec, floor, scene));
}

/** Aspect the model accepts for the plan's aspect (9:16 when unknown). */
export function clipAspect(planAspect, model = FACTORY_CLIP_MODEL) {
  const limits = VIDEO_MODEL_LIMITS[model] ?? VIDEO_MODEL_LIMITS[FACTORY_CLIP_MODEL];
  const wanted = NEAREST_ASPECT[planAspect] ?? planAspect;
  return limits.aspects.includes(wanted) ? wanted : '9:16';
}

/** Price of one clip from the 5 s unit price, linear in seconds (Wiro bills Seedance per second). */
export const clipPrice = (unitUsdFor5s, seconds) => Math.round(unitUsdFor5s * (seconds / BASE_CLIP_SEC) * 10000) / 10000;

const short = (text, max) => {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

/**
 * The prompt sent with the first frame: start from the frame, the motion, then
 * every visible character's locked look (the same text their sheet was made
 * from), so clip after clip keeps the same people.
 */
export function composeClipPrompt(plan, scene, motion) {
  const characters = (Array.isArray(scene?.characterIds) ? scene.characterIds : [])
    .map(id => (Array.isArray(plan?.characters) ? plan.characters : []).find(c => c?.id === id)).filter(Boolean);
  const looks = characters.map(c => {
    const anchors = Array.isArray(c.identityAnchors) && c.identityAnchors.length ? ` Anchors: ${short(c.identityAnchors.join('; '), 200)}.` : '';
    return `${short(c.name, 40)}: ${short(c.lockedLook, 400)}.${anchors}`;
  });
  const lookBlock = looks.length ? `\n\nLocked character looks (keep exactly as in the first frame, no changes to face, hair, outfit or colours):\n${looks.join('\n')}` : '';
  return `Start exactly from the provided first frame. ${short(motion, 2000)}${lookBlock}`;
}

/**
 * What one clip request will be, before anything is paid: shown in the clip
 * inspector (prompt, seconds, aspect, model) and used by the core to build the job.
 */
export function clipRequest(plan, scene, { motion = null, billSec = BASE_CLIP_SEC, model = FACTORY_CLIP_MODEL } = {}) {
  const limits = VIDEO_MODEL_LIMITS[model] ?? VIDEO_MODEL_LIMITS[FACTORY_CLIP_MODEL];
  return {
    model, slug: limits.slug, quality: FACTORY_CLIP_QUALITY, mode: 'image_to_video', generateAudio: false,
    durationSec: clipSeconds(scene?.durationSec, { model, billSec }),
    aspectRatio: clipAspect(plan?.aspectRatio, model),
    prompt: composeClipPrompt(plan, scene, motion ?? scene?.videoPrompt ?? ''),
  };
}
