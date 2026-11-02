// Fork: HTTP surface of the Content Factory sound step and clip trims. Free:
// nothing here calls a provider or spends money (generated sounds are paid
// items of the generation core, generate/; this view only shows them).
//   GET  /api/content-factory-mix?projectId     tracks (with settings and files), clip trims, the library
//   POST /api/content-factory-mix { projectId, change, basedOnRevision? }  one change (av/mix.mjs applyMixChange) → { mix }
// Library files are uploaded with the app's own media upload into the library
// folder (prefix in the view), or dropped into that folder in Finder.
// Errors: { error, code, messages: { tr, en } }.
import { requireUser } from '../../auth.mjs';
import { readFactoryProject, wiroConfigured } from '../generate/store.mjs';
import { DEFAULT_VOICE, TTS_VOICES } from './audio.mjs';
import { MixError, mixSlots, normalizeMix, trackSettings } from './mix.mjs';
import { generatedAudio, isLibraryFile, libraryFolder, libraryPrefix, listLibrary, mutateMix } from './store.mjs';

const LANGS = new Set(['tr', 'en']);
export const MIX_MESSAGES = Object.freeze({
  invalid_id: { tr: 'Geçersiz bölüm kimliği.', en: 'Invalid project id.' },
  not_found: { tr: 'Bölüm bulunamadı.', en: 'Episode not found.' },
  no_plan: { tr: 'Önce planı oluştur.', en: 'Create the plan first.' },
  invalid: { tr: 'Geçersiz istek.', en: 'Invalid request.' },
  invalid_setting: { tr: 'Ayar aralık dışında.', en: 'The setting is out of range.' },
  invalid_trim: { tr: 'Kırpma aralığı geçersiz: çıkış, girişten sonra olmalı.', en: 'Invalid trim: the out point must come after the in point.' },
  invalid_voice: { tr: 'Bu ses (spiker) listede yok.', en: 'This voice is not in the list.' },
  invalid_source: { tr: 'Dosya kütüphanede yok ya da desteklenen bir ses dosyası değil (mp3, wav, m4a).', en: 'The file is not in the library or is not a supported audio file (mp3, wav, m4a).' },
  unknown_track: { tr: 'Bu ses izi planda yok.', en: 'This track is not in the plan.' },
  not_video_scene: { tr: 'Bu sahne video sahnesi değil.', en: 'This scene is not a video scene.' },
  conflict: { tr: 'Ses ayarları başka yerde değişti; yeniden yüklendi.', en: 'The sound settings changed elsewhere; reloaded.' },
  unexpected: { tr: 'Ses ayarları okunamadı.', en: 'The sound settings could not be read.' },
});
/** How sound is made: generated on Wiro (TTS, music, SFX; paid, through the cart) when the keys exist, or the user's own files (free). */
export const AUDIO_GENERATION = Object.freeze({
  ready: Object.freeze({
    tr: 'Anlatım (Eleven v4), müzik (Lyria 3) ve efektler (Sound Effects v3) Wiro\'da üretilir; her iz sepetten onayla başlar. Kendi dosyanı yüklemek ya da kütüphaneden seçmek ücretsiz ve her zaman çalışır.',
    en: 'Narration (Eleven v4), music (Lyria 3) and sound effects (Sound Effects v3) are generated on Wiro; each track starts only after cart approval. Uploading your own file or picking one from the library is free and always works.',
  }),
  noWiro: Object.freeze({
    tr: 'Ses üretimi için Wiro anahtarını ekle (Sağlayıcı anahtarları). Kendi dosyanı yükle ya da kütüphaneden seç; ücretsiz.',
    en: 'Add your Wiro key (Provider keys) to generate sound. Upload your own file or pick one from the library; free.',
  }),
});
export const audioGeneration = () => (wiroConfigured() ? { available: true, reason: AUDIO_GENERATION.ready } : { available: false, code: 'no_wiro', reason: AUDIO_GENERATION.noWiro });
const body = (code, lang) => ({ error: (MIX_MESSAGES[code] ?? MIX_MESSAGES.unexpected)[lang], code, messages: MIX_MESSAGES[code] ?? MIX_MESSAGES.unexpected });

/** The mix as the panel needs it. */
export function mixView(workspace, project) {
  const plan = project.planState?.plan;
  const mix = normalizeMix(project.mix);
  const url = key => { try { return workspace.mediaUrl(key); } catch { return null; } };
  const made = generatedAudio(workspace, project);
  const tracks = mixSlots(plan).map(slot => {
    const settings = trackSettings(slot, mix.tracks[slot.id]);
    const source = settings.source ? { ...settings.source, url: url(settings.source.storagePath), missing: !isLibraryFile(workspace, settings.source.storagePath) } : null;
    // The selected generated sound; it plays whenever no library file is picked.
    const generated = made[slot.id] ? { ...made[slot.id], url: url(made[slot.id].storagePath) } : null;
    return { ...slot, settings: { ...settings, source }, generated, itemId: `audio:${slot.id}` };
  });
  return {
    projectId: project.id, revision: mix.revision, language: plan?.language === 'en' ? 'en' : 'tr', tracks, clips: mix.clips,
    library: { prefix: libraryPrefix(workspace), folder: libraryFolder(workspace), files: listLibrary(workspace) },
    voice: mix.voice ?? DEFAULT_VOICE, voices: TTS_VOICES,
    generation: audioGeneration(),
  };
}

/** @param {{ workspace: any, onChange?: (projectId: string) => void }} options */
export function createMixRoutes({ workspace, onChange = () => {} }) {
  const language = req => {
    const lang = req.body?.lang ?? req.query?.lang;
    return LANGS.has(lang) ? lang : LANGS.has(workspace.setting('contentFactorySettings')?.language) ? workspace.setting('contentFactorySettings').language : 'tr';
  };
  const projectOf = id => {
    let project;
    try { project = readFactoryProject(workspace, id); } catch { throw new MixError('invalid_id', 400); }
    if (!project) throw new MixError('not_found', 404);
    if (!project.planState?.plan) throw new MixError('no_plan', 409);
    return project;
  };

  async function mix(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!await requireUser(req, res)) return;
    const lang = language(req);
    try {
      if (req.method === 'GET') return res.status(200).json({ mix: mixView(workspace, projectOf(req.query?.projectId)) });
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
      const { projectId, change, basedOnRevision } = req.body ?? {};
      projectOf(projectId);
      mutateMix(workspace, projectId, { ...(change ?? {}), ...(Number.isSafeInteger(basedOnRevision) ? { basedOnRevision } : {}) });
      onChange(projectId);
      return res.status(200).json({ mix: mixView(workspace, projectOf(projectId)) });
    } catch (error) {
      if (error instanceof MixError) return res.status(error.status).json(body(error.code, lang));
      console.warn(`[content-factory] mix request failed: ${error?.message ?? error}`);
      return res.status(500).json(body('unexpected', lang));
    }
  }

  return { routes: { 'content-factory-mix': mix } };
}
