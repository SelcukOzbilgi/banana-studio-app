/** Fork: Content Factory sound and clip trims (/api/content-factory-mix). Free:
 * nothing here calls a provider. Library uploads use the app's own media
 * upload (local workspace storage) into the library folder the server names. */
import { FactoryRequestError } from './contentFactoryPlanService';
import { supabase } from './authService';
import type { FactoryLanguage } from '../lib/contentFactory/formats';
import { LIBRARY_MAX_BYTES, libraryFileName, type MixChange, type MixView } from '../lib/contentFactory/mix';

const PATH = '/api/content-factory-mix';

async function send<T>(init: { method: 'GET' | 'POST'; query?: string; body?: Record<string, unknown>; signal?: AbortSignal }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(init.query ? `${PATH}?${init.query}` : PATH, {
      method: init.method, cache: 'no-store', credentials: 'same-origin', signal: init.signal,
      headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new FactoryRequestError(0, 'network', 'The local server did not answer.', { tr: 'Yerel sunucu yanıt vermedi.', en: 'The local server did not answer.' });
  }
  let data: any = null;
  try { data = await response.json(); } catch { /* handled below */ }
  if (!response.ok) throw new FactoryRequestError(response.status, String(data?.code ?? response.status), String(data?.error ?? `HTTP ${response.status}`), data?.messages && typeof data.messages.tr === 'string' ? data.messages : null);
  return data as T;
}

export const getMix = (projectId: string, signal?: AbortSignal) =>
  send<{ mix: MixView }>({ method: 'GET', query: `projectId=${encodeURIComponent(projectId)}`, signal }).then(data => data.mix);

/** One change (trim, track settings, a library file for a track); the server validates it. */
export const changeMix = (projectId: string, change: MixChange, lang?: FactoryLanguage) =>
  send<{ mix: MixView }>({ method: 'POST', body: { projectId, change, lang } }).then(data => data.mix);

/** Copies a file the user chose into the audio library. Returns its storage path. */
export async function uploadToLibrary(prefix: string, file: File): Promise<string> {
  const name = libraryFileName(file.name, Date.now());
  if (!name) throw new FactoryRequestError(400, 'invalid_source', 'Unsupported audio file.', { tr: 'Desteklenmeyen ses dosyası (mp3, wav, m4a, aac, ogg, flac).', en: 'Unsupported audio file (mp3, wav, m4a, aac, ogg, flac).' });
  if (!file.size || file.size > LIBRARY_MAX_BYTES) throw new FactoryRequestError(413, 'too_large', 'The file is empty or larger than 200 MB.', { tr: 'Dosya boş ya da 200 MB\'tan büyük.', en: 'The file is empty or larger than 200 MB.' });
  const storagePath = `${prefix}${name}`;
  const { error } = await supabase.storage.from('media').upload(storagePath, file, { contentType: file.type || 'application/octet-stream', upsert: false });
  if (error) throw new FactoryRequestError(500, 'upload_failed', error.message, { tr: 'Dosya kütüphaneye kopyalanamadı.', en: 'The file could not be copied into the library.' });
  return storagePath;
}
