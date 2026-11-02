// Production runners for generatePlan(). Both wrap code that already exists
// in the app instead of adding new clients:
// - Claude: buildClaudeCliArgs + buildClaudeCliInput + runClaudeCli
//   (desktop/server/claudeCli.mjs). The CLI owns the subscription login; the
//   OAuth token never leaves it and the child gets a minimal environment.
// - Gemini: the existing `gemini-generate` route handler (api/gemini-generate.ts),
//   called in-process. GEMINI_API_KEY stays in that handler's process env (set
//   from Keychain by main.mjs); this module never reads or returns it.

import { buildClaudeCliArgs, buildClaudeCliInput, runClaudeCli } from '../../claudeCli.mjs';
import { LOCAL_AUTH } from '../../context.mjs';

export const PLAN_CLAUDE_MODEL = 'anthropic/claude-opus-5.5';
export const PLAN_GEMINI_MODEL = 'gemini-3.8-flash';
/** A full 12-scene plan at high effort can take longer than the CLI's default 240 s. */
export const PLAN_CLAUDE_TIMEOUT_MS = 600_000;

/** Runner failure with both UI languages; the engine picks the run's language for the detail. */
const runnerError = (tr, en, extra = {}) => Object.assign(new Error(tr), { messages: { tr, en }, ...extra });
const abortedError = () => runnerError('İstek iptal edildi.', 'The request was cancelled.', { code: 'aborted' });

/**
 * @param {{ locator: { refresh(): Promise<{ available: boolean, path?: string, error?: string }> }, run?: typeof runClaudeCli, timeoutMs?: number }} options
 */
export function createClaudeRunner({ locator, run = runClaudeCli, timeoutMs = PLAN_CLAUDE_TIMEOUT_MS }) {
  return async function runClaude({ system, user, schema, effort, signal, images = [] }) {
    const cli = await locator.refresh();
    if (!cli.available) throw cli.error ? new Error(cli.error) : runnerError('Claude CLI bulunamadı.', 'Claude CLI was not found.');
    const output = await run({
      cliPath: cli.path,
      args: buildClaudeCliArgs({ model: PLAN_CLAUDE_MODEL, effort, system, schema }),
      // Images (style extraction keyframes) go as inline image blocks on stdin, never as file paths.
      input: buildClaudeCliInput([{ text: user }, ...images.map(image => ({ inlineData: { mimeType: image.mimeType, data: image.data } }))]),
      timeoutMs, signal,
    });
    return { text: output.text, usage: output.usage, durationMs: output.durationMs };
  };
}

const THINKING = { low: 'LOW', medium: 'MEDIUM', high: 'HIGH', xhigh: 'HIGH', max: 'HIGH' };

/** Minimal Vercel-style response that captures the handler's JSON reply. */
function captureResponse() {
  let resolve;
  const done = new Promise(r => { resolve = r; });
  const listeners = new Set();
  const res = {
    statusCode: 200, headersSent: false, writableEnded: false, destroyed: false,
    setHeader() { return res; },
    status(code) { res.statusCode = code; return res; },
    json(body) { res.writableEnded = true; resolve({ status: res.statusCode, body }); return res; },
    write() { return true; },
    end() { res.writableEnded = true; resolve({ status: res.statusCode, body: null }); return res; },
    // The handler aborts its provider call on 'close' (a client disconnect); cancel uses the same path.
    on(event, fn) { if (event === 'close') listeners.add(fn); return res; },
    off(event, fn) { listeners.delete(fn); return res; },
  };
  const close = () => { res.destroyed = true; for (const fn of [...listeners]) fn(); };
  return { res, done, close };
}

/**
 * @param {{ handler: (req: any, res: any) => Promise<unknown>, request: { headers?: Record<string, string> }, model?: string }} options
 *   `handler` is the default export of api/gemini-generate.ts (main.mjs already
 *   imports it); `request` is the incoming Content Factory request.
 *
 * Auth: the desktop bundle (scripts/build-desktop.mjs) replaces
 * api/_lib/auth.ts with desktop/server/auth.mjs, whose requireUser() trusts
 * only the in-process `req[LOCAL_AUTH]` symbol. http.mjs sets it after the
 * bootstrap-cookie check; there is no bearer token in desktop mode. So the
 * synthetic request inherits that symbol from the authenticated incoming
 * request (a symbol cannot be sent over HTTP, so this cannot be forged by the
 * WebView). Authorization is forwarded too, only for the unbundled web path.
 */
export function createGeminiRunner({ handler, request, model = PLAN_GEMINI_MODEL }) {
  if (typeof handler !== 'function') throw new TypeError('createGeminiRunner needs the gemini-generate handler.');
  return async function runGemini({ system, user, schema, effort, signal, images = [], maxOutputTokens }) {
    if (signal?.aborted) throw abortedError();
    const { res, done, close } = captureResponse();
    const headers = { 'content-type': 'application/json' };
    if (request?.headers?.authorization) headers.authorization = request.headers.authorization;
    const req = {
      method: 'POST', headers,
      ...(request?.[LOCAL_AUTH] === true ? { [LOCAL_AUTH]: true } : {}),
      body: {
        model,
        contents: [{ role: 'user', parts: [{ text: user }, ...images.map(image => ({ inlineData: { mimeType: image.mimeType, data: image.data } }))] }],
        config: { systemInstruction: system, responseMimeType: 'application/json', responseJsonSchema: schema, thinkingConfig: { thinkingLevel: THINKING[effort] ?? 'MEDIUM' },
          // A capped call (answer + thinking) keeps the estimate shown before it an upper bound.
          ...(Number.isSafeInteger(maxOutputTokens) && maxOutputTokens > 0 ? { maxOutputTokens } : {}) },
      },
    };
    const started = Date.now();
    // Cancel closes the synthetic response: the handler aborts its in-flight
    // Gemini request, and this runner stops waiting right away.
    let onAbort;
    const aborted = new Promise((_, reject) => { onAbort = () => { close(); reject(abortedError()); }; });
    aborted.catch(() => {});
    signal?.addEventListener('abort', onAbort, { once: true });
    let status, body;
    try {
      ({ status, body } = await Promise.race([Promise.resolve(handler(req, res)).then(() => done), aborted]));
    } finally { signal?.removeEventListener('abort', onAbort); }
    if (signal?.aborted) throw abortedError();
    if (status >= 400 || !body || typeof body.text !== 'string') {
      const detail = typeof body?.error === 'string' ? body.error.slice(0, 240) : `HTTP ${status}`;
      if (status === 401) throw runnerError(`Gemini isteği oturum doğrulamasından geçmedi (yerel Banana Studio oturumu gerekli): ${detail}`, `The Gemini request failed the session check (a local Banana Studio session is required): ${detail}`);
      if (/not configured/i.test(detail)) throw runnerError('Gemini API anahtarı (GEMINI_API_KEY) Keychain\'de yok. AI ayarlarından ekle.', 'The Gemini API key (GEMINI_API_KEY) is not in the Keychain. Add it in AI settings.');
      if (status === 429) throw runnerError(`Gemini kota sınırına ulaşıldı: ${detail}`, `Gemini quota limit reached: ${detail}`);
      throw runnerError(`Gemini isteği başarısız (${status}): ${detail}`, `The Gemini request failed (${status}): ${detail}`);
    }
    return { text: body.text, usage: body.usageMetadata ?? null, durationMs: Date.now() - started };
  };
}
