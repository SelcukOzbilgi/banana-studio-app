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
//   audio → Wiro directly (no app route exists for sound): Eleven v4 narration,
//           Lyria 3 music, Sound Effects v3 cues. One paid Run per attempt, kept
//           on a durable job record (content_factory_audio_jobs) written before
//           the Run, then free Task/Detail checks and a CDN copy into workspace media.
//
// Keys never pass through here: the handlers (and the injected Wiro client)
// read them server-side.

import fs from 'node:fs';
import path from 'node:path';
import { LOCAL_AUTH } from '../../context.mjs';
import { FACTORY_IMAGE_MODEL, FACTORY_IMAGE_RESOLUTION, wiroConfigured } from './store.mjs';
import { GENERATED_DIR } from '../av/store.mjs';
import { VIDEO_MODEL_LIMITS } from '../av/clips.mjs';

const ID = /^[a-zA-Z0-9_-]{1,128}$/;
export const FACTORY_VIDEO_MODEL = 'seedance-2.5';
export const FACTORY_VIDEO_QUALITY = '720p';
const CLIP_ASPECTS = new Set(VIDEO_MODEL_LIMITS[FACTORY_VIDEO_MODEL].aspects);
/** A sent Run whose task id never reached the row is given up on (unknown charge) after this long; a Run answers within ~2 minutes. */
export const UNCONFIRMED_GIVE_UP_MS = 30 * 60_000;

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
  /**
   * Marks the clip's usage as logged in one immediate transaction and says whether
   * this caller won: two app builds polling the same clip never both log it.
   */
  const claimUsageLog = id => transaction(workspace, () => {
    const current = workspace.get('generations', id);
    if (!current || current.metadata?.cfUsageLogged) return false;
    workspace.put('generations', id, { ...current, metadata: { ...current.metadata, cfUsageLogged: true } });
    return true;
  });
  /** Same usage row the app's video flow writes (action video_generate), once per clip; missing cost stays NULL. */
  const logClipUsage = async (row, usd) => {
    let claimed = false;
    try {
      claimed = claimUsageLog(row.id);
      if (!claimed) return;
      await workspace.client(true).from('usage_logs').insert({ user_id: workspace.user.id, action: 'video_generate', model: FACTORY_VIDEO_MODEL, prompt: String(row.prompt ?? '').slice(0, 500), image_count: 0, estimated_cost: usd });
    } catch {
      // Not written: the claim is released so a later poll logs it (usage logging never fails a finished clip).
      if (claimed) { try { const current = workspace.get('generations', row.id); if (current) workspace.put('generations', row.id, { ...current, metadata: { ...current.metadata, cfUsageLogged: false } }); } catch { /* best effort */ } }
    }
  };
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
      if (answer.status === 200 && answer.body?.taskId) {
        // The route could not save the task on the row (taskSaved false): save it here, or the paid clip is never fetched.
        const row = workspace.get('generations', job.generationId);
        if (row && !row.task_id && typeof answer.body.taskId === 'string') {
          workspace.put('generations', row.id, { ...row, task_id: answer.body.taskId, status: 'processing',
            metadata: { ...row.metadata, generationProvider: 'wiro', ...(answer.body.endpoint ? { providerModel: answer.body.endpoint } : {}), ...(answer.body.wiroTaskId ? { providerTaskId: String(answer.body.wiroTaskId) } : {}) } });
        }
        return { status: 'accepted' };
      }
      // The route refuses a row that already has a task: it was sent before; observe it.
      if (answer.status === 409 && workspace.get('generations', job.generationId)?.task_id) return { status: 'accepted' };
      if (answer.status === 429) return { status: 'deferred', retryAfterMs: 60_000, error: answer.body?.error };
      // 400: refused before the Run (validation, keys, Wiro refusal). 503 is returned only before the Run.
      if (answer.status === 400 || answer.status === 503) return { status: 'rejected', error: answer.body?.error ?? `HTTP ${answer.status}` };
      return { status: 'unknown', error: answer.body?.error ?? `HTTP ${answer.status}` };
    },
    async poll(job) {
      const row = workspace.get('generations', job.generationId);
      // The row is saved before the route is called, so a missing row was deleted (gallery) after the Run may have been sent.
      if (!row) return { status: 'missing', charged: null, error: 'The video was deleted in the gallery before it arrived. The Wiro run may have been charged; check Wiro usage before trying again.' };
      if (row.status === 'completed' && row.storage_path) {
        // Finished by another path (the gallery's resume): the paid clip still gets its one usage row.
        const usd = Number.isFinite(row.metadata?.generationCost?.usd) ? row.metadata.generationCost.usd : null;
        if (!row.metadata?.cfUsageLogged) await logClipUsage(row, usd);
        return { status: 'done', asset: { generationId: row.id, storagePath: row.storage_path, mediaType: 'video' }, actualUsd: usd };
      }
      if (typeof row.task_id !== 'string' || !row.task_id) {
        // The Run was sent but its task id was never saved (the route failed after the paid Run): after a long wait
        // the attempt ends as failed with an unknown charge, so it frees its lane and can be retried after a check.
        if (Number.isFinite(job.submittedAt) && now() - job.submittedAt > UNCONFIRMED_GIVE_UP_MS) {
          workspace.put('generations', row.id, { ...row, status: 'failed', metadata: { ...row.metadata, error: 'Wiro never confirmed this video and no task id was saved. Check Wiro usage before trying again.' } });
          return { status: 'failed', charged: null, code: 'unconfirmed_timeout', error: 'Wiro never confirmed this request and no task id was saved. It may have been charged; check Wiro usage before trying again.' };
        }
        return { status: 'unknown' };
      }
      const answer = await invokeRoute(seedance, { method: 'GET', query: { taskId: row.task_id } });
      const state = answer.body;
      if (answer.status !== 200 || !state) return { status: 'running' };
      if (state.status === 'FAILED') {
        workspace.put('generations', row.id, { ...row, status: 'failed', metadata: { ...row.metadata, error: state.error } });
        // Wiro bills no failed task; a task that finished without a usable video may have been billed (unknown).
        return { status: 'failed', error: state.error, charged: /does not bill failed tasks/i.test(String(state.error ?? '')) ? false : null };
      }
      if (state.status !== 'SUCCEEDED') return { status: 'running' };
      // Another app build may have finished this clip while the download ran: keep its row, log at most once.
      const latest = workspace.get('generations', row.id);
      if (latest?.status === 'completed' && latest.storage_path) {
        const known = Number.isFinite(latest.metadata?.generationCost?.usd) ? latest.metadata.generationCost.usd : null;
        if (!latest.metadata?.cfUsageLogged) await logClipUsage(latest, known);
        return { status: 'done', asset: { generationId: latest.id, storagePath: latest.storage_path, mediaType: 'video' }, actualUsd: known };
      }
      const raw = row.metadata?.providerTaskId ?? row.task_id.split('_').at(-1);
      const storagePath = `${workspace.user.id}/wiro-video/${raw}.mp4`;
      const usd = Number.isFinite(state.actualCostUsd) && state.actualCostUsd >= 0 ? state.actualCostUsd : null;
      const finished = { ...row, status: 'completed', storage_path: storagePath, url: workspace.mediaUrl(storagePath),
        metadata: { ...row.metadata, generationCost: usd == null ? null : { usd, source: 'provider_actual' } } };
      workspace.put('generations', row.id, finished);
      await logClipUsage(finished, usd);
      return { status: 'done', asset: { generationId: row.id, storagePath, mediaType: 'video' }, actualUsd: usd };
    },
    async cancel() { return { cancelled: false }; },
  };
}

/** Durable record of every audio Run: { id, slug, role, state, sentAt, taskId, storagePath, usd, usageLogged, error, charged }. */
export const AUDIO_JOBS = 'content_factory_audio_jobs';
const AUDIO_SLUGS = /^(elevenlabs\/eleven-v4|google\/lyria-3|elevenlabs\/sound-effects-v3)$/;
const TASK_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
const AUDIO_TYPE = /^(?:audio\/(?:mpeg|mp3|wav|x-wav|wave|mp4|x-m4a)|application\/octet-stream|binary\/octet-stream)$/;
const EXT_OF = { 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a' };

/**
 * Audio adapter: calls Wiro itself through an injected client (main.mjs passes
 * the app's signed Wiro helpers from api/_lib/wiro.ts; tests pass fakes).
 *
 * Money rules on top of the core's (marker before submit, approval, cap):
 * - The job record is written before the Run; a record that exists is never
 *   sent again (a Run whose answer was lost stays "sent, unconfirmed" and is
 *   only observed, then given up on as "maybe charged").
 * - A rate-limit refusal (429) means no task was created: the record is
 *   removed and the core waits and sends the same attempt again.
 * - One usage_logs row per finished Run, claimed on the record in one
 *   immediate transaction.
 *
 * @param {{ workspace: any, wiro: { post: (path: string, body: object) => Promise<any>, parseTask: (detail: any) => { state: string, status: string, outputs: { url: string, contentType: string, size: number|null }[], costUsd: number|null, error?: string },
 *   isRateLimit: (error: unknown) => boolean, isRejected: (error: unknown) => boolean, isOutputUrl: (url: string) => boolean, fetch: typeof fetch },
 *   configured?: () => boolean, now?: () => number }} options
 */
export function createAudioAdapter({ workspace, wiro, configured = wiroConfigured, now = () => Date.now() }) {
  const record = id => workspace.get(AUDIO_JOBS, id);
  const save = (id, value) => workspace.put(AUDIO_JOBS, id, value);
  const forget = id => workspace.db.prepare('DELETE FROM records WHERE collection=? AND id=?').run(AUDIO_JOBS, id);
  /** Claims the record for sending in one immediate transaction: two app builds never both send it. */
  const claimSend = (job, slug) => transaction(workspace, () => {
    if (record(job.generationId)) return false;
    save(job.generationId, { id: job.generationId, slug, role: job.role, trackId: job.trackId, projectId: job.projectId, state: 'sending', sentAt: now(), taskId: null, storagePath: null, usd: null, usageLogged: false, error: null, charged: null, prompt: String(job.prompt ?? '').slice(0, 500) });
    return true;
  });
  const claimUsageLog = id => transaction(workspace, () => {
    const current = record(id);
    if (!current || current.usageLogged) return false;
    save(id, { ...current, usageLogged: true });
    return true;
  });
  /** The usage row of one finished Run (action "generate": the shared usage_logs check has no audio action); missing cost stays NULL. */
  const logUsage = async current => {
    let claimed = false;
    try {
      claimed = claimUsageLog(current.id);
      if (!claimed) return;
      await workspace.client(true).from('usage_logs').insert({ user_id: workspace.user.id, action: 'generate', model: current.slug, prompt: `Content Factory · ${current.role ?? 'audio'}: ${current.prompt ?? ''}`.slice(0, 500), image_count: 0, estimated_cost: current.usd });
    } catch {
      // Not written: released so a later poll logs it (logging never fails a finished sound).
      if (claimed) { try { const latest = record(current.id); if (latest) save(current.id, { ...latest, usageLogged: false }); } catch { /* best effort */ } }
    }
  };
  const doneAnswer = current => ({ status: 'done', asset: { generationId: current.id, storagePath: current.storagePath, mediaType: 'audio' }, actualUsd: Number.isFinite(current.usd) ? current.usd : null });

  /** Wiro CDN only, HTTPS, no redirects, bounded size. */
  async function download(url) {
    if (!wiro.isOutputUrl(url)) throw new Error('Wiro returned an unsupported audio location.');
    const file = await wiro.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120_000) });
    const type = (file.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!file.ok || Number(file.headers.get('content-length')) > MAX_AUDIO_BYTES) throw new Error('The Wiro sound could not be downloaded.');
    if (type && !AUDIO_TYPE.test(type)) throw new Error('Wiro returned a file that is not a supported sound.');
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_AUDIO_BYTES) throw new Error('The Wiro sound exceeds the download limit.');
    const fromUrl = /\.(mp3|wav|m4a)(?:\?|$)/i.exec(url)?.[1]?.toLowerCase();
    return { bytes, ext: EXT_OF[type] ?? fromUrl ?? 'mp3' };
  }

  return {
    ready: () => !!configured(),
    async submit(job) {
      if (!ID.test(job.generationId)) return { status: 'rejected', error: 'Invalid generation id.' };
      if (!AUDIO_SLUGS.test(job.slug ?? '') || !job.fields || typeof job.fields.prompt !== 'string' || !job.fields.prompt.trim()) return { status: 'rejected', error: 'Invalid audio request.' };
      const existing = record(job.generationId);
      // Sent before (this or another app build): observed, never sent again.
      if (existing?.taskId) return { status: 'accepted' };
      if (existing) return existing.state === 'failed' && existing.charged === false ? { status: 'rejected', error: existing.error ?? 'Wiro refused this sound.' } : { status: 'unknown', error: 'This sound was already sent; its answer is checked, it is not sent again.' };
      if (!configured()) return { status: 'rejected', error: 'Open Provider keys and add your Wiro API key and secret. No sound was started.' };
      if (!claimSend(job, job.slug)) return { status: 'unknown', error: 'This sound was already sent; its answer is checked, it is not sent again.' };
      let run;
      try { run = await wiro.post(`/Run/${job.slug}`, job.fields); }
      catch (error) {
        // A rate-limit refusal created no task: the record goes and the core sends the same attempt again later.
        if (wiro.isRateLimit(error)) { forget(job.generationId); return { status: 'deferred', retryAfterMs: 60_000, error: 'Wiro is busy; no sound was started. It is sent again in a minute.' }; }
        if (wiro.isRejected(error)) {
          save(job.generationId, { ...record(job.generationId), state: 'failed', charged: false, error: String(error?.message ?? 'Wiro refused the request.').slice(0, 300) });
          return { status: 'rejected', error: `${String(error?.message ?? 'Wiro refused the request.').slice(0, 250)} No sound was started.` };
        }
        // 5xx, network, unreadable body: a task may exist. Kept as sent; only observed.
        return { status: 'unknown', error: 'Wiro acceptance of this sound could not be confirmed. It is not sent again; check Wiro usage.' };
      }
      const taskId = String(run?.taskid ?? '');
      if (!TASK_ID.test(taskId)) return { status: 'unknown', error: 'Wiro accepted the sound but returned no task ID. Check Wiro usage before generating again.' };
      save(job.generationId, { ...record(job.generationId), state: 'sent', taskId });
      return { status: 'accepted' };
    },
    async poll(job) {
      const current = record(job.generationId);
      // The record is written before the Run: none means nothing was sent.
      if (!current) return { status: 'missing' };
      if (current.state === 'done' && current.storagePath) { if (!current.usageLogged) await logUsage(current); return doneAnswer(record(current.id) ?? current); }
      if (current.state === 'failed') return { status: 'failed', charged: current.charged ?? null, error: current.error ?? 'The sound could not be generated.', ...(current.code ? { code: current.code } : {}) };
      if (!current.taskId) {
        // Sent but the task id never arrived: after a long wait it ends as failed with an unknown charge.
        if (now() - (current.sentAt ?? 0) > UNCONFIRMED_GIVE_UP_MS) {
          const error = 'Wiro never confirmed this sound and no task id was saved. It may have been charged; check Wiro usage before trying again.';
          save(current.id, { ...current, state: 'failed', charged: null, code: 'unconfirmed_timeout', error });
          return { status: 'failed', charged: null, code: 'unconfirmed_timeout', error };
        }
        return { status: 'unknown' };
      }
      let task;
      try { task = wiro.parseTask(await wiro.post('/Task/Detail', { taskid: current.taskId })); }
      catch { return { status: 'running' }; }
      if (task.state === 'running') return { status: 'running' };
      if (task.state === 'cancelled' || task.state === 'failed') {
        // Wiro bills no failed or cancelled task.
        const error = `Wiro could not generate this sound (task ${current.taskId}): ${task.error || 'unknown error'} Wiro does not bill failed tasks.`.slice(0, 300);
        save(current.id, { ...current, state: 'failed', charged: false, error });
        return { status: 'failed', charged: false, error };
      }
      const output = task.outputs.find(item => /^audio\//.test(item.contentType) || /\.(?:mp3|wav|m4a)(?:\?|$)/i.test(item.url));
      if (!output || !wiro.isOutputUrl(output.url)) {
        // Finished (and billed) without a usable file: the charge is unknown to us.
        const error = `Wiro task ${current.taskId} finished without a usable sound. It may have been charged; check Wiro usage before generating again.`;
        save(current.id, { ...current, state: 'failed', charged: null, error });
        return { status: 'failed', charged: null, error };
      }
      let file;
      // The task is kept; the copy is tried again on the next check.
      try { file = await download(output.url); } catch { return { status: 'running' }; }
      const storagePath = `${workspace.user.id}/${GENERATED_DIR}/${current.id}.${file.ext}`;
      const target = workspace.mediaPath(storagePath);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, file.bytes, { mode: 0o600 });
      const finished = transaction(workspace, () => {
        const latest = record(current.id);
        // Another app build finished it meanwhile: keep its record.
        if (latest?.state === 'done' && latest.storagePath) return latest;
        const next = { ...latest, state: 'done', storagePath, usd: Number.isFinite(task.costUsd) && task.costUsd >= 0 ? task.costUsd : null };
        save(current.id, next);
        return next;
      });
      await logUsage(finished);
      return doneAnswer(finished);
    },
    /** Once claimed for sending, Wiro has (or may have) it: nothing to stop here. */
    async cancel() { return { cancelled: false }; },
  };
}
