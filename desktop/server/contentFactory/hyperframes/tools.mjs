// System tool lookup (ffmpeg/ffprobe) and render process bookkeeping.
//
// ffmpeg is never shipped or downloaded: it is found on the machine or the
// user is told to run `brew install ffmpeg`.
//
// Render processes: the CLI is spawned in its own process group, but
// puppeteer starts every Chrome detached, i.e. in a process group of its
// own. A tracker records the CLI group and every descendant group it sees in
// a small JSON state file under the runtime dir. On the next start the app
// kills only groups recorded there, and only when a live member's command
// line still contains one of our runtime paths (so a reused PID is never hit).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const SYSTEM_TOOL_DIRS = Object.freeze(['/opt/homebrew/bin', '/usr/local/bin']);
export const FFMPEG_MISSING = Object.freeze({
  tr: 'ffmpeg bulunamadı. Terminal\'de "brew install ffmpeg" komutunu çalıştırın, sonra yeniden deneyin.',
  en: 'ffmpeg was not found. Run "brew install ffmpeg" in Terminal, then try again.',
});

export const isExecutable = (fsImpl, file) => {
  try { if (!fsImpl.statSync(file).isFile()) return false; fsImpl.accessSync(file, fs.constants.X_OK); return true; } catch { return false; }
};

/**
 * Find ffmpeg or ffprobe. Order: explicit `configured` path, then
 * HYPERFRAMES_FFMPEG_PATH / HYPERFRAMES_FFPROBE_PATH (ffprobe also tries the
 * folder of HYPERFRAMES_FFMPEG_PATH), then PATH, then /opt/homebrew/bin, then
 * /usr/local/bin.
 * @returns {{ path: string|null, present: boolean, source: 'configured'|'env'|'path'|'system'|null, message: {tr:string,en:string}|null }}
 */
export function locateTool(name, { configured, env = process.env, fs: fsImpl = fs } = {}) {
  if (name !== 'ffmpeg' && name !== 'ffprobe') throw new Error(`Unknown tool ${name}.`);
  const found = (file, source) => ({ path: file, present: true, source, message: null });
  if (configured) return { path: configured, present: isExecutable(fsImpl, configured), source: 'configured', message: isExecutable(fsImpl, configured) ? null : FFMPEG_MISSING };
  const envFfmpeg = env.HYPERFRAMES_FFMPEG_PATH && path.isAbsolute(env.HYPERFRAMES_FFMPEG_PATH) ? env.HYPERFRAMES_FFMPEG_PATH : null;
  const envOwn = name === 'ffmpeg' ? envFfmpeg : (env.HYPERFRAMES_FFPROBE_PATH && path.isAbsolute(env.HYPERFRAMES_FFPROBE_PATH) ? env.HYPERFRAMES_FFPROBE_PATH : null);
  const envCandidates = [envOwn, name === 'ffprobe' && envFfmpeg ? path.join(path.dirname(envFfmpeg), 'ffprobe') : null].filter(Boolean);
  for (const file of envCandidates) if (isExecutable(fsImpl, file)) return found(file, 'env');
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    if (isExecutable(fsImpl, file)) return found(file, 'path');
  }
  for (const dir of SYSTEM_TOOL_DIRS) {
    const file = path.join(dir, name);
    if (isExecutable(fsImpl, file)) return found(file, 'system');
  }
  return { path: null, present: false, source: null, message: FFMPEG_MISSING };
}

/** `ps` snapshot: [{ pid, ppid, pgid, command }]. */
export function listProcesses() {
  return new Promise(resolve => {
    execFile('/bin/ps', ['-axo', 'pid=,ppid=,pgid=,command='], { maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      if (error) return resolve([]);
      resolve(String(stdout).split('\n').map(line => line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
        .map(([, pid, ppid, pgid, command]) => ({ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), command })));
    });
  });
}

/**
 * @param {object} o
 * @param {string} o.stateFile JSON file under the runtime dir
 * @param {string[]} o.markers path fragments a process of ours has in its command line (e.g. the tools dir)
 * @param {() => Promise<{pid:number,ppid:number,pgid:number,command:string}[]>} [o.psImpl]
 * @param {(pid:number, sig:string|number) => void} [o.killImpl]
 */
const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; } };

/**
 * Several app builds share one data folder, so every record names the server
 * that started it (`server`); startup cleanup leaves records of a server that
 * is still running alone.
 */
export function createProcessTracker({ stateFile, markers, psImpl = listProcesses, killImpl = process.kill, intervalMs = 2_000, fs: fsImpl = fs, ownPid = process.pid, isAlive = pidAlive }) {
  if (!path.isAbsolute(stateFile)) throw new Error('stateFile must be absolute.');
  const marks = (markers || []).filter(m => typeof m === 'string' && m.length >= 8);
  if (!marks.length) throw new Error('At least one runtime path marker is required.');
  const read = () => {
    try { const data = JSON.parse(fsImpl.readFileSync(stateFile, 'utf8')); return Array.isArray(data?.groups) ? data.groups.filter(g => Number.isSafeInteger(g?.pgid) && g.pgid > 1) : []; } catch { return []; }
  };
  const write = groups => {
    fsImpl.mkdirSync(path.dirname(stateFile), { recursive: true, mode: 0o700 });
    const temp = `${stateFile}.${process.pid}.tmp`;
    fsImpl.writeFileSync(temp, JSON.stringify({ groups }), { mode: 0o600 });
    fsImpl.renameSync(temp, stateFile);
  };
  const ours = proc => marks.some(m => proc.command.includes(m));
  /** Kill recorded groups that still have one of our processes in them. */
  const sweep = async pgids => {
    const wanted = new Set(pgids.filter(p => p > 1 && p !== ownPid));
    if (!wanted.size) return [];
    const procs = await psImpl();
    const killed = [];
    for (const pgid of wanted) {
      const members = procs.filter(p => p.pgid === pgid && p.pid !== ownPid && ours(p));
      if (!members.length) continue;
      try { killImpl(-pgid, 'SIGKILL'); } catch { for (const m of members) { try { killImpl(m.pid, 'SIGKILL'); } catch { /* gone */ } } }
      killed.push(pgid);
    }
    return killed;
  };
  const remove = owner => write(read().filter(g => g.owner !== owner));
  return {
    stateFile,
    recorded: read,
    /** Start recording a freshly spawned CLI (its pid is its pgid). */
    track(pid) {
      if (!Number.isSafeInteger(pid) || pid <= 1) return { finish: async () => [] };
      write([...read().filter(g => g.pgid !== pid), { pgid: pid, owner: pid, server: ownPid, at: Date.now() }]);
      const seen = new Set([pid]);
      let stopped = false;
      const scan = async () => {
        const procs = await psImpl();
        const tree = new Set([pid]); let grew = true;
        while (grew) { grew = false; for (const p of procs) if (!tree.has(p.pid) && tree.has(p.ppid)) { tree.add(p.pid); grew = true; } }
        const fresh = [...new Set(procs.filter(p => tree.has(p.pid) && !seen.has(p.pgid) && p.pgid > 1 && ours(p)).map(p => p.pgid))];
        if (!fresh.length || stopped) return;
        for (const pgid of fresh) seen.add(pgid);
        write([...read(), ...fresh.map(pgid => ({ pgid, owner: pid, server: ownPid, at: Date.now() }))]);
      };
      const timer = setInterval(() => { scan().catch(() => {}); }, intervalMs);
      timer.unref?.();
      return {
        scan,
        /** Stop recording; kill any recorded descendant group still alive; drop this run's entries. */
        async finish() {
          stopped = true; clearInterval(timer);
          const groups = read().filter(g => g.owner === pid && g.pgid !== pid).map(g => g.pgid);
          const killed = await sweep(groups).catch(() => []);
          remove(pid);
          return killed;
        },
      };
    },
    /** Startup: kill groups recorded by a server that is gone; keep (and never touch) a live server's records. */
    async cleanupOrphans() {
      const groups = read();
      if (!groups.length) return { killed: [], recorded: 0, kept: 0 };
      const live = g => Number.isSafeInteger(g.server) && g.server > 1 && g.server !== ownPid && isAlive(g.server);
      const kept = groups.filter(live);
      const killed = await sweep(groups.filter(g => !live(g)).map(g => g.pgid).filter(pgid => !kept.some(k => k.pgid === pgid)));
      write(kept);
      return { killed, recorded: groups.length, kept: kept.length };
    },
  };
}
