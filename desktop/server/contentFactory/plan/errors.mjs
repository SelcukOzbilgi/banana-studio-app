// User-facing plan engine errors in Turkish and English. `message` follows
// the run's language; both texts stay available for the UI.

const MESSAGES = {
  unknown_format: { tr: p => `Bilinmeyen format: "${p.format}".`, en: p => `Unknown format: "${p.format}".` },
  empty_topic: { tr: () => 'Konu boş olamaz. Bölümün neyi anlatacağını bir iki cümleyle yaz.', en: () => 'Topic must not be empty. Describe the episode in a sentence or two.' },
  topic_too_long: { tr: p => `Konu çok uzun (${p.length} karakter). En fazla ${p.max} karakter yaz.`, en: p => `Topic is too long (${p.length} chars). Keep it under ${p.max}.` },
  unknown_language: { tr: p => `Desteklenmeyen dil: "${p.lang}". "tr" ya da "en" seç.`, en: p => `Unsupported language: "${p.lang}". Choose "tr" or "en".` },
  unknown_provider: { tr: p => `Bilinmeyen sağlayıcı: "${p.provider}". "claude" ya da "gemini" seç.`, en: p => `Unknown provider: "${p.provider}". Choose "claude" or "gemini".` },
  provider_unavailable: { tr: p => `${p.label} bağlantısı hazır değil; bu adım çalıştırılamadı.`, en: p => `${p.label} is not connected; this step could not run.` },
  provider_failed: { tr: p => `${p.label}, ${p.stepTr} adımında hata verdi: ${p.detailTr ?? p.detail}`, en: p => `${p.label} failed during ${p.stepEn}: ${p.detailEn ?? p.detail}` },
  bad_json: { tr: p => `${p.label} ${p.stepTr} adımında geçerli JSON döndürmedi; onarım denemesi de başarısız oldu. Yeniden dene.`, en: p => `${p.label} did not return valid JSON during ${p.stepEn}, and the repair attempt failed. Try again.` },
  invalid_plan: { tr: p => `Plan doğrulamadan geçmiyor (${p.count} hata); eleştiriden önce düzeltilmeli.`, en: p => `The plan fails validation (${p.count} errors); fix it before the critique.` },
  bad_critique: { tr: p => `${p.label} eleştiriyi beklenen biçimde döndürmedi. Yeniden dene.`, en: p => `${p.label} did not return the critique in the expected format. Try again.` },
  empty_instruction: { tr: () => 'Ne değişsin? Planı düzeltmek için bir not yaz.', en: () => 'What should change? Write a note to revise the plan.' },
  instruction_too_long: { tr: p => `Not çok uzun (${p.length} karakter). En fazla ${p.max} karakter yaz.`, en: p => `The note is too long (${p.length} chars). Keep it under ${p.max}.` },
  revise_invalid: { tr: p => `Düzeltilmiş plan doğrulamadan geçmedi (${p.count} hata); önceki plan korundu. Notu değiştirip yeniden dene.`, en: p => `The revised plan failed validation (${p.count} errors); the previous plan was kept. Reword the note and try again.` },
  aborted: { tr: () => 'Plan üretimi iptal edildi.', en: () => 'Plan generation was cancelled.' },
  bad_refine: { tr: () => 'Tekrar enhance isteği geçersiz: önceki öneri ve not metin olmalı.', en: () => 'Invalid enhance-again request: the previous suggestion and the note must be text.' },
  bad_enhance: { tr: p => `${p.label} konu önerisini beklenen biçimde döndürmedi. Yeniden dene.`, en: p => `${p.label} did not return the topic suggestion in the expected format. Try again.` },
  bad_style: { tr: p => `${p.label} ${p.stepTr} adımında stil kartını beklenen biçimde döndürmedi. Yeniden dene.`, en: p => `${p.label} did not return the style card in the expected format during ${p.stepEn}. Try again.` },
};

export const STEP_LABELS = {
  plan: { tr: 'plan', en: 'planning' },
  repair: { tr: 'onarım', en: 'repair' },
  critic: { tr: 'eleştiri', en: 'critique' },
  revise: { tr: 'düzeltme', en: 'revision' },
  enhance: { tr: 'konu iyileştirme', en: 'topic enhance' },
  suggest: { tr: 'stil önerisi', en: 'style suggestion' },
  extract: { tr: 'reel\'den stil çıkarma', en: 'style extraction' },
};

export const PROVIDER_LABELS = { claude: 'Claude (abonelik)', gemini: 'Gemini 3.8 Flash' };

export class PlanError extends Error {
  constructor(code, params = {}, { lang = 'tr', cause, details } = {}) {
    const entry = MESSAGES[code] ?? { tr: () => code, en: () => code };
    const messages = { tr: entry.tr(params), en: entry.en(params) };
    super(messages[lang] ?? messages.tr, cause ? { cause } : undefined);
    this.name = 'PlanError';
    this.code = code;
    this.messages = messages;
    if (details !== undefined) this.details = details;
  }
}

export const stepParams = (step, provider) => ({ label: PROVIDER_LABELS[provider] ?? provider, stepTr: STEP_LABELS[step]?.tr ?? step, stepEn: STEP_LABELS[step]?.en ?? step });
