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

/**
 * @param {{ locator: { refresh(): Promise<{ available: boolean, path?: string, error?: string }> }, run?: typeof runClaudeCli, timeoutMs?: number }} options
 */
export function createClaudeRunner({ locator, run = runClaudeCli, timeoutMs = PLAN_CLAUDE_TIMEOUT_MS }) {
  return async function runClaude({ system, user, schema, effort, signal }) {
    const cli = await locator.refresh();
    if (!cli.available) throw new Error(cli.error || 'Claude CLI bulunamadı.');
    const output = await run({
      cliPath: cli.path,
      args: buildClaudeCliArgs({ model: PLAN_CLAUDE_MODEL, effort, system, schema }),
      input: buildClaudeCliInput([{ text: user }]),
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
  const res = {
    statusCode: 200, headersSent: false, writableEnded: false, destroyed: false,
    setHeader() { return res; },
    status(code) { res.statusCode = code; return res; },
    json(body) { res.writableEnded = true; resolve({ status: res.statusCode, body }); return res; },
    write() { return true; },
    end() { res.writableEnded = true; resolve({ status: res.statusCode, body: null }); return res; },
    on() { return res; }, off() { return res; },
  };
  return { res, done };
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
  return async function runGemini({ system, user, schema, effort, signal }) {
    if (signal?.aborted) throw Object.assign(new Error('İstek iptal edildi.'), { code: 'aborted' });
    const { res, done } = captureResponse();
    const headers = { 'content-type': 'application/json' };
    if (request?.headers?.authorization) headers.authorization = request.headers.authorization;
    const req = {
      method: 'POST', headers,
      ...(request?.[LOCAL_AUTH] === true ? { [LOCAL_AUTH]: true } : {}),
      body: {
        model,
        contents: [{ role: 'user', parts: [{ text: user }] }],
        config: { systemInstruction: system, responseMimeType: 'application/json', responseJsonSchema: schema, thinkingConfig: { thinkingLevel: THINKING[effort] ?? 'MEDIUM' } },
      },
    };
    const started = Date.now();
    await handler(req, res);
    const { status, body } = await done;
    if (status >= 400 || !body || typeof body.text !== 'string') {
      const detail = typeof body?.error === 'string' ? body.error.slice(0, 240) : `HTTP ${status}`;
      if (status === 401) throw new Error(`Gemini isteği oturum doğrulamasından geçmedi (yerel Banana Studio oturumu gerekli): ${detail}`);
      if (/not configured/i.test(detail)) throw new Error('Gemini API anahtarı (GEMINI_API_KEY) Keychain\'de yok. AI ayarlarından ekle.');
      if (status === 429) throw new Error(`Gemini kota sınırına ulaşıldı: ${detail}`);
      throw new Error(`Gemini isteği başarısız (${status}): ${detail}`);
    }
    return { text: body.text, usage: body.usageMetadata ?? null, durationMs: Date.now() - started };
  };
}
