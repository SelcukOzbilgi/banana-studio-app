// Fork: production adapters for the Content Factory generation core. Each one
// drives a path the app already has; none talks to a provider by itself.
//
//   image → POST /api/openai-image-enqueue handler (api/openai-image-enqueue.ts):
//           the durable image queue, model gemini-nano-banana-2.1 with provider
//           "wiro" (Nano Banana 2.1 on Wiro). The queue's dispatch marker, saved
//           Wiro task id and usage_logs row are the app's own (imageJobRunner.ts,
//           openai-image-generate.ts). The result row is a normal gallery row.
//   video → /api/seedance-video handler as wired in main.mjs (local media becomes
//           Wiro uploads): Seedance 2.5 on Wiro, image_to_video from the scene
//           still. One paid Run per generation row (api/_lib/wiroVideo.ts).
//   audio → none: the app has no audio generation path; the core lists audio
//           items as unavailable.
//
// Keys never pass through here: the handlers read them server-side.

import { LOCAL_AUTH } from '../../context.mjs';
import { FACTORY_IMAGE_MODEL, FACTORY_IMAGE_RESOLUTION } from './store.mjs';
import { VIDEO_MODEL_LIMITS } from '../av/clips.mjs';

const ID = /^[a-zA-Z0-9_-]{1,128}$/;
export const FACTORY_VIDEO_MODEL = 'seedance-2.5';
export const FACTORY_VIDEO_QUALITY = '720p';
const CLIP_ASPECTS = new Set(VIDEO_MODEL_LIMITS[FACTORY_VIDEO_MODEL].aspects);

/** Calls an existing route handler in-process as the signed-in local user. */
export async function invokeRoute(route, { method, body, query = {} }) {
  let status = 200, payload = null;
  const req = { method, headers: {}, body, query, [LOCAL_AUTH]: true };
  const res = {
    statusCode: 200, headersSent: false, writableEnded: false,
    setHeader() { return res; }, getHeader() { return undefined; },
    status(code) { status = code; res.statusCode = code; return res; },
    json(value) { payload = value; res.writableEnded = true; return res; },
    end() { res.writableEnded = true; return res; },
    on() { return res; }, off() { return res; },
  };
  await route(req, res);
  return { status, body: payload };
}

const transaction = (workspace, run) => {
  workspace.db.exec('BEGIN IMMEDIATE');
  try { const value = run(); workspace.db.exec('COMMIT'); return value; }
  catch (error) { workspace.db.exec('ROLLBACK'); throw error; }
};

/**
 * Image adapter over the app's durable image queue.
 * @param {{ workspace: any, enqueue: (req: any, res: any) => Promise<unknown>, wake?: () => void }} options
 */
export function createImageAdapter({ workspace, enqueue, wake = () => {} }) {
  return {
    async submit(job) {
      if (!ID.test(job.generationId)) return { status: 'rejected', error: 'Invalid generation id.' };
      const referenceImages = (job.references ?? []).map(ref => ({
        id: ref.id, data: workspace.mediaUrl(ref.storagePath), mimeType: 'image/png',
        ...(ref.personId ? { personId: ref.personId } : {}), ...(ref.personName ? { personName: ref.personName } : {}),
      }));
      const body = {
        id: job.generationId, model: FACTORY_IMAGE_MODEL, provider: 'wiro', prompt: job.prompt, displayPrompt: job.prompt,
        originalPrompt: job.label, aspectRatio: job.aspectRatio, resolution: FACTORY_IMAGE_RESOLUTION, imagePromptCategory: 'custom',
        referenceImages, folderId: job.folderId ?? null,
      };
      const answer = await invokeRoute(enqueue, { method: 'POST', body });
      wake();
      // 202: saved in the queue (or already saved under this id: the queue keys jobs by generation id).
      if (answer.status === 202) return { status: 'accepted' };
      if (answer.status === 409 && answer.body?.code === 'GENERATION_EXISTS') return { status: 'accepted' };
      if (answer.status === 429) return { status: 'deferred', retryAfterMs: 30_000, error: answer.body?.error };
      if (answer.status === 400 || answer.status === 401 || answer.status === 403 || answer.status === 409) return { status: 'rejected', error: answer.body?.error ?? `HTTP ${answer.status}` };
      // 503 QUEUE_STATE_UNKNOWN and anything else: the row may exist; poll decides.
      return { status: 'unknown', error: answer.body?.error ?? `HTTP ${answer.status}` };
    },
    async poll(job) {
      const row = workspace.get('generations', job.generationId);
      const queued = workspace.job(job.generationId);
      if (!row) return queued ? { status: 'running' } : { status: 'missing' };
      if (row.status === 'completed' && row.storage_path) {
        const usd = row.metadata?.generationCost?.usd;
        return { status: 'done', asset: { generationId: row.id, storagePath: row.storage_path, mediaType: 'image' }, actualUsd: Number.isFinite(usd) ? usd : null };
      }
      if (row.status === 'failed') {
        // Wiro bills only successful tasks; after a dispatch whose result was not confirmed the charge is unknown.
        return { status: 'failed', error: row.metadata?.error ?? 'The image could not be generated.', charged: queued?.dispatchedAt ? null : false };
      }
      return { status: 'running' };
    },
    /** Only a job still waiting in the queue (never claimed, never dispatched) can be stopped. */
    async cancel(job) {
      return transaction(workspace, () => {
        const queued = workspace.job(job.generationId);
        if (!queued || queued.state !== 'queued' || queued.dispatchedAt || queued.claim) return { cancelled: false };
        workspace.job(job.generationId, { ...queued, state: 'failed', failedAt: Date.now(), lastError: 'Cancelled in Content Factory before it was sent.' });
        const row = workspace.get('generations', job.generationId);
        if (row) workspace.put('generations', row.id, { ...row, status: 'failed', metadata: { ...row.metadata, error: 'Cancelled in Content Factory before it was sent. Nothing was charged.', imageJobState: 'failed' } });
        return { cancelled: true };
      });
    },
  };
}

/**
 * Video adapter over the app's Seedance route (Wiro). The generation row is
 * created first, because the route only sends a paid Run for a saved row and
 * refuses a row that already has a task (one Run per row).
 * @param {{ workspace: any, seedance: (req: any, res: any) => Promise<unknown>, now?: () => number }} options
 */
export function createVideoAdapter({ workspace, seedance, now = () => Date.now() }) {
  return {
    async submit(job) {
      if (!ID.test(job.generationId)) return { status: 'rejected', error: 'Invalid generation id.' };
      if (!job.firstFrame?.storagePath) return { status: 'rejected', error: 'The scene still is missing.' };
      if (!workspace.get('generations', job.generationId)) {
        workspace.put('generations', job.generationId, {
          id: job.generationId, user_id: workspace.user.id, prompt: job.prompt, url: '', type: 'video', aspect_ratio: job.aspectRatio,
          resolution: FACTORY_VIDEO_QUALITY, image_model: FACTORY_VIDEO_MODEL, folder_id: job.folderId ?? null, reference_images: [],
          created_at: now(), status: 'pending', is_favorite: false, metadata: { source: 'content-factory', originalPrompt: job.label },
        });
      }
      const body = {
        provider: 'wiro', videoModel: FACTORY_VIDEO_MODEL, generationId: job.generationId, mode: 'image_to_video', prompt: job.prompt,
        // Seconds and aspect come from av/clips.mjs, already inside the model's limits; anything else is refused by the route before the Run.
        duration: Math.min(30, Math.max(4, Math.round(job.durationSec ?? 5))), quality: FACTORY_VIDEO_QUALITY, aspectRatio: CLIP_ASPECTS.has(job.aspectRatio) ? job.aspectRatio : '9:16',
        generateAudio: false, imageUrls: [workspace.mediaUrl(job.firstFrame.storagePath)],
      };
      const answer = await invokeRoute(seedance, { method: 'POST', body });
      if (answer.status === 200 && answer.body?.taskId) return { status: 'accepted' };
      // The route refuses a row that already has a task: it was sent before; observe it.
      if (answer.status === 409 && workspace.get('generations', job.generationId)?.task_id) return { status: 'accepted' };
      if (answer.status === 429) return { status: 'deferred', retryAfterMs: 60_000, error: answer.body?.error };
      // 400: refused before the Run (validation, keys, Wiro refusal). 503 is returned only before the Run.
      if (answer.status === 400 || answer.status === 503) return { status: 'rejected', error: answer.body?.error ?? `HTTP ${answer.status}` };
      return { status: 'unknown', error: answer.body?.error ?? `HTTP ${answer.status}` };
    },
    async poll(job) {
      const row = workspace.get('generations', job.generationId);
      if (!row) return { status: 'missing' };
      if (row.status === 'completed' && row.storage_path) return { status: 'done', asset: { generationId: row.id, storagePath: row.storage_path, mediaType: 'video' }, actualUsd: row.metadata?.generationCost?.usd ?? null };
      if (typeof row.task_id !== 'string' || !row.task_id) return { status: 'unknown' };
      const answer = await invokeRoute(seedance, { method: 'GET', query: { taskId: row.task_id } });
      const state = answer.body;
      if (answer.status !== 200 || !state) return { status: 'running' };
      if (state.status === 'FAILED') {
        workspace.put('generations', row.id, { ...row, status: 'failed', metadata: { ...row.metadata, error: state.error } });
        return { status: 'failed', error: state.error, charged: false };
      }
      if (state.status !== 'SUCCEEDED') return { status: 'running' };
      const raw = row.metadata?.providerTaskId ?? row.task_id.split('_').at(-1);
      const storagePath = `${workspace.user.id}/wiro-video/${raw}.mp4`;
      const usd = Number.isFinite(state.actualCostUsd) && state.actualCostUsd >= 0 ? state.actualCostUsd : null;
      workspace.put('generations', row.id, { ...row, status: 'completed', storage_path: storagePath, url: workspace.mediaUrl(storagePath),
        metadata: { ...row.metadata, generationCost: usd == null ? null : { usd, source: 'provider_actual' } } });
      // Same usage row the app's video flow writes (action video_generate); missing cost stays NULL.
      try {
        await workspace.client(true).from('usage_logs').insert({ user_id: workspace.user.id, action: 'video_generate', model: FACTORY_VIDEO_MODEL, prompt: String(row.prompt ?? '').slice(0, 500), image_count: 0, estimated_cost: usd });
      } catch { /* usage logging never fails a finished clip */ }
      return { status: 'done', asset: { generationId: row.id, storagePath, mediaType: 'video' }, actualUsd: usd };
    },
    async cancel() { return { cancelled: false }; },
  };
}
