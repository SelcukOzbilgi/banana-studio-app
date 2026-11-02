// Fork: Content Factory style endpoints (setup step style modes).
//   GET  /api/content-factory-style-status    what the style modes can use: provider, ffmpeg, Apify token
//   POST /api/content-factory-style-suggest   topic → 3 styles ({ topic, lang, projectId?, budgetCapUsd?, quoteOnly?, confirmUsd? })
//   POST /api/content-factory-style-reel      own video file(s) → 1 style ({ mediaUrls, lang, projectId?, budgetCapUsd?, quoteOnly?, confirmUsd? })
//   POST /api/content-factory-style-reel-url  reel link → metadata → 1 style; without `approvedCostUsd`
//                                             it only answers with the quote (nothing is sent to Apify)
// Every AI or Apify call starts from one button press in the panel. Claude
// (subscription CLI) is free. A Gemini call is quoted first (`quoteOnly`: an
// estimate from the prompt size, the frames and the capped output at the model
// price, checked against the episode cap together with what the episode already
// committed) and runs only with `confirmUsd` equal to that estimate. Apify needs
// the approved amount to equal the quote and to fit the episode's budget cap.
// Every paid call is recorded on the episode (generate/sideCosts.mjs).
import fs from 'node:fs';
import { requireUser } from '../../auth.mjs';
import { PlanError } from '../plan/errors.mjs';
import { STYLE_OUTPUT_TOKENS, extractPromptChars, suggestPromptChars, suggestStyles, styleFromEvidence } from './ai.mjs';
import { analyseReels, MAX_FRAMES, MAX_REEL_FILES, ReelError } from './reelFile.mjs';
import { REEL_ACTORS, normalizeReelItem, parseReelUrl, reelQuote, styleFromReelMetadata } from './reelUrl.mjs';
import { listStyles } from './store.mjs';
import { locateTool } from '../hyperframes/tools.mjs';
import { episodeMoney, estimateGeminiUsd, geminiUsageUsd, overCap, recordSideCost } from '../generate/sideCosts.mjs';

/** Gemini estimate of a style suggestion for `topic` (prompt + capped output at the model price). */
export const suggestEstimateUsd = (topic, savedStyles = [], lang = 'tr', now = Date.now()) =>
  estimateGeminiUsd({ promptChars: suggestPromptChars({ topic, lang, savedStyles }), outputTokens: STYLE_OUTPUT_TOKENS }, now);
/** Gemini estimate of a reel-file extraction: the prompt with room for the measurements and the most frames it sends. */
export const reelFileEstimateUsd = (lang = 'tr', now = Date.now()) =>
  estimateGeminiUsd({ promptChars: extractPromptChars({ lang }), images: MAX_FRAMES, outputTokens: STYLE_OUTPUT_TOKENS }, now);
const REEL_UPLOAD_PREFIX = /(^|\/)cf_reel_[A-Za-z0-9_.-]+$/;

const MESSAGES = {
  paid_confirm: { tr: 'Gemini ücretli; önce tahmini maliyeti onayla.', en: 'Gemini is paid; approve the estimated cost first.' },
  bad_media: { tr: 'Video dosyası bulunamadı; yeniden seç.', en: 'The video file was not found; pick it again.' },
  bad_url: { tr: 'Desteklenen bir reel bağlantısı değil (Instagram reel, TikTok video ya da YouTube Shorts).', en: 'Not a supported reel link (Instagram reel, TikTok video or YouTube Shorts).' },
  apify_missing: { tr: 'Apify anahtarı yok. Provider keys\'ten "YouTube · Apify" anahtarını ekle.', en: 'No Apify token. Add "YouTube · Apify" in Provider keys.' },
  approval_mismatch: { tr: 'Onaylanan tutar güncel teklifle aynı değil; teklifi yeniden al.', en: 'The approved amount does not match the current quote; get the quote again.' },
  over_budget: { tr: 'Bu çağrı bölümün bütçe tavanını aşar; tavanı yükselt ya da kaldır.', en: 'This call would exceed the episode budget cap; raise or remove the cap.' },
  project_missing: { tr: 'Bölüm bulunamadı; bütçe tavanı okunamadı.', en: 'Episode not found; its budget cap could not be read.' },
  not_found: { tr: 'Reel bilgisi alınamadı (gizli, silinmiş ya da desteklenmeyen gönderi).', en: 'No reel metadata came back (private, deleted or unsupported post).' },
  apify_failed: { tr: 'Apify isteği başarısız oldu.', en: 'The Apify request failed.' },
  invalid_id: { tr: 'Geçersiz bölüm kimliği.', en: 'Invalid project id.' },
};
const body = (code, lang, extra = {}) => ({ error: MESSAGES[code][lang], code, messages: MESSAGES[code], ...extra });

/**
 * @param {{
 *   workspace: any, buildRunners: (req: any) => object, provider: (workspace: any) => 'claude'|'gemini',
 *   language: (workspace: any, requested: unknown) => 'tr'|'en', logUsage: (user: any, provider: string, prompt: string) => Promise<void>,
 *   log?: (line: string) => void,
 *   reel?: { analyse?: typeof analyseReels, locate?: typeof locateTool },
 *   apify?: { token?: () => string|undefined, run?: (options: object) => Promise<object[]> },
 * }} options
 */
export function createStyleRoutes({ workspace, buildRunners, provider: factoryProvider, language, logUsage, log = () => {}, reel = {}, apify = {} }) {
  const analyse = reel.analyse ?? analyseReels;
  const locate = reel.locate ?? locateTool;
  const apifyToken = apify.token ?? (() => process.env.APIFY_TOKEN?.trim() || undefined);
  // Loaded on first use: the shared client lives in api/_lib (bundled into the desktop server).
  const runApify = apify.run ?? (async options => (await import('../../../../api/_lib/apifyYouTube.ts')).runApifyActor(options));

  /** Aborts the AI call when the panel closes the request. */
  const closable = res => {
    const abort = new AbortController();
    const close = () => { if (!res.writableEnded) abort.abort(); };
    res.on?.('close', close);
    return { signal: abort.signal, done: () => res.off?.('close', close) };
  };
  const failAi = (res, error, lang, what) => {
    if (res.writableEnded || res.destroyed) return;
    if (error instanceof ReelError) return res.status(error.code === 'ffmpeg_missing' ? 503 : error.code === 'aborted' ? 499 : 400).json({ error: error.messages[lang], code: error.code, messages: error.messages });
    const messages = error instanceof PlanError ? error.messages : { tr: 'Stil oluşturulamadı.', en: 'The style could not be created.' };
    const status = error?.code === 'aborted' ? 499 : ['empty_topic', 'topic_too_long'].includes(error?.code) ? 400 : error?.code === 'provider_unavailable' ? 503 : 502;
    if (!(error instanceof PlanError)) console.warn(`[content-factory] ${what} failed: ${error?.message ?? error}`);
    log(`[content-factory] ${what} status=${status}`);
    return res.status(status).json({ error: messages[lang], code: error?.code ?? 'unexpected', messages });
  };
  /** The episode's cap and committed money for a side call; null after answering an error. */
  const moneyOf = (req, res, lang) => {
    let money;
    try { money = episodeMoney(workspace, { projectId: req.body?.projectId ?? null, draftCapUsd: req.body?.budgetCapUsd }); }
    catch { res.status(400).json(body('invalid_id', lang)); return null; }
    // A named episode that does not exist has no cap to check against: refuse instead of running uncapped.
    if (!money.found) { res.status(404).json(body('project_missing', lang)); return null; }
    return money;
  };
  /**
   * Gemini is billed per token. `quoteOnly` answers the estimate and the cap check;
   * the call itself needs `confirmUsd` equal to that estimate and must fit the cap
   * (committed episode money + this estimate). Returns { estimateUsd, money } to go on, or null after answering.
   */
  const paidGate = (req, res, provider, lang, estimateUsd) => {
    if (provider !== 'gemini') {
      if (req.body?.quoteOnly === true) { res.status(200).json({ quote: { provider, estimateUsd: 0, paid: false, overBudget: false } }); return null; }
      return { estimateUsd: 0, money: null };
    }
    const money = moneyOf(req, res, lang);
    if (!money) return null;
    const quote = { provider, paid: true, estimateUsd, budgetCapUsd: money.capUsd, committedUsd: money.committedUsd, overBudget: overCap(money, estimateUsd) };
    if (req.body?.quoteOnly === true) { res.status(200).json({ quote }); return null; }
    if (!Number.isFinite(req.body?.confirmUsd) || Math.abs(req.body.confirmUsd - estimateUsd) > 1e-9) { res.status(402).json(body('paid_confirm', lang, { estimateUsd, quote })); return null; }
    if (quote.overBudget) { res.status(402).json(body('over_budget', lang, { quote })); return null; }
    return { estimateUsd, money };
  };
  /** A paid Gemini style call that ran (or may have): usage row at its token price, and the episode's spend. */
  const chargeGemini = async (req, user, gate, usage, prompt) => {
    const usd = geminiUsageUsd(usage);
    await logUsage(user, 'gemini', prompt, usd ?? gate.estimateUsd);
    if (gate.money?.project) recordSideCost(workspace, gate.money.project.id, { kind: 'gemini_style', usd, estimateUsd: gate.estimateUsd, label: prompt });
  };

  async function status(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    if (!await requireUser(req, res)) return;
    const provider = factoryProvider(workspace);
    const ffmpeg = locate('ffmpeg'), ffprobe = locate('ffprobe');
    return res.status(200).json({
      // The badge's "≈" amount: a suggestion for a short topic (each call is quoted exactly before it runs).
      provider, providerPaid: provider === 'gemini', geminiEstimateUsd: suggestEstimateUsd('', listStyles(workspace)),
      ffmpeg: { present: !!(ffmpeg.present && ffprobe.present) },
      apify: { configured: !!apifyToken() }, maxReelFiles: MAX_REEL_FILES,
    });
  }

  async function suggest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const user = await requireUser(req, res);
    if (!user) return;
    const lang = language(workspace, req.body?.lang);
    const provider = factoryProvider(workspace);
    const savedStyles = listStyles(workspace);
    const gate = paidGate(req, res, provider, lang, suggestEstimateUsd(typeof req.body?.topic === 'string' ? req.body.topic : '', savedStyles, lang));
    if (!gate) return;
    const call = closable(res);
    const label = `Content Factory · style suggest: ${String(req.body?.topic ?? '').slice(0, 200)}`;
    try {
      const result = await suggestStyles({ topic: req.body?.topic, provider, lang, savedStyles, signal: call.signal }, buildRunners(req));
      if (provider === 'gemini') await chargeGemini(req, user, gate, result.usage, label);
      else await logUsage(user, provider, label);
      log(`[content-factory] style-suggest status=done provider=${provider} count=${result.styles.length}`);
      return res.status(200).json({ result });
    } catch (error) {
      // Sent and then stopped or failed after the answer: Gemini still bills what it processed (counted at the estimate).
      if (provider === 'gemini' && (call.signal.aborted || error?.code === 'bad_style')) await chargeGemini(req, user, gate, null, `${label} (${call.signal.aborted ? 'stopped' : 'unusable answer'})`).catch(() => undefined);
      return failAi(res, error, lang, 'style-suggest');
    }
    finally { call.done(); }
  }

  /** WebView media URLs of the reel uploads → absolute paths (only our own `cf_reel_` uploads). */
  const reelFiles = urls => {
    if (!Array.isArray(urls) || !urls.length || urls.length > MAX_REEL_FILES) return null;
    const files = [];
    for (const url of urls) {
      const key = typeof url === 'string' ? workspace.mediaKey(url) : null;
      if (!key || !REEL_UPLOAD_PREFIX.test(key)) return null;
      let file;
      try { file = workspace.mediaPath(key); } catch { return null; }
      if (!fs.existsSync(file)) return null;
      files.push({ key, file });
    }
    return files;
  };
  const dropUploads = files => { for (const { file } of files ?? []) { try { fs.rmSync(file, { force: true }); } catch { /* best effort */ } } };

  async function reelFile(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const user = await requireUser(req, res);
    if (!user) return;
    const lang = language(workspace, req.body?.lang);
    const provider = factoryProvider(workspace);
    // The quote needs no files: the estimate covers the most frames a call sends.
    if (req.body?.quoteOnly === true) { paidGate(req, res, provider, lang, reelFileEstimateUsd(lang)); return; }
    const files = reelFiles(req.body?.mediaUrls);
    if (!files) return res.status(400).json(body('bad_media', lang));
    // The uploads are only inputs: they are removed whatever happens, so no reel media stays on disk.
    const gate = paidGate(req, res, provider, lang, reelFileEstimateUsd(lang));
    if (!gate) { dropUploads(files); return; }
    const call = closable(res);
    let sent = false;
    const label = `Content Factory · style from reel file (${files.length} file${files.length > 1 ? 's' : ''})`;
    try {
      const measured = await analyse({ files: files.map(entry => entry.file), signal: call.signal });
      sent = true;
      const result = await styleFromEvidence({ ...measured, provider, lang, signal: call.signal }, buildRunners(req));
      if (provider === 'gemini') await chargeGemini(req, user, gate, result.usage, `${label}, ${measured.images.length} frames`);
      else await logUsage(user, provider, `${label}, ${measured.images.length} frames`);
      log(`[content-factory] style-reel status=done provider=${provider} frames=${measured.images.length} scenes=${measured.evidence.sceneCount}`);
      return res.status(200).json({ result: { ...result, evidence: measured.evidence } });
    } catch (error) {
      if (provider === 'gemini' && sent && (call.signal.aborted || error?.code === 'bad_style')) await chargeGemini(req, user, gate, null, `${label} (${call.signal.aborted ? 'stopped' : 'unusable answer'})`).catch(() => undefined);
      return failAi(res, error, lang, 'style-reel');
    }
    finally { call.done(); dropUploads(files); }
  }

  async function reelUrl(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const user = await requireUser(req, res);
    if (!user) return;
    const lang = language(workspace, req.body?.lang);
    const parsed = parseReelUrl(req.body?.url);
    if (!parsed) return res.status(400).json(body('bad_url', lang));
    const quote = reelQuote(parsed);
    const token = apifyToken();
    if (!token) return res.status(409).json(body('apify_missing', lang, { quote }));
    // The cap counts what the episode already spent or approved (production core), not this call alone.
    // An unsaved draft has no record yet: its cap comes from the setup fields the panel shows.
    // Earlier lookups, Gemini calls and production are all in the episode's committed money.
    const money = moneyOf(req, res, lang);
    if (!money) return;
    const cap = money.capUsd, committedUsd = money.committedUsd;
    const overBudget = overCap(money, quote.maxCostUsd);
    // Step 1: the quote only. Nothing is sent to Apify until the user approves this amount.
    if (req.body?.approvedCostUsd === undefined) return res.status(200).json({ quote: { ...quote, budgetCapUsd: cap, committedUsd: Math.round(committedUsd * 10000) / 10000, overBudget } });
    if (overBudget) return res.status(402).json(body('over_budget', lang, { quote }));
    if (req.body.approvedCostUsd !== quote.maxCostUsd) return res.status(409).json(body('approval_mismatch', lang, { quote }));
    const actor = REEL_ACTORS[parsed.platform];
    const call = closable(res);
    // Logged (and counted on the episode) at the approved cap whenever the run may have started (Apify keeps running and bills after an abort).
    const logRun = async () => {
      if (money.project) recordSideCost(workspace, money.project.id, { kind: 'apify_reel', usd: actor.maxChargeUsd, label: `reel metadata: ${parsed.url}` });
      try {
        await workspace.client(true).from('usage_logs').insert({ user_id: user.id, action: 'enhance', model: `apify/${actor.actor.replace('~', '/')}`, prompt: `Content Factory · reel metadata: ${parsed.url}`.slice(0, 500), image_count: 0, estimated_cost: actor.maxChargeUsd });
      } catch { /* usage logging never fails a finished call */ }
    };
    let items;
    try {
      items = await runApify({ actor: actor.actor, token, input: actor.input(parsed.url), maxItems: 1, maxChargeUsd: actor.maxChargeUsd, subject: 'reel metadata', signal: call.signal });
    } catch (error) {
      call.done();
      // A 4xx from Apify is a refusal before the run (bad token, bad input): nothing billed.
      const refused = Number.isInteger(error?.status) && error.status >= 400 && error.status < 500;
      if (!refused) await logRun();
      if (res.writableEnded || res.destroyed) return;
      // ApifyError messages never contain the token (it is only in a header).
      const detail = typeof error?.message === 'string' ? error.message.slice(0, 200) : '';
      log(`[content-factory] style-reel-url status=failed platform=${parsed.platform}`);
      return res.status(Number.isInteger(error?.status) && error.status >= 400 ? error.status : 502).json({ ...body('apify_failed', lang), error: `${MESSAGES.apify_failed[lang]} ${detail}`.trim(), detail });
    }
    call.done();
    // The run was sent: log it at the approved cap whatever came back.
    await logRun();
    const meta = normalizeReelItem(parsed.platform, Array.isArray(items) ? items[0] : null);
    if (!meta) return res.status(404).json(body('not_found', lang));
    const style = styleFromReelMetadata(meta, { url: parsed.url, lang });
    if (!style) return res.status(404).json(body('not_found', lang));
    log(`[content-factory] style-reel-url status=done platform=${parsed.platform}`);
    return res.status(200).json({ result: { style, metadata: meta, quote } });
  }

  return {
    'content-factory-style-status': status,
    'content-factory-style-suggest': suggest,
    'content-factory-style-reel': reelFile,
    'content-factory-style-reel-url': reelUrl,
  };
}
