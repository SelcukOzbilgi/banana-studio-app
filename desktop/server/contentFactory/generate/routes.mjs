// Fork: HTTP surface of the Content Factory generation core.
//   GET  /api/content-factory-production?projectId      production view (items, attempts, budget, default cart); polled
//   POST /api/content-factory-production { action, projectId, … }
//        quote    { request?: { items?: string[], phases?: string[] } }        → { quote }
//        approve  { lines: [{ itemId, n, prompt? }], totalUsd, allowOverCap? } → { approval, production }
//        resume   { itemIds, totalUsd }    extra approval for budget-paused attempts → { approval, production }
//        cancel   { itemId }                                                    → { outcome, production }
//        retry    { itemId }   never sends; returns in_flight | done | needs_approval + quote
//        select   { itemId, n }   choose an alternative                         → { production }
//        lock     { itemId, locked }   lock a sheet / approve a still           → { production }
// Errors: { error, code, messages: { tr, en }, quote? }.
import { requireUser } from '../../auth.mjs';
import { ProductionError, wiroConfigured } from './store.mjs';

const LANGS = new Set(['tr', 'en']);
export const PRODUCTION_MESSAGES = Object.freeze({
  invalid_id: { tr: 'Geçersiz bölüm kimliği.', en: 'Invalid project id.' },
  not_found: { tr: 'Bölüm bulunamadı.', en: 'Episode not found.' },
  no_plan: { tr: 'Önce planı oluştur.', en: 'Create the plan first.' },
  invalid: { tr: 'Geçersiz istek.', en: 'Invalid request.' },
  empty: { tr: 'Sepet boş.', en: 'The cart is empty.' },
  quote_changed: { tr: 'Fiyat ya da kalemler değişti; sepeti yeniden gözden geçir. Hiçbir şey gönderilmedi.', en: 'Prices or items changed; review the cart again. Nothing was sent.' },
  over_budget: { tr: 'Bu onay bütçe tavanını aşıyor. Devam etmek için ek onay gerekli.', en: 'This approval goes over the budget cap. An extra approval is needed to continue.' },
  stepwise_one_phase: { tr: 'Adım adım modunda her onay tek bir adımı kapsar.', en: 'In step-by-step mode each approval covers one step.' },
  unavailable: { tr: 'Bu kalemin üretim yolu uygulamada yok.', en: 'The app has no generation path for this item.' },
  locked: { tr: 'Kilitli; önce kilidi aç.', en: 'Locked; unlock it first.' },
  not_done: { tr: 'Bu sürüm henüz hazır değil.', en: 'This version is not ready yet.' },
  not_lockable: { tr: 'Bu kalem kilitlenemez.', en: 'This item cannot be locked.' },
  unexpected: { tr: 'Üretim durumu okunamadı.', en: 'The production state could not be read.' },
});
const body = (code, lang, extra = {}) => ({ error: (PRODUCTION_MESSAGES[code] ?? PRODUCTION_MESSAGES.unexpected)[lang], code, messages: PRODUCTION_MESSAGES[code] ?? PRODUCTION_MESSAGES.unexpected, ...extra });

/** @param {{ core: ReturnType<import('./core.mjs').createGenerationCore>, workspace: any }} options */
export function createProductionRoutes({ core, workspace }) {
  const language = req => {
    const lang = req.body?.lang ?? req.query?.lang;
    return LANGS.has(lang) ? lang : LANGS.has(workspace.setting('contentFactorySettings')?.language) ? workspace.setting('contentFactorySettings').language : 'tr';
  };
  const viewOf = projectId => ({ ...core.view(projectId), wiroConfigured: wiroConfigured() });

  async function production(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!await requireUser(req, res)) return;
    const lang = language(req);
    try {
      if (req.method === 'GET') return res.status(200).json({ production: viewOf(req.query?.projectId) });
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
      const { action, projectId } = req.body ?? {};
      switch (action) {
        case 'quote': return res.status(200).json({ quote: core.quote(projectId, req.body.request ?? {}) });
        case 'approve': {
          const approval = core.approve(projectId, { lines: req.body.lines, totalUsd: req.body.totalUsd, allowOverCap: req.body.allowOverCap === true });
          return res.status(200).json({ approval, production: viewOf(projectId) });
        }
        case 'resume': {
          const approval = core.approveOverCap(projectId, { itemIds: req.body.itemIds, totalUsd: req.body.totalUsd });
          return res.status(200).json({ approval, production: viewOf(projectId) });
        }
        case 'cancel': return res.status(200).json({ outcome: await core.cancel(projectId, req.body.itemId), production: viewOf(projectId) });
        case 'retry': return res.status(200).json({ retry: core.retry(projectId, req.body.itemId), production: viewOf(projectId) });
        case 'select': core.select(projectId, req.body.itemId, req.body.n); return res.status(200).json({ production: viewOf(projectId) });
        case 'lock': core.lock(projectId, req.body.itemId, req.body.locked); return res.status(200).json({ production: viewOf(projectId) });
        default: return res.status(400).json(body('invalid', lang));
      }
    } catch (error) {
      if (error instanceof ProductionError) return res.status(error.status).json(body(error.code, lang, error.detail ? { quote: error.detail } : {}));
      console.warn(`[content-factory] production request failed: ${error?.message ?? error}`);
      return res.status(500).json(body('unexpected', lang));
    }
  }

  return { routes: { 'content-factory-production': production } };
}
