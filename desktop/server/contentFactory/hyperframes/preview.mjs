// Preview registry for composed HyperFrames projects.
//
// http.mjs serves /content-factory/preview/<runId>/<file> only for run ids
// registered here by the server. A request can never name a folder: the run
// id maps to a composed project directory chosen server-side, and every file
// is resolved with realpath and must stay inside that directory (no "..", no
// dotfiles, no empty segments, no symlink escapes).

import fs from 'node:fs';
import path from 'node:path';
import { isInside } from './compose.mjs';

export const PREVIEW_PREFIX = '/content-factory/preview/';
const RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * @param {{ fs?: typeof fs, maxRuns?: number }} [options]
 * maxRuns: oldest registrations are dropped beyond this count.
 */
export function createPreviewRegistry({ fs: fsImpl = fs, maxRuns = 32 } = {}) {
  const runs = new Map();
  return {
    /** Register a composed project folder; returns its preview URL path (index.html). */
    register(runId, projectDir) {
      if (typeof runId !== 'string' || !RUN_ID.test(runId)) throw new Error('Invalid preview run id.');
      if (typeof projectDir !== 'string' || !path.isAbsolute(projectDir) || projectDir.includes('\0')) throw new Error('The preview folder must be an absolute path.');
      const real = fsImpl.realpathSync(projectDir);
      if (!fsImpl.statSync(real).isDirectory()) throw new Error('The preview folder is not a directory.');
      runs.delete(runId); runs.set(runId, real);
      while (runs.size > maxRuns) runs.delete(runs.keys().next().value);
      return `${PREVIEW_PREFIX}${runId}/index.html`;
    },
    unregister(runId) { return runs.delete(runId); },
    has(runId) { return runs.has(runId); },
    /** URL pathname → absolute real file path inside the registered folder, or null. */
    resolve(pathname) {
      if (typeof pathname !== 'string' || !pathname.startsWith(PREVIEW_PREFIX)) return null;
      const rest = pathname.slice(PREVIEW_PREFIX.length);
      const slash = rest.indexOf('/');
      const runId = slash < 0 ? rest : rest.slice(0, slash);
      const root = runs.get(runId);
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
