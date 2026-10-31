// Preview registry for composed HyperFrames projects.
//
// http.mjs serves /content-factory/preview/<runId>-<token>/<file> only for run ids
// registered here by the server. A request can never name a folder: the run
// id maps to a composed project directory chosen server-side, and every file
// is resolved with realpath and must stay inside that directory (no "..", no
// dotfiles, no empty segments, no symlink escapes).

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isInside } from './compose.mjs';

export const PREVIEW_PREFIX = '/content-factory/preview/';
const RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * @param {{ fs?: typeof fs, maxRuns?: number, token?: () => string }} [options]
 * maxRuns: oldest registrations are dropped beyond this count.
 * token: random part of each preview URL (tests may pin it). Previews are served
 * without the app cookie to a sandboxed, opaque-origin frame, so the URL itself
 * is the capability: `<runId>-<128-bit token>`. Re-registering a run id retires its old URL.
 */
export function createPreviewRegistry({ fs: fsImpl = fs, maxRuns = 32, token = () => randomBytes(16).toString('hex') } = {}) {
  /** URL key (`<runId>-<token>`) → real folder; run id → current URL key. */
  const runs = new Map();
  const keys = new Map();
  const drop = runId => { const key = keys.get(runId); keys.delete(runId); return key ? runs.delete(key) : false; };
  return {
    /** Register a composed project folder; returns its preview URL path (index.html). */
    register(runId, projectDir) {
      if (typeof runId !== 'string' || !RUN_ID.test(runId)) throw new Error('Invalid preview run id.');
      if (typeof projectDir !== 'string' || !path.isAbsolute(projectDir) || projectDir.includes('\0')) throw new Error('The preview folder must be an absolute path.');
      const real = fsImpl.realpathSync(projectDir);
      if (!fsImpl.statSync(real).isDirectory()) throw new Error('The preview folder is not a directory.');
      const secret = String(token());
      if (!/^[A-Za-z0-9]{16,64}$/.test(secret)) throw new Error('Invalid preview token.');
      drop(runId);
      const key = `${runId}-${secret}`;
      runs.set(key, real); keys.set(runId, key);
      while (keys.size > maxRuns) drop(keys.keys().next().value);
      return `${PREVIEW_PREFIX}${key}/index.html`;
    },
    unregister(runId) { return drop(runId); },
    has(runId) { return keys.has(runId); },
    /** URL pathname → absolute real file path inside the registered folder, or null. */
    resolve(pathname) {
      if (typeof pathname !== 'string' || !pathname.startsWith(PREVIEW_PREFIX)) return null;
      const rest = pathname.slice(PREVIEW_PREFIX.length);
      const slash = rest.indexOf('/');
      const key = slash < 0 ? rest : rest.slice(0, slash);
      const root = runs.get(key);
      if (!root) return null;
      let relative;
      try { relative = decodeURIComponent(slash < 0 ? '' : rest.slice(slash + 1)); } catch { return null; }
      if (relative === '') relative = 'index.html';
      if (relative.includes('\0') || relative.includes('\\')) return null;
      const segments = relative.split('/');
      if (segments.some(part => part === '' || part === '..' || part.startsWith('.'))) return null;
      let real;
      try { real = fsImpl.realpathSync(path.join(root, ...segments)); } catch { return null; }
      return isInside(root, real) && real !== root ? real : null;
    },
  };
}
