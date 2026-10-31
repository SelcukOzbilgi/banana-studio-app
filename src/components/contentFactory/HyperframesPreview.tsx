import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Loader2, RefreshCw } from 'lucide-react';

/**
 * Content Factory preview: `<hyperframes-player>` (@hyperframes/player 0.8.221,
 * bundled by Vite, loaded with a dynamic import; no CDN) plus the HyperFrames
 * runtime card. The panel uses both through PlanPreview.tsx (draft animatic).
 *
 * The desktop server serves composed projects at
 * `/content-factory/preview/<runId>/index.html` (only run ids it registered),
 * with a stricter CSP that allows framing by the app only.
 */

export type PreviewLang = 'tr' | 'en';

export interface HyperframesPreviewProps {
  /** Preview URL from the server's preview registry, e.g. `/content-factory/preview/<runId>/index.html`. `null` shows a placeholder. */
  src: string | null;
  /** UI language; Turkish by default. */
  lang?: PreviewLang;
  /** Placeholder and frame aspect before the composition reports its size. Default `9:16`. */
  aspect?: '9:16' | '16:9' | '1:1';
  /** Player controls (play, scrub, speed, volume). Default `true`. */
  controls?: boolean;
  /** Start playing once ready. Default `false`. */
  autoplay?: boolean;
  /** Start muted. Default `false`. */
  muted?: boolean;
  /** Show the runtime status card (CLI, Chrome, ffmpeg) under the player. Default `true`. */
  showRuntime?: boolean;
  /** Called on the player's `ready` event with the composition duration in seconds. */
  onReady?: (info: { durationSec: number }) => void;
  /** Called on the player's `timeupdate` event. */
  onTimeUpdate?: (currentSec: number) => void;
  /** Called with a readable message when the player reports an error. */
  onError?: (message: string) => void;
  /** Receives the `<hyperframes-player>` element once created (null when it goes away), e.g. to call `seek()`. */
  onPlayer?: (player: HTMLElement | null) => void;
  className?: string;
}

const TEXT = {
  tr: {
    empty: 'Önizleme henüz hazır değil.',
    loading: 'Oynatıcı yükleniyor…',
    playerFailed: 'Oynatıcı açılamadı.',
    runtime: 'HyperFrames çalışma ortamı',
    refresh: 'Yenile',
    ready: 'Render için hazır.',
    cli: 'HyperFrames CLI',
    chrome: 'Render için Chrome',
    ffmpeg: 'ffmpeg',
    installed: 'Kurulu',
    missing: 'Eksik',
    installCli: 'CLI\'ı kur',
    downloadChrome: 'Chrome\'u indir',
    confirmCli: (download: string, disk: string) => `HyperFrames CLI ${download} indirilecek ve diskte yaklaşık ${disk} yer kaplayacak. Onaylıyor musunuz?`,
    confirmChrome: (download: string, disk: string) => `Chrome (headless) ${download} indirilecek ve diskte yaklaşık ${disk} yer kaplayacak. Onaylıyor musunuz?`,
    confirm: 'Onayla',
    cancel: 'Vazgeç',
    needsCli: 'Önce CLI\'ı kurun.',
    ffmpegMissing: 'ffmpeg bulunamadı. Terminal\'de "brew install ffmpeg" komutunu çalıştırın, sonra yeniden deneyin.',
    stages: { starting: 'Başlıyor', 'npm-download': 'npm indiriliyor', install: 'Paketler kuruluyor', verify: 'Doğrulanıyor', 'chrome-download': 'Chrome indiriliyor', done: 'Bitti' } as Record<string, string>,
    failed: 'İşlem başarısız',
    stop: 'Durdur',
    unavailable: 'Çalışma ortamı durumu yalnız masaüstü uygulamasında görünür.',
    errors: {
      cancelled: 'İşlem durduruldu.',
      timeout: 'İşlem zamanında bitmedi. Bağlantını kontrol edip yeniden dene.',
      'download-failed': 'İndirme başarısız oldu. Bağlantını kontrol edip yeniden dene.',
      'integrity-failed': 'İndirilen dosya beklenen sürümle eşleşmedi; kurulmadı.',
      'install-failed': 'Kurulum tamamlanamadı. Yeniden dene.',
      'spawn-failed': 'Kurulum aracı başlatılamadı.',
      busy: 'Başka bir kurulum işi sürüyor.',
      'confirm-required': 'Bu işlem onay gerektiriyor.',
    } as Record<string, string>,
  },
  en: {
    empty: 'The preview is not ready yet.',
    loading: 'Loading the player…',
    playerFailed: 'The player could not start.',
    runtime: 'HyperFrames runtime',
    refresh: 'Refresh',
    ready: 'Ready to render.',
    cli: 'HyperFrames CLI',
    chrome: 'Chrome for rendering',
    ffmpeg: 'ffmpeg',
    installed: 'Installed',
    missing: 'Missing',
    installCli: 'Install CLI',
    downloadChrome: 'Download Chrome',
    confirmCli: (download: string, disk: string) => `The HyperFrames CLI will download ${download} and use about ${disk} of disk. Continue?`,
    confirmChrome: (download: string, disk: string) => `Headless Chrome will download ${download} and use about ${disk} of disk. Continue?`,
    confirm: 'Confirm',
    cancel: 'Cancel',
    needsCli: 'Install the CLI first.',
    ffmpegMissing: 'ffmpeg was not found. Run "brew install ffmpeg" in Terminal, then try again.',
    stages: { starting: 'Starting', 'npm-download': 'Downloading npm', install: 'Installing packages', verify: 'Verifying', 'chrome-download': 'Downloading Chrome', done: 'Done' } as Record<string, string>,
    failed: 'Failed',
    stop: 'Stop',
    unavailable: 'Runtime status is only available in the desktop app.',
    errors: {
      cancelled: 'Stopped.',
      timeout: 'The job did not finish in time. Check your connection and try again.',
      'download-failed': 'The download failed. Check your connection and try again.',
      'integrity-failed': 'The downloaded file did not match the expected version; nothing was installed.',
      'install-failed': 'The install did not finish. Try again.',
      'spawn-failed': 'The installer could not start.',
      busy: 'Another runtime job is running.',
      'confirm-required': 'This needs confirmation.',
    } as Record<string, string>,
  },
} as const;

const ASPECT_CLASS = { '9:16': 'aspect-[9/16]', '16:9': 'aspect-video', '1:1': 'aspect-square' } as const;
const PLAYER_TAG = 'hyperframes-player';

/** Human size, e.g. 97.5 MB. */
export function formatBytes(bytes: number | null | undefined) {
  if (!bytes || bytes <= 0) return '0 MB';
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

/** Folder of a preview URL, for the player's local `runtime-src` fallback (never the CDN default). */
export function runtimeSrcFor(src: string) {
  return `${src.replace(/[^/]*$/, '')}vendor/hyperframe.runtime.iife.js`;
}

let playerModule: Promise<unknown> | null = null;
const loadPlayer = () => (playerModule ??= import('@hyperframes/player'));

export function HyperframesPreview({ src, lang = 'tr', aspect = '9:16', controls = true, autoplay = false, muted = false, showRuntime = true, onReady, onTimeUpdate, onError, onPlayer, className = '' }: HyperframesPreviewProps) {
  const t = TEXT[lang];
  const host = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onReady, onTimeUpdate, onError, onPlayer });
  callbacks.current = { onReady, onTimeUpdate, onError, onPlayer };
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const container = host.current;
    if (!src || !container) { setState('idle'); return; }
    let cancelled = false;
    let player: HTMLElement | null = null;
    setState('loading'); setMessage('');
    const fail = (text: string) => { if (cancelled) return; setState('error'); setMessage(text); callbacks.current.onError?.(text); };
    loadPlayer().then(() => {
      if (cancelled) return;
      player = document.createElement(PLAYER_TAG);
      // Opaque origin for the preview frame (the player then drops allow-same-origin): scripts in the
      // composition, including the downloaded HyperFrames runtime, get no app cookie, no /api access
      // and no window.parent.document. Set before `src` so the first load is already sandboxed.
      player.setAttribute('sandbox-origin', '');
      player.setAttribute('runtime-src', runtimeSrcFor(src));
      if (controls) player.setAttribute('controls', '');
      if (muted) player.setAttribute('muted', '');
      player.style.display = 'block'; player.style.width = '100%'; player.style.height = '100%';
      player.addEventListener('ready', event => {
        setState('ready');
        const duration = Number((event as CustomEvent).detail?.duration ?? (player as unknown as { duration?: number }).duration ?? 0);
        callbacks.current.onReady?.({ durationSec: Number.isFinite(duration) ? duration : 0 });
        if (autoplay) (player as unknown as { play?: () => void }).play?.();
      });
      player.addEventListener('timeupdate', event => { const time = Number((event as CustomEvent).detail?.currentTime); if (Number.isFinite(time)) callbacks.current.onTimeUpdate?.(time); });
      for (const name of ['error', 'playbackerror']) player.addEventListener(name, event => fail(String((event as CustomEvent).detail?.message || t.playerFailed)));
      player.setAttribute('src', src);
      container.replaceChildren(player);
      callbacks.current.onPlayer?.(player);
    }).catch(() => fail(t.playerFailed));
    return () => { cancelled = true; (player as unknown as { pause?: () => void } | null)?.pause?.(); if (player) callbacks.current.onPlayer?.(null); player?.remove(); };
  }, [src, controls, muted, autoplay, t]);

  return <div className={`space-y-3 ${className}`}>
    <div className={`relative w-full overflow-hidden rounded-xl border border-white/10 bg-black ${ASPECT_CLASS[aspect]}`}>
      <div ref={host} className="absolute inset-0" data-testid="hyperframes-preview-host" />
      {state !== 'ready' && <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-gray-400">
        {state === 'idle' && t.empty}
        {state === 'loading' && <span className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />{t.loading}</span>}
        {state === 'error' && <span className="flex items-center gap-2 text-amber-300"><AlertTriangle className="h-4 w-4" />{message || t.playerFailed}</span>}
      </div>}
    </div>
    {showRuntime && <HyperframesRuntimeCard lang={lang} />}
  </div>;
}

type ToolState = { present: boolean; path: string | null; message?: { tr: string; en: string } | null };
type RuntimeStatus = {
  ready: boolean; missing: string[];
  cli: { present: boolean; version: string | null; expectedVersion: string; downloadBytes: number; diskBytes: number };
  chrome: { present: boolean; downloadBytes: number; diskBytes: number };
  ffmpeg: ToolState; ffprobe: ToolState;
};
type RuntimeJob = { id: string; kind: 'install-cli' | 'download-chrome'; state: 'running' | 'done' | 'failed'; progress: { stage: string; pct: number; bytes?: number; totalBytes?: number; packages?: number; diskBytes?: number }; error: { code: string; message: string } | null };
type Plan = { downloadBytes: number; diskBytes: number; method?: string };
type RuntimeResponse = { status: RuntimeStatus; job: RuntimeJob | null; plans: Record<'install-cli' | 'download-chrome', Plan> };

const RUNTIME_API = '/api/content-factory/hyperframes-runtime';

export interface HyperframesRuntimeCardProps {
  /** UI language; Turkish by default. */
  lang?: PreviewLang;
  /** Called after an install or download finishes successfully. */
  onChanged?: (status: RuntimeStatus) => void;
  className?: string;
}

/** Runtime status (CLI, Chrome, ffmpeg) with confirmed install buttons that call the desktop server. */
export function HyperframesRuntimeCard({ lang = 'tr', onChanged, className = '' }: HyperframesRuntimeCardProps) {
  const t = TEXT[lang];
  const [data, setData] = useState<RuntimeResponse | null>(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState<null | 'install-cli' | 'download-chrome'>(null);
  const lastJob = useRef<string | null>(null);
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const load = useCallback(async () => {
    try {
      const response = await fetch(RUNTIME_API, { cache: 'no-store' });
      const value = await response.json().catch(() => null);
      if (!response.ok || !value?.status) throw new Error((value?.code && t.errors[value.code]) || t.unavailable);
      setData(value); setError('');
      const job: RuntimeJob | null = value.job;
      if (job && job.state === 'done' && lastJob.current === job.id) { lastJob.current = null; changed.current?.(value.status); }
    } catch (err) { setError(err instanceof Error ? err.message : t.unavailable); }
  }, [t]);

  useEffect(() => { void load(); }, [load]);
  const running = data?.job?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => { void load(); }, 1000);
    return () => window.clearInterval(timer);
  }, [running, load]);

  const start = async (action: 'install-cli' | 'download-chrome') => {
    setAsking(null);
    try {
      const response = await fetch(RUNTIME_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, confirm: true }) });
      const value = await response.json().catch(() => null);
      if (!response.ok) throw new Error((value?.code && t.errors[value.code]) || t.failed);
      lastJob.current = value?.job?.id ?? null;
    } catch (err) { setError(err instanceof Error ? err.message : t.failed); }
    await load();
  };
  const stop = async () => {
    try { await fetch(RUNTIME_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cancel' }) }); }
    catch { /* the next poll shows the state */ }
    await load();
  };

  if (!data) return <div className={`rounded-xl border border-white/10 p-3 text-xs text-gray-400 ${className}`}>{error || <Loader2 className="h-4 w-4 animate-spin" />}</div>;
  const { status, job, plans } = data;
  const ffmpegOk = status.ffmpeg.present && status.ffprobe.present;
  const row = (label: string, ok: boolean, detail?: string) => <div className="flex items-center justify-between gap-3">
    <span className="text-xs text-gray-200">{label}{detail && <span className="ml-2 text-[11px] text-gray-500">{detail}</span>}</span>
    <span className={`flex items-center gap-1 text-[11px] ${ok ? 'text-emerald-300' : 'text-amber-300'}`}>{ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}{ok ? t.installed : t.missing}</span>
  </div>;
  const button = (action: 'install-cli' | 'download-chrome', label: string, disabled: boolean) => <button type="button" disabled={disabled || running}
    onClick={() => setAsking(action)} className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-violet-300 hover:bg-white/5 disabled:text-gray-500">
    <Download className="h-3.5 w-3.5" />{label} · {formatBytes(plans[action].downloadBytes)}
  </button>;

  return <section className={`space-y-2 rounded-xl border border-white/10 p-3 ${className}`} aria-label={t.runtime}>
    <div className="flex items-center justify-between">
      <h3 className="text-xs font-semibold text-gray-200">{t.runtime}</h3>
      <button type="button" onClick={() => void load()} className="rounded p-1 text-gray-500 hover:bg-white/5 hover:text-gray-200" title={t.refresh} aria-label={t.refresh}><RefreshCw className="h-3.5 w-3.5" /></button>
    </div>
    {row(t.cli, status.cli.present && status.cli.version === status.cli.expectedVersion, status.cli.version ?? status.cli.expectedVersion)}
    {row(t.chrome, status.chrome.present)}
    {row(t.ffmpeg, ffmpegOk)}
    {!ffmpegOk && <p className="text-[11px] leading-relaxed text-amber-300">{status.ffmpeg.message?.[lang] || status.ffprobe.message?.[lang] || t.ffmpegMissing}</p>}
    {status.ready && <p className="text-[11px] text-emerald-300">{t.ready}</p>}
    <div className="flex flex-wrap gap-2">
      {(!status.cli.present || status.cli.version !== status.cli.expectedVersion) && button('install-cli', t.installCli, false)}
      {!status.chrome.present && button('download-chrome', t.downloadChrome, !status.cli.present)}
    </div>
    {!status.chrome.present && !status.cli.present && <p className="text-[11px] text-gray-500">{t.needsCli}</p>}
    {asking && <div role="alertdialog" className="space-y-2 rounded-lg border border-violet-400/40 bg-violet-500/10 p-2">
      <p className="text-[11px] leading-relaxed text-gray-200">{(asking === 'install-cli' ? t.confirmCli : t.confirmChrome)(formatBytes(plans[asking].downloadBytes), formatBytes(plans[asking].diskBytes))}</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => void start(asking)} className="rounded bg-violet-500 px-2 py-1 text-[11px] font-semibold text-white hover:bg-violet-400">{t.confirm}</button>
        <button type="button" onClick={() => setAsking(null)} className="rounded px-2 py-1 text-[11px] text-gray-300 hover:bg-white/5">{t.cancel}</button>
      </div>
    </div>}
    {job && job.state !== 'done' && <div className="space-y-1">
      <div className="flex justify-between text-[11px] text-gray-400">
        <span>{job.state === 'failed' ? (job.error?.code === 'cancelled' ? t.errors.cancelled : `${t.failed}: ${(job.error?.code && t.errors[job.error.code]) || t.errors['install-failed']}`) : t.stages[job.progress.stage] ?? job.progress.stage}</span>
        {job.state === 'running' && <span className="flex items-center gap-2">{job.progress.totalBytes ? `${formatBytes(job.progress.bytes)} / ${formatBytes(job.progress.totalBytes)}` : `${job.progress.pct}%`}
          <button type="button" onClick={() => void stop()} className="rounded px-1.5 text-[11px] text-gray-300 hover:bg-white/5 hover:text-white">{t.stop}</button></span>}
      </div>
      {job.state === 'running' && <div className="h-1 overflow-hidden rounded bg-white/10"><div className="h-full bg-violet-400 transition-all" style={{ width: `${Math.max(2, Math.min(100, job.progress.pct))}%` }} /></div>}
    </div>}
    {error && <p className="text-[11px] text-amber-300">{error}</p>}
  </section>;
}

export default HyperframesPreview;
