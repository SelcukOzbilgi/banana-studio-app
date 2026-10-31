// Fork: "Reel'den çıkar" from the user's own video file(s). ffmpeg (found the
// way the HyperFrames runtime finds it, hyperframes/tools.mjs) measures the
// length and the cuts, then grabs a few small keyframes. Only numbers and these
// frames leave this module; the frames are deleted right after the call and
// nothing from the video is stored in the style.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { locateTool } from '../hyperframes/tools.mjs';
import { STYLE_LIMITS, snapDuration } from '../../../../src/lib/contentFactory/styles.ts';

export const MAX_REEL_FILES = 3;
export const MAX_FRAMES = 6;
/** Only the first part of a long file is analysed. */
export const ANALYSE_SECONDS = 180;
const SCENE_THRESHOLD = 0.3;
const TOOL_TIMEOUT_MS = 120_000;
const round1 = value => Math.round(value * 10) / 10;

export class ReelError extends Error {
  constructor(code, tr, en) { super(en); this.code = code; this.messages = { tr, en }; }
}

/** execFile with a timeout, an abort signal and a bounded output. */
export function runTool(file, args, { signal, timeoutMs = TOOL_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, signal, env: { PATH: '/usr/bin:/bin' } }, (error, stdout, stderr) => {
      if (error) return reject(Object.assign(error, { stderr: String(stderr).slice(-2000) }));
      resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
    child.stdin?.end();
  });
}

/** Cut times from ffmpeg's showinfo log (scene-change frames). */
export function parseCuts(stderr, duration) {
  const times = [];
  for (const match of String(stderr).matchAll(/pts_time:\s*([0-9]+(?:\.[0-9]+)?)/g)) {
    const t = Number(match[1]);
    if (Number.isFinite(t) && t > 0.2 && t < duration - 0.2 && (!times.length || t - times[times.length - 1] > 0.15)) times.push(t);
  }
  return times;
}

/** Scene lengths from cut times. */
export function sceneLengths(cuts, duration) {
  const marks = [0, ...cuts, duration];
  return marks.slice(1).map((end, i) => end - marks[i]).filter(length => length > 0);
}

/**
 * The tempo strip for the style: measured scene lengths stretched to the
 * snapped duration, merged down to the strip limit.
 */
export function stripFromLengths(lengths, totalSeconds, videoEvery = 4) {
  let scenes = lengths.slice();
  while (scenes.length > STYLE_LIMITS.beats) {
    // Merge the shortest neighbour pair until it fits.
    let best = 0;
    for (let i = 1; i < scenes.length - 1; i++) if (scenes[i] + scenes[i + 1] < scenes[best] + scenes[best + 1]) best = i;
    scenes.splice(best, 2, scenes[best] + scenes[best + 1]);
  }
  const sum = scenes.reduce((t, x) => t + x, 0) || 1;
  const beats = [];
  let start = 0;
  scenes.forEach((length, index) => {
    const end = index === scenes.length - 1 ? totalSeconds : round1(start + (length / sum) * totalSeconds);
    if (end > start) beats.push({ start: round1(start), end, video: index % videoEvery === 0, label: index === 0 ? 'hook' : `#${index + 1}` });
    start = end;
  });
  return beats;
}

const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]; };

/**
 * @param {{ files: string[], lang?: 'tr'|'en', signal?: AbortSignal, ffmpegPath?: string|null, ffprobePath?: string|null,
 *   run?: typeof runTool, fs?: typeof fs, tmpDir?: string, env?: NodeJS.ProcessEnv }} input
 * @returns {Promise<{ evidence: object, beats: object[], totalSeconds: number, images: { mimeType: string, data: string }[] }>}
 */
export async function analyseReels({ files, signal, ffmpegPath, ffprobePath, run = runTool, fs: fsImpl = fs, tmpDir = os.tmpdir(), env = process.env }) {
  if (!Array.isArray(files) || !files.length) throw new ReelError('no_file', 'Bir video dosyası seç.', 'Pick a video file.');
  if (files.length > MAX_REEL_FILES) throw new ReelError('too_many', `En fazla ${MAX_REEL_FILES} dosya.`, `At most ${MAX_REEL_FILES} files.`);
  const ffmpeg = ffmpegPath ?? locateTool('ffmpeg', { env, fs: fsImpl }).path;
  const ffprobe = ffprobePath ?? locateTool('ffprobe', { env, fs: fsImpl }).path;
  if (!ffmpeg || !ffprobe) throw new ReelError('ffmpeg_missing', 'ffmpeg bulunamadı. Terminal\'de "brew install ffmpeg" çalıştır, sonra yeniden dene.', 'ffmpeg was not found. Run "brew install ffmpeg" in Terminal, then try again.');
  const work = fsImpl.mkdtempSync(path.join(tmpDir, 'banana-cf-reel-'));
  try {
    const clips = [];
    for (const file of files) {
      let probe;
      try { probe = JSON.parse((await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file], { signal })).stdout); }
      catch (error) {
        if (signal?.aborted) throw new ReelError('aborted', 'İptal edildi.', 'Cancelled.');
        throw new ReelError('unreadable', 'Video dosyası okunamadı. MP4 ya da MOV dene.', 'The video file could not be read. Try an MP4 or MOV.');
      }
      const duration = Number(probe?.format?.duration);
      const video = (probe?.streams ?? []).find(stream => stream.codec_type === 'video');
      if (!Number.isFinite(duration) || duration <= 0 || !video) throw new ReelError('unreadable', 'Dosyada video akışı yok.', 'The file has no video stream.');
      const measured = Math.min(duration, ANALYSE_SECONDS);
      let scenes;
      try { scenes = await run(ffmpeg, ['-hide_banner', '-nostats', '-t', String(measured), '-i', file, '-an', '-vf', `scale=320:-2,select='gt(scene,${SCENE_THRESHOLD})',showinfo`, '-f', 'null', '-'], { signal }); }
      catch (error) {
        if (signal?.aborted) throw new ReelError('aborted', 'İptal edildi.', 'Cancelled.');
        throw new ReelError('ffmpeg_failed', 'ffmpeg kesmeleri ölçemedi.', 'ffmpeg could not measure the cuts.');
      }
      const cuts = parseCuts(scenes.stderr, measured);
      clips.push({ file, duration: measured, width: video.width ?? null, height: video.height ?? null, cuts, lengths: sceneLengths(cuts, measured) });
    }
    // Keyframes: the middle of evenly picked scenes, spread over all files.
    const perFile = Math.max(1, Math.floor(MAX_FRAMES / clips.length));
    const images = [];
    for (const [fileIndex, clip] of clips.entries()) {
      const starts = [0, ...clip.cuts];
      const picks = new Set();
      for (let i = 0; i < Math.min(perFile, clip.lengths.length); i++) picks.add(Math.floor((i * clip.lengths.length) / Math.min(perFile, clip.lengths.length)));
      for (const scene of picks) {
        const at = round1(starts[scene] + clip.lengths[scene] / 2);
        const out = path.join(work, `f${fileIndex}-${scene}.jpg`);
        try { await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', String(at), '-i', clip.file, '-frames:v', '1', '-vf', 'scale=512:-2', '-q:v', '5', '-y', out], { signal }); }
        catch { if (signal?.aborted) throw new ReelError('aborted', 'İptal edildi.', 'Cancelled.'); continue; }
        try { images.push({ mimeType: 'image/jpeg', data: fsImpl.readFileSync(out).toString('base64') }); } catch { /* frame missing: skip */ }
      }
    }
    const first = clips[0];
    const lengths = clips.flatMap(clip => clip.lengths);
    const average = lengths.reduce((t, x) => t + x, 0) / Math.max(1, lengths.length);
    const totalSeconds = snapDuration(first.duration);
    const median = percentile(lengths, 0.5) || average;
    // Cuts per minute as a tempo hint: one cut every 1, 2 or 4 beats lands in 80–160 BPM.
    let bpm = 60 / Math.max(0.1, median);
    while (bpm < 80) bpm *= 2;
    while (bpm > 160) bpm /= 2;
    const evidence = {
      files: clips.length,
      durations: clips.map(clip => round1(clip.duration)),
      aspect: first.width && first.height ? `${first.width}:${first.height}` : null,
      cutsPerFile: clips.map(clip => clip.cuts.length),
      sceneCount: lengths.length,
      sceneSec: { min: round1(Math.max(STYLE_LIMITS.sceneSec.min, percentile(lengths, 0.1))), average: round1(average), max: round1(Math.min(STYLE_LIMITS.sceneSec.max, Math.max(percentile(lengths, 0.9), percentile(lengths, 0.1) + 0.5))) },
      firstCutSec: first.cuts[0] != null ? round1(first.cuts[0]) : round1(first.duration),
      cutTimesFirstFile: first.cuts.map(round1).slice(0, 60),
      bpmHint: Math.round(bpm),
    };
    return { evidence, beats: stripFromLengths(first.lengths, totalSeconds), totalSeconds, images };
  } finally {
    try { fsImpl.rmSync(work, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}
