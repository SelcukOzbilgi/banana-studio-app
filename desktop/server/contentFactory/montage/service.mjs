// Fork: Content Factory step 6 "Montaj" and step 7 "Bitti", server side.
//
//   GET  /api/content-factory-montage?projectId           montage view (polled while a render or critique runs)
//   POST /api/content-factory-montage { action, projectId, … }
//        save       { edits, revision }                     light timeline edits → { montage }
//        preview    {}                                      compose the in-panel preview → { preview: { url } }
//        render     { quality: 'draft'|'final', source?: 'timeline'|'studio' } → 202 { montage }
//        cancel     {}                                      stop the running render
//        studio     { reset? }                              open the composed project in HyperFrames Studio
//        critique   { provider: 'claude'|'gemini', confirmUsd? }  text review of the timeline (Gemini needs the shown estimate)
//        finish     { renderId }                            save the final MP4 into the gallery (series/episode folder)
//        new_episode { topic }                              next episode of the series, locked character sheets carried over
//        duplicate  {}                                      copy of this episode (plan, chosen media, montage), next number
//        export     {}                                      copy the project folder out and show it in Finder
//        reveal     {}                                      show the saved MP4 in Finder
//
// Everything here is free and local except a Gemini critique, which only runs
// after the panel sends back the estimate it showed. Renders use the pinned
// HyperFrames CLI (renderProject: mp4, quality high for the final, --sdr,
// never --gpu). Studio is opened with `open -b`; nothing else is launched.

import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requireUser } from '../../auth.mjs';
import { composeProject } from '../hyperframes/compose.mjs';
import { renderProject as defaultRenderProject, studioOpenCommand, HYPERFRAMES_VERSION } from '../hyperframes/render.mjs';
import { validateTimeline } from '../hyperframes/timeline.mjs';
import { PLAN_CLAUDE_MODEL, PLAN_GEMINI_MODEL, createClaudeRunner, createGeminiRunner } from '../plan/providers.mjs';
import { budgetView, normalizeProduction, selectedAttempt, STATUS, unitPrice } from '../generate/model.mjs';
import { ensureEpisodeFolders, factoryUnitPrices, mutateProduction } from '../generate/store.mjs';
import { estimateGeminiUsd, geminiFlashPricing, geminiUsageUsd, recordSideCost } from '../generate/sideCosts.mjs';
import { FACTORY_VIDEO_MODEL } from '../generate/adapters.mjs';
import { onProjectDeleted, contentFactoryRpc } from '../projects.mjs';
import { getBudgetCapUsd } from '../../../../src/lib/contentFactory/budget.ts';
import { defaultDraftFields } from '../../../../src/lib/contentFactory/project.ts';
import { buildMontageTimeline, describeMontage } from './timeline.mjs';
import { gatherMedia, montageDir } from './media.mjs';
import { normalizeMix } from '../av/mix.mjs';
import { generatedAudioKeys } from '../av/store.mjs';
import { KEEP_RENDERS, MontageError, forwardStep, mutateMontage, normalizeMontage, readMontageProject, saveEdits } from './store.mjs';

const LANGS = new Set(['tr', 'en']);
export const MONTAGE_MESSAGES = Object.freeze({
  invalid_id: { tr: 'Geçersiz bölüm kimliği.', en: 'Invalid project id.' },
  not_found: { tr: 'Bölüm bulunamadı.', en: 'Episode not found.' },
  no_plan: { tr: 'Önce planı oluştur.', en: 'Create the plan first.' },
  invalid: { tr: 'Geçersiz istek.', en: 'Invalid request.' },
  conflict: { tr: 'Montaj başka bir pencerede değişti; son hâli yüklendi.', en: 'The montage changed in another window; the latest version was loaded.' },
  runtime_missing: { tr: 'Render için HyperFrames çalışma ortamı eksik. Aşağıdaki karttan kur.', en: 'The HyperFrames runtime is missing for rendering. Install it from the card below.' },
  missing_media: { tr: 'Bazı sahnelerin karesi yok; son render için önce Kareler adımını tamamla.', en: 'Some scenes have no frame yet; finish the Frames step before the final render.' },
  rendering: { tr: 'Bu bölüm için bir render sürüyor.', en: 'A render is already running for this episode.' },
  busy: { tr: 'Aynı anda tek render çalışır; diğerinin bitmesini bekle.', en: 'One render runs at a time; wait for the other one.' },
  invalid_timeline: { tr: 'Zaman çizelgesi geçersiz.', en: 'The timeline is invalid.' },
  preview_unavailable: { tr: 'Önizleme yalnız masaüstü uygulamasında çalışır.', en: 'The preview only works in the desktop app.' },
  studio_missing: { tr: 'HyperFrames Studio kurulu değil.', en: 'HyperFrames Studio is not installed.' },
  studio_not_composed: { tr: 'Studio kopyası yok; önce Studio\'da aç.', en: 'There is no Studio copy; open it in Studio first.' },
  open_failed: { tr: 'Uygulama açılamadı.', en: 'The app could not be opened.' },
  critic_running: { tr: 'Eleştirmen zaten çalışıyor.', en: 'The critic is already running.' },
  critic_unavailable: { tr: 'Bu eleştirmen şu an kullanılamıyor.', en: 'This critic is not available right now.' },
  over_budget: { tr: 'Bu Gemini eleştirisi bölümün bütçe tavanını aşar; tavanı yükselt ya da ücretsiz Claude eleştirmenini kullan.', en: 'This Gemini critique would exceed the episode budget cap; raise the cap or use the free Claude critic.' },
  confirm_cost: { tr: 'Gemini çağrısı ücretli; önce tahmini tutarı onayla.', en: 'The Gemini call is paid; confirm the estimate first.' },
  not_final: { tr: 'Galeriye yalnız son render kaydedilir.', en: 'Only a final render is saved to the gallery.' },
  no_render: { tr: 'Render bulunamadı.', en: 'Render not found.' },
  not_saved: { tr: 'Önce videoyu galeriye kaydet.', en: 'Save the video to the gallery first.' },
  empty_topic: { tr: 'Yeni bölüm için bir konu yaz.', en: 'Write a topic for the new episode.' },
  limit: { tr: 'Çok fazla taslak var; eskilerden birini sil.', en: 'Too many drafts; delete an old one.' },
  unexpected: { tr: 'Montaj isteği tamamlanamadı.', en: 'The montage request could not be completed.' },
});
const RENDER_ERRORS = {
  cancelled: { tr: 'Render durduruldu.', en: 'Render stopped.' },
  timeout: { tr: 'Render zamanında bitmedi.', en: 'The render did not finish in time.' },
  'runtime-missing': MONTAGE_MESSAGES.runtime_missing,
  'no-output': { tr: 'Render bitti ama video yazılmadı.', en: 'The render finished but wrote no video.' },
  'exit-code': { tr: 'HyperFrames render hatayla bitti.', en: 'The HyperFrames render ended with an error.' },
  'spawn-failed': { tr: 'HyperFrames başlatılamadı.', en: 'HyperFrames could not be started.' },
};

export { geminiFlashPricing };
/** Output the critic is allowed (answer + thinking). The Gemini call is capped at it, so the estimate is an upper bound. */
export const CRITIC_OUTPUT_TOKENS = 8192;
/** Shown before a Gemini critique: prompt tokens (≈ chars / 4) plus the capped output, rounded up to a cent. */
export function estimateGeminiCritiqueUsd(promptChars, now = Date.now()) {
  return estimateGeminiUsd({ promptChars, outputTokens: CRITIC_OUTPUT_TOKENS }, now);
}
const geminiActualUsd = (usage, now) => geminiUsageUsd(usage, now);

const CRITIC_SYSTEM = `You are the montage critic of a short vertical video (Shorts/Reels/TikTok). You read the edit as text: scene order, timings, motion presets on stills, transitions at each cut, captions and subtitles. Judge pacing (hook in the first 2 s, no dead scene, drops on cuts), readability (captions short, not overlapping the platform UI at the bottom, subtitles legible), transition rhythm (not every cut flashy), motion variety on stills, and whether the story beats read in this order. Give at most 8 findings, most important first, each tied to a scene id when it is about one scene, with a concrete edit the user can make in the light timeline (duration, order, motion, transition, caption text/position, volumes). Do not invent scenes. Reply with JSON only.`;
const CRITIC_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['summary', 'findings'],
  properties: {
    summary: { type: 'string', maxLength: 600 },
    findings: {
      type: 'array', maxItems: 8,
      items: {
        type: 'object', additionalProperties: false, required: ['sceneId', 'severity', 'note', 'suggestion'],
        properties: { sceneId: { type: ['string', 'null'] }, severity: { type: 'string', enum: ['high', 'medium', 'low'] }, note: { type: 'string', maxLength: 400 }, suggestion: { type: 'string', maxLength: 400 } },
      },
    },
  },
};

/** Parses the critic's reply into { summary, findings } (scene ids not in the montage become null). */
export function parseCritique(text, sceneIds) {
  const raw = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
  let data;
  try { data = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); } catch { return null; }
  if (!data || typeof data.summary !== 'string' || !Array.isArray(data.findings)) return null;
  const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  return {
    summary: clip(data.summary, 600),
    findings: data.findings.slice(0, 8).filter(f => f && typeof f === 'object').map(f => ({
      sceneId: typeof f.sceneId === 'string' && sceneIds.includes(f.sceneId) ? f.sceneId : null,
      severity: ['high', 'medium', 'low'].includes(f.severity) ? f.severity : 'low',
      note: clip(f.note, 400), suggestion: clip(f.suggestion, 400),
    })).filter(f => f.note),
  };
}

const hashFile = (file, fsImpl) => { try { return createHash('sha256').update(fsImpl.readFileSync(file)).digest('hex'); } catch { return null; } };
const safeLabel = value => String(value ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Content Factory';
const DRAFT_KEYS = Object.keys(defaultDraftFields()).filter(key => key !== 'seriesTitle' && key !== 'title');

/**
 * @param {{
 *   workspace: any, dataDir: string,
 *   runtime: { layout: { cliPath: string, home: string, runtimeScriptPath: string }, status(): Promise<any>, tracker?: any },
 *   previews?: { register(runId: string, dir: string): string, unregister?(runId: string): boolean } | null,
 *   runners?: (req: any) => { runClaude?: Function, runGemini?: Function },
 *   claudeLocator?: any, geminiHandler?: Function,
 *   renderImpl?: typeof defaultRenderProject,
 *   openImpl?: (command: string, args: string[]) => Promise<void>,
 *   studioCommand?: typeof studioOpenCommand,
 *   exportRoot?: string, clock?: { now(): number }, log?: (line: string) => void, env?: Record<string, string|undefined>,
 * }} options
 */
export function createMontageService({
  workspace, dataDir, runtime, previews = null, runners, claudeLocator, geminiHandler,
  renderImpl = defaultRenderProject, openImpl = defaultOpen, studioCommand = studioOpenCommand,
  exportRoot = path.join(os.homedir(), 'Downloads', 'Banana Studio'), clock = { now: () => Date.now() }, log = line => console.info(line), env = process.env,
}) {
  const buildRunners = runners ?? (req => ({
    ...(claudeLocator ? { runClaude: createClaudeRunner({ locator: claudeLocator }) } : {}),
    ...(geminiHandler ? { runGemini: createGeminiRunner({ handler: geminiHandler, request: req }) } : {}),
  }));
  /** projectId → render job / critique job (memory only: a restart forgets them, files stay). */
  const renders = new Map();
  /** Projects whose render is being prepared (between the checks and renders.set). */
  const starting = new Set();
  const critiques = new Map();
  /** projectId → URL folder of its renders in the preview registry (registered once, so a polled URL stays stable). */
  const renderUrls = new Map();
  const rendersBaseUrl = projectId => {
    if (!previews) return null;
    const runId = `renders-${projectId}`.slice(0, 64);
    if (!renderUrls.has(projectId) || (previews.has && !previews.has(runId))) {
      const folder = path.join(montageDir(dataDir, projectId), 'renders');
      fs.mkdirSync(folder, { recursive: true });
      renderUrls.set(projectId, previews.register(runId, folder).replace(/index\.html$/, ''));
    }
    return renderUrls.get(projectId);
  };

  onProjectDeleted(workspace, id => {
    renders.get(id)?.abort.abort();
    critiques.get(id)?.abort.abort();
    previews?.unregister?.(`montage-${id}`.slice(0, 64));
    previews?.unregister?.(`renders-${id}`.slice(0, 64)); renderUrls.delete(id);
    try { fs.rmSync(montageDir(dataDir, id), { recursive: true, force: true }); } catch { /* best effort */ }
  });

  const requireProject = projectId => {
    const project = readMontageProject(workspace, projectId);
    if (!project) throw new MontageError('not_found', 404);
    if (!project.planState?.plan) throw new MontageError('no_plan', 409);
    return project;
  };

  /** The montage of a project, built from its saved edits and gathered media. */
  function build(project, { placeholders = true, beatLabels = false } = {}) {
    const plan = project.planState.plan;
    const montage = normalizeMontage(project.montage, plan);
    // The Video step's trims and the Ses step's tracks (free, user files) travel into the montage.
    const mix = normalizeMix(project.mix);
    // A track without a picked file plays its generated Wiro sound (Ses step), if it has one.
    const generated = generatedAudioKeys(workspace, project);
    const audioSources = [
      ...Object.values(mix.tracks).filter(track => track && track.enabled !== false && typeof track.source?.storagePath === 'string').map(track => track.source.storagePath),
      ...Object.entries(generated).filter(([id]) => mix.tracks[id]?.enabled !== false).map(([, key]) => key),
    ];
    const gathered = gatherMedia({ workspace, project, dataDir, placeholders, audioSources });
    const built = buildMontageTimeline(plan, montage.edits, { media: gathered.media, beatLabels, mix, audioFiles: gathered.audioFiles, generatedAudio: generated });
    return { plan, montage, gathered, built };
  }

  const runtimeScript = () => (runtime?.layout?.runtimeScriptPath && fs.existsSync(runtime.layout.runtimeScriptPath) ? runtime.layout.runtimeScriptPath : null);
  function compose(project, built, gathered, folder) {
    const checked = validateTimeline(built.timeline);
    if (!checked.ok) throw new MontageError('invalid_timeline', 422, checked.errors.slice(0, 3));
    // composeProject validates again: it gets the raw timeline (the normalized one carries video-only defaults on stills).
    return composeProject(built.timeline, {
      root: gathered.base, projectDir: path.join(gathered.base, folder), assetRoots: [gathered.mediaDir],
      runtimeScriptPath: runtimeScript(), title: project.planState.plan.episode?.title || 'Content Factory',
    });
  }

  const publicJob = job => job && {
    id: job.id, quality: job.quality, source: job.source, state: job.state, progress: job.progress,
    startedAt: job.startedAt, finishedAt: job.finishedAt ?? null, error: job.error ?? null,
  };
  const mediaUrl = key => { try { return workspace.mediaUrl(key); } catch { return null; } };
  const renderFile = (projectId, id) => path.join(montageDir(dataDir, projectId), 'renders', `${id}.mp4`);

  async function runtimeState() {
    try { const status = await runtime.status(); return { ready: !!status.ready, missing: status.missing ?? [], status }; }
    catch { return { ready: false, missing: ['cli'], status: null }; }
  }

  // ── View ────────────────────────────────────────────────────────────────

  async function view(projectId) {
    const project = requireProject(projectId);
    const { montage, gathered, built } = build(project);
    const rt = await runtimeState();
    const job = renders.get(project.id);
    const studioDir = path.join(gathered.base, 'studio');
    const studioIndex = path.join(studioDir, 'index.html');
    const studio = studioCommand(gathered.base, { fs });
    const critiqueJob = critiques.get(project.id);
    const geminiEstimateUsd = estimateGeminiCritiqueUsd(CRITIC_SYSTEM.length + describeMontage(project.planState.plan, built, 'tr').length);
    const finalBlocker = job?.state === 'running' ? 'rendering' : !rt.ready ? 'runtime_missing' : gathered.missing.length ? 'missing_media' : null;
    return {
      projectId: project.id, revision: montage.revision, edits: montage.edits,
      scenes: built.scenes.map(scene => ({ ...scene, thumbUrl: gathered.thumbs[scene.sceneId] ?? null })),
      durationSec: built.timeline.durationSec, warnings: built.warnings, cues: built.cues, audioTracks: built.audioTracks,
      runtime: { ready: rt.ready, missing: rt.missing }, finalBlocker, missingMedia: gathered.missing,
      job: publicJob(job),
      renders: montage.renders.map(r => ({ ...r, url: fs.existsSync(renderFile(project.id, r.id)) && rendersBaseUrl(project.id) ? `${rendersBaseUrl(project.id)}${r.id}.mp4` : null })),
      studio: {
        appInstalled: studio.appInstalled, downloadUrl: studio.downloadUrl, openedAt: montage.studio?.openedAt ?? null,
        projectReady: fs.existsSync(studioIndex),
        edited: !!montage.studio?.composedHash && fs.existsSync(studioIndex) && hashFile(studioIndex, fs) !== montage.studio.composedHash,
      },
      critique: montage.critique, critiqueJob: critiqueJob ? { state: critiqueJob.state, provider: critiqueJob.provider, startedAt: critiqueJob.startedAt, error: critiqueJob.error ?? null } : null,
      critic: { claude: !!(runners || claudeLocator), gemini: !!(runners || geminiHandler) && !!String(env.GEMINI_API_KEY ?? '').trim(), geminiEstimateUsd },
      final: montage.final ? { ...montage.final, url: montage.final.storagePath ? mediaUrl(montage.final.storagePath) : null } : null,
    };
  }

  // ── Preview ─────────────────────────────────────────────────────────────

  function preview(projectId) {
    if (!previews) throw new MontageError('preview_unavailable', 503);
    const project = requireProject(projectId);
    if (!runtimeScript()) throw new MontageError('runtime_missing', 409);
    const { gathered, built, montage } = build(project, { beatLabels: true });
    const composed = compose(project, built, gathered, 'preview');
    const url = previews.register(`montage-${project.id}`.slice(0, 64), composed.projectDir);
    return { url: `${url}?v=${clock.now()}`, revision: montage.revision, durationSec: built.timeline.durationSec, placeholders: built.placeholders.length };
  }

  // ── Render ──────────────────────────────────────────────────────────────

  async function startRender(projectId, { quality, source = 'timeline' }) {
    if (quality !== 'draft' && quality !== 'final') throw new MontageError('invalid', 400);
    if (source !== 'timeline' && source !== 'studio') throw new MontageError('invalid', 400);
    const project = requireProject(projectId);
    if (renders.get(project.id)?.state === 'running' || starting.has(project.id)) throw new MontageError('rendering', 409);
    if (starting.size || [...renders.values()].some(job => job.state === 'running')) throw new MontageError('busy', 429);
    // Reserved before the first await: a second request arriving meanwhile is refused instead of composing into the same folder.
    starting.add(project.id);
    try { return await launchRender(project, { quality, source }); } finally { starting.delete(project.id); }
  }

  async function launchRender(project, { quality, source }) {
    const rt = await runtimeState();
    if (!rt.ready) throw new MontageError('runtime_missing', 409, rt.missing);
    const { gathered, built } = build(project, { placeholders: quality === 'draft' });
    if (quality === 'final' && source === 'timeline' && gathered.missing.length) throw new MontageError('missing_media', 409, gathered.missing);
    let projectDir;
    if (source === 'studio') {
      projectDir = path.join(gathered.base, 'studio');
      if (!fs.existsSync(path.join(projectDir, 'index.html'))) throw new MontageError('studio_not_composed', 409);
    } else projectDir = compose(project, built, gathered, 'timeline').projectDir;
    const size = validateTimeline(built.timeline).timeline ?? { fps: 30, width: 1080, height: 1920 };
    const id = `r${clock.now().toString(36)}${randomBytes(3).toString('hex')}`;
    const outputPath = renderFile(project.id, id);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    const status = rt.status;
    const job = {
      id, quality, source, state: 'running', progress: { stage: 'starting', pct: 0 }, startedAt: clock.now(), finishedAt: null, error: null,
      abort: new AbortController(),
    };
    renders.set(project.id, job);
    job.done = (async () => {
      try {
        const result = await renderImpl({
          projectDir, outputPath, cliPath: runtime.layout.cliPath, home: runtime.layout.home,
          browserPath: status.chrome?.path, ffmpegPath: status.ffmpeg?.path, ffprobePath: status.ffprobe?.path,
          fps: size.fps, quality: quality === 'final' ? 'high' : 'draft', gpu: false,
          width: size.width, height: size.height,
          onProgress: progress => { job.progress = { stage: progress.stage, pct: progress.pct }; },
          signal: job.abort.signal, tracker: runtime.tracker,
        });
        const record = {
          id, quality, source, durationSec: built.timeline.durationSec, bytes: result.bytes, elapsedMs: result.elapsedMs,
          createdAt: clock.now(), sceneCount: built.scenes.length, placeholders: source === 'timeline' ? built.placeholders.length : 0, galleryId: null,
        };
        mutateMontage(workspace, project.id, (montage, current) => {
          montage.renders = [record, ...montage.renders.filter(r => r.id !== id)];
          // Old renders go, except one saved to the gallery (its MP4 is a gallery copy anyway).
          for (const old of montage.renders.slice(KEEP_RENDERS)) fs.rmSync(renderFile(project.id, old.id), { force: true });
          montage.renders = montage.renders.slice(0, KEEP_RENDERS);
          return { projectPatch: forwardStep(current, 'montage') };
        }, { bump: false });
        job.state = 'done';
        job.progress = { stage: 'done', pct: 100 };
      } catch (error) {
        const cancelled = job.abort.signal.aborted || error?.code === 'cancelled';
        job.state = cancelled ? 'cancelled' : 'failed';
        job.error = { code: error?.code ?? 'failed', ...(RENDER_ERRORS[cancelled ? 'cancelled' : error?.code] ?? { tr: `Render başarısız: ${String(error?.message ?? error).slice(0, 200)}`, en: `Render failed: ${String(error?.message ?? error).slice(0, 200)}` }) };
        fs.rmSync(outputPath, { force: true });
        if (!cancelled) console.warn(`[content-factory] montage render failed: ${error?.message ?? error}`);
      } finally {
        job.finishedAt = clock.now();
        log(`[content-factory] render status=${job.state} quality=${quality} source=${source} ms=${job.finishedAt - job.startedAt}`);
      }
    })();
    return job;
  }

  function cancelRender(projectId) {
    const job = renders.get(projectId);
    if (job?.state !== 'running') return false;
    job.abort.abort();
    return true;
  }

  // ── Studio ──────────────────────────────────────────────────────────────

  async function openStudio(projectId, { reset = false } = {}) {
    const project = requireProject(projectId);
    const { gathered, built, montage } = build(project, { placeholders: true });
    const studio = studioCommand(gathered.base, { fs });
    if (!studio.appInstalled) throw new MontageError('studio_missing', 409, { downloadUrl: studio.downloadUrl });
    const dir = path.join(gathered.base, 'studio');
    const index = path.join(dir, 'index.html');
    // Studio edits the copy in place: it is composed once (or on reset), so reopening keeps the retouch.
    let composedHash = montage.studio?.composedHash ?? null;
    if (reset || !fs.existsSync(index)) {
      compose(project, built, gathered, 'studio');
      composedHash = hashFile(index, fs);
    }
    const command = studioCommand(dir, { fs });
    try { await openImpl(command.command, command.args); } catch { throw new MontageError('open_failed', 500); }
    mutateMontage(workspace, project.id, m => { m.studio = { openedAt: clock.now(), composedHash }; }, { bump: false });
    return { opened: true };
  }

  // ── Critic ──────────────────────────────────────────────────────────────

  function startCritique(projectId, { provider, confirmUsd, lang }, req, user) {
    if (provider !== 'claude' && provider !== 'gemini') throw new MontageError('invalid', 400);
    const project = requireProject(projectId);
    if (critiques.get(project.id)?.state === 'running') throw new MontageError('critic_running', 409);
    const deps = buildRunners(req);
    const run = provider === 'claude' ? deps.runClaude : deps.runGemini;
    if (!run || (provider === 'gemini' && !String(env.GEMINI_API_KEY ?? '').trim() && !runners)) throw new MontageError('critic_unavailable', 409);
    const { built, montage } = build(project);
    const user_ = describeMontage(project.planState.plan, built, lang);
    if (provider === 'gemini') {
      // Paid: only the exact estimate the panel showed (and the user confirmed) starts it.
      const estimate = estimateGeminiCritiqueUsd(CRITIC_SYSTEM.length + describeMontage(project.planState.plan, built, 'tr').length);
      if (!Number.isFinite(confirmUsd) || Math.abs(confirmUsd - estimate) > 1e-9) throw new MontageError('confirm_cost', 409, { estimateUsd: estimate });
      // The episode cap counts what production and earlier paid calls (critiques, Gemini, Apify) already spent or approved.
      const money = budgetView(normalizeProduction(project.production), getBudgetCapUsd(project));
      if (money.capUsd != null && money.committedUsd + money.pendingUsd + estimate > money.capUsd + 1e-9) throw new MontageError('over_budget', 402, { estimateUsd: estimate, capUsd: money.capUsd });
    }
    const job = { state: 'running', provider, startedAt: clock.now(), abort: new AbortController(), error: null };
    const estimateUsd = provider === 'gemini' ? estimateGeminiCritiqueUsd(CRITIC_SYSTEM.length + describeMontage(project.planState.plan, built, 'tr').length) : 0;
    critiques.set(project.id, job);
    job.done = (async () => {
      let usage = null;
      try {
        const output = await run({ step: 'montage-critique', system: CRITIC_SYSTEM, user: user_, schema: CRITIC_SCHEMA, effort: 'medium', maxOutputTokens: CRITIC_OUTPUT_TOKENS, signal: job.abort.signal });
        usage = output?.usage ?? null;
        if (job.abort.signal.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' });
        const parsed = parseCritique(output?.text, built.scenes.map(s => s.sceneId));
        if (!parsed) throw Object.assign(new Error('bad answer'), { messages: { tr: 'Eleştirmen okunabilir bir yanıt vermedi.', en: 'The critic did not give a readable answer.' } });
        const costUsd = provider === 'claude' ? 0 : geminiActualUsd(usage, clock.now());
        mutateMontage(workspace, project.id, m => { m.critique = { provider, createdAt: clock.now(), revision: montage.revision, costUsd, ...parsed }; }, { bump: false });
        job.state = 'done';
      } catch (error) {
        job.state = job.abort.signal.aborted || error?.code === 'aborted' ? 'cancelled' : 'failed';
        job.error = job.state === 'cancelled' ? { tr: 'Eleştiri durduruldu.', en: 'Critique stopped.' } : error?.messages ?? { tr: `Eleştiri başarısız: ${String(error?.message ?? error).slice(0, 200)}`, en: `Critique failed: ${String(error?.message ?? error).slice(0, 200)}` };
      } finally {
        job.finishedAt = clock.now();
        // Same usage row the plan routes write: Claude (subscription) costs 0, Gemini at its token price.
        try {
          await workspace.client(true).from('usage_logs').insert({
            user_id: user.id, action: 'enhance', model: provider === 'claude' ? PLAN_CLAUDE_MODEL : PLAN_GEMINI_MODEL,
            prompt: `Content Factory · montage critic: ${project.topic ?? ''}`.slice(0, 500), image_count: 0,
            estimated_cost: provider === 'claude' ? 0 : geminiActualUsd(usage, clock.now()) ?? estimateUsd,
          });
        } catch { /* usage logging never fails a critique */ }
        // The paid critique is spent money of the episode (its usage price, or the estimate when it is unknown).
        if (provider === 'gemini') recordSideCost(workspace, project.id, { kind: 'gemini_montage_critic', usd: geminiActualUsd(usage, clock.now()), estimateUsd, label: 'montage critic', at: clock.now() });
        log(`[content-factory] montage critique status=${job.state} provider=${provider}`);
      }
    })();
    return job;
  }

  // ── Bitti ───────────────────────────────────────────────────────────────

  /** Actual spend vs the plan's estimate, from the production core's numbers. */
  function costSummary(project) {
    const plan = project.planState.plan;
    const production = normalizeProduction(project.production);
    const budget = budgetView(production, getBudgetCapUsd(project));
    const prices = factoryUnitPrices(workspace);
    const image = unitPrice('still', prices), clip = unitPrice('video', prices);
    const clips = plan.scenes.filter(s => s.kind === 'video').length;
    const estimateUsd = Math.round(((plan.characters?.length ?? 0) + plan.scenes.length) * image.usd * 10000 + clips * clip.usd * 10000) / 10000;
    return { actualUsd: budget.spentUsd, actualApprox: budget.spentApprox, estimateUsd, estimateApprox: !image.verified || (clips > 0 && !clip.verified) };
  }

  function finish(projectId, renderId) {
    const project = requireProject(projectId);
    const montage = normalizeMontage(project.montage, project.planState.plan);
    const record = montage.renders.find(r => r.id === renderId);
    if (!record) throw new MontageError('no_render', 404);
    if (record.quality !== 'final') throw new MontageError('not_final', 409);
    const file = renderFile(project.id, record.id);
    if (!fs.existsSync(file)) throw new MontageError('no_render', 404);
    const userId = workspace.user.id;
    const storagePath = `${userId}/content-factory/${project.id}/${record.id}.mp4`;
    const target = workspace.mediaPath(storagePath);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    if (!fs.existsSync(target)) { const temp = `${target}.${randomBytes(4).toString('hex')}.tmp`; fs.copyFileSync(file, temp); fs.renameSync(temp, target); }
    // The gallery's own folder rows (series folder > episode folder), created once by the production core helper.
    const { production } = mutateProduction(workspace, project.id, (prod, current) => {
      if (prod.folder?.episodeFolderId && workspace.get('folders', prod.folder.episodeFolderId)) return { unchanged: true };
      ensureEpisodeFolders(workspace, current, prod, clock.now());
      return {};
    });
    const folder = production.folder;
    const galleryId = `cf-final-${record.id}`;
    const plan = project.planState.plan;
    if (!workspace.get('generations', galleryId)) {
      workspace.put('generations', galleryId, {
        id: galleryId, user_id: userId, prompt: `${plan.episode?.title ?? project.topic ?? 'Content Factory'}`.slice(0, 500), url: workspace.mediaUrl(storagePath),
        type: 'video', aspect_ratio: plan.aspectRatio ?? '9:16', resolution: '1080p', image_model: 'hyperframes', folder_id: folder.episodeFolderId,
        reference_images: [], created_at: clock.now(), status: 'completed', is_favorite: false, storage_path: storagePath,
        metadata: { source: 'content-factory', kind: 'montage', projectId: project.id, renderId: record.id, durationSec: record.durationSec, originalPrompt: project.topic ?? '' },
      });
    }
    const prod = normalizeProduction(readMontageProject(workspace, project.id).production);
    const doneOf = kind => Object.values(prod.items).filter(item => item?.kind === kind && selectedAttempt(item)?.status === STATUS.DONE).length;
    const runProvider = project.planState.run?.provider ?? null;
    const final = {
      galleryId, renderId: record.id, savedAt: clock.now(), folder, storagePath,
      durationSec: record.durationSec, sceneCount: record.sceneCount, stillCount: doneOf('still'), clipCount: doneOf('video'),
      ...costSummary(readMontageProject(workspace, project.id)),
      providers: {
        plan: runProvider === 'gemini' ? `Gemini (${PLAN_GEMINI_MODEL})` : runProvider === 'claude' ? `Claude (${PLAN_CLAUDE_MODEL})` : null,
        images: 'Nano Banana 2.1 · Wiro', video: doneOf('video') ? `Seedance 2.5 · Wiro (${FACTORY_VIDEO_MODEL})` : null,
        render: `HyperFrames ${HYPERFRAMES_VERSION} · ${process.platform === 'darwin' ? 'Mac' : 'local'}`,
      },
    };
    mutateMontage(workspace, project.id, (m, current) => {
      m.final = final;
      m.renders = m.renders.map(r => (r.id === record.id ? { ...r, galleryId } : r));
      return { projectPatch: forwardStep(current, 'done') };
    }, { bump: false });
    log(`[content-factory] finished project=${project.id} render=${record.id}`);
    return { ...final, url: mediaUrl(storagePath) };
  }

  /** Locked character sheets (and, for a duplicate, every chosen still and clip) as finished, already-paid results. */
  function carryProduction(source, targetId, kinds) {
    const from = normalizeProduction(source.production);
    mutateProduction(workspace, targetId, prod => {
      for (const item of Object.values(from.items)) {
        if (!item || !kinds.includes(item.kind)) continue;
        if (item.kind === 'character' && !item.locked) continue;
        const chosen = selectedAttempt(item);
        if (!chosen?.asset) continue;
        prod.items[item.id] = {
          ...item, selected: 1,
          // No plan generation: a carried result belongs to no plan of the new episode, so it is never "older plan".
          attempts: [{ ...chosen, n: 1, approvalId: null, estimateUsd: 0, actualUsd: 0, charged: false, planGeneration: null, carriedFrom: { projectId: source.id, n: chosen.n } }],
        };
      }
      return {};
    });
  }

  function createEpisode(source, topic, extra = {}) {
    const draft = Object.fromEntries(DRAFT_KEYS.map(key => [key, source[key]]).filter(([, value]) => value !== undefined));
    let created;
    try { created = contentFactoryRpc(workspace, 'create_content_factory_project', { p_draft: { ...draft, topic, ...extra }, p_series_id: source.seriesId }); }
    catch (error) {
      if (error.code === 'CF_LIMIT') throw new MontageError('limit', 409);
      if (error.code === 'CF_INVALID') throw new MontageError('invalid', 400, String(error.message).slice(0, 200));
      throw error;
    }
    return created;
  }

  function newEpisode(projectId, topic) {
    const source = readMontageProject(workspace, projectId);
    if (!source) throw new MontageError('not_found', 404);
    if (typeof topic !== 'string' || !topic.trim()) throw new MontageError('empty_topic', 400);
    const created = createEpisode(source, topic.trim());
    carryProduction(source, created.id, ['character']);
    return readMontageProject(workspace, created.id);
  }

  function duplicate(projectId) {
    const source = requireProject(projectId);
    const created = createEpisode(source, source.topic, { title: source.title ?? '' });
    const current = readMontageProject(workspace, created.id);
    const montage = normalizeMontage(source.montage, source.planState.plan);
    workspace.put('content_factory_projects', created.id, {
      ...current, planState: { ...source.planState }, step: source.step === 'done' ? 'montage' : source.step,
      montage: { version: montage.version, revision: 0, edits: montage.edits, renders: [], studio: null, critique: null, final: null },
      // Clip trims and sound picks (free) come along with the clips.
      ...(source.mix ? { mix: { ...normalizeMix(source.mix), revision: 0 } } : {}),
      updatedAt: Math.max(clock.now(), current.updatedAt + 1),
    });
    carryProduction(source, created.id, ['character', 'still', 'video']);
    return readMontageProject(workspace, created.id);
  }

  async function exportFolder(projectId) {
    const project = requireProject(projectId);
    const { gathered, built, montage } = build(project, { placeholders: true });
    const name = safeLabel(`${project.seriesTitle ?? ''} #${project.episodeNumber ?? 1}${project.title ? ` ${project.title}` : ''}`);
    fs.mkdirSync(exportRoot, { recursive: true });
    let dest = path.join(exportRoot, name);
    for (let n = 2; fs.existsSync(dest); n++) dest = path.join(exportRoot, `${name} (${n})`);
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, 'plan.json'), JSON.stringify(project.planState.plan, null, 2));
    fs.writeFileSync(path.join(dest, 'montage.json'), JSON.stringify({ edits: montage.edits, timeline: built.timeline, warnings: built.warnings, cues: built.cues }, null, 2));
    const finalRender = montage.final?.renderId ?? montage.renders.find(r => r.quality === 'final')?.id;
    if (finalRender && fs.existsSync(renderFile(project.id, finalRender))) fs.copyFileSync(renderFile(project.id, finalRender), path.join(dest, 'video.mp4'));
    // The HyperFrames project (opens in Studio and renders with the CLI), with its own copy of the media.
    const composed = compose(project, built, gathered, 'export'); // its own folder: a running render reads timeline/
    fs.cpSync(composed.projectDir, path.join(dest, 'hyperframes'), { recursive: true });
    fs.cpSync(gathered.mediaDir, path.join(dest, 'media'), { recursive: true });
    try { await openImpl('/usr/bin/open', ['-R', dest]); } catch { /* the copy is there even if Finder does not open */ }
    return { path: dest };
  }

  async function reveal(projectId) {
    const project = requireProject(projectId);
    const montage = normalizeMontage(project.montage, project.planState.plan);
    if (!montage.final?.storagePath) throw new MontageError('not_saved', 409);
    const file = workspace.mediaPath(montage.final.storagePath);
    if (!fs.existsSync(file)) throw new MontageError('not_saved', 409);
    try { await openImpl('/usr/bin/open', ['-R', file]); } catch { throw new MontageError('open_failed', 500); }
    return { revealed: true };
  }

  // ── HTTP ────────────────────────────────────────────────────────────────

  const language = req => {
    const lang = req.body?.lang ?? req.query?.lang;
    return LANGS.has(lang) ? lang : LANGS.has(workspace.setting('contentFactorySettings')?.language) ? workspace.setting('contentFactorySettings').language : 'tr';
  };
  const body = (code, lang, detail) => ({ error: (MONTAGE_MESSAGES[code] ?? MONTAGE_MESSAGES.unexpected)[lang], code, messages: MONTAGE_MESSAGES[code] ?? MONTAGE_MESSAGES.unexpected, ...(detail != null ? { detail } : {}) });

  async function route(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const user = await requireUser(req, res);
    if (!user) return;
    const lang = language(req);
    try {
      if (req.method === 'GET') return res.status(200).json({ montage: await view(req.query?.projectId) });
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
      const { action, projectId } = req.body ?? {};
      switch (action) {
        case 'save': saveEdits(workspace, projectId, req.body.edits, req.body.revision); return res.status(200).json({ montage: await view(projectId) });
        case 'preview': return res.status(200).json({ preview: preview(projectId) });
        case 'render': await startRender(projectId, { quality: req.body.quality, source: req.body.source ?? 'timeline' }); return res.status(202).json({ montage: await view(projectId) });
        case 'cancel': return res.status(200).json({ cancelled: cancelRender(projectId), montage: await view(projectId) });
        case 'studio': await openStudio(projectId, { reset: req.body.reset === true }); return res.status(200).json({ montage: await view(projectId) });
        case 'critique': startCritique(projectId, { provider: req.body.provider, confirmUsd: req.body.confirmUsd, lang }, req, user); return res.status(202).json({ montage: await view(projectId) });
        case 'critique_cancel': { const job = critiques.get(projectId); if (job?.state === 'running') job.abort.abort(); return res.status(200).json({ montage: await view(projectId) }); }
        case 'finish': { const final = finish(projectId, req.body.renderId); return res.status(200).json({ final, montage: await view(projectId) }); }
        case 'new_episode': { const project = newEpisode(projectId, req.body.topic); return res.status(201).json({ project }); }
        case 'duplicate': { const project = duplicate(projectId); return res.status(201).json({ project }); }
        case 'export': return res.status(200).json({ export: await exportFolder(projectId) });
        case 'reveal': return res.status(200).json(await reveal(projectId));
        default: return res.status(400).json(body('invalid', lang));
      }
    } catch (error) {
      if (error instanceof MontageError) return res.status(error.status).json(body(error.code, lang, error.detail));
      console.warn(`[content-factory] montage request failed: ${error?.message ?? error}`);
      return res.status(500).json(body('unexpected', lang));
    }
  }

  return {
    routes: { 'content-factory-montage': route },
    view, preview, startRender, cancelRender, openStudio, startCritique, finish, newEpisode, duplicate, exportFolder, reveal,
    /** Test hooks: wait for the current render / critique of a project. */
    renderSettled: id => renders.get(id)?.done ?? Promise.resolve(),
    critiqueSettled: id => critiques.get(id)?.done ?? Promise.resolve(),
  };
}

/** Starts a macOS `open` and waits for it to hand off (it returns at once). */
function defaultOpen(command, args) {
  return new Promise((resolve, reject) => {
    if (command !== '/usr/bin/open') return reject(new Error('Only /usr/bin/open is allowed.'));
    const child = spawn(command, args, { stdio: 'ignore', env: { PATH: '/usr/bin:/bin' } });
    child.on('error', reject);
    child.on('close', code => (code === 0 ? resolve() : reject(new Error(`open exited with ${code}`))));
  });
}
