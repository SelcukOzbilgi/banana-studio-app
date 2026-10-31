# 12 — Video (4. adım) ve Ses (5. adım)

Dal: `efe/cf-av` (üstünde `efe/cf-core`). Üretim çekirdeği, sepet ve onay kuralları 11'deki gibi; burada yeni sağlayıcı entegrasyonu yok.

## Video

- **Yol:** uygulamanın mevcut Seedance rotası (Wiro). `generate/adapters.mjs` `createVideoAdapter` → `main.mjs` sarmalı → `api/seedance-video.ts` → `api/_lib/wiroVideo.ts`. Mod `image_to_video`, Seedance 2.5, 720p, yerel ses kapalı (`generateAudio: false`).
- **İlk kare:** sahnenin onaylı (kilitli) karesi. Klip, kare onaylanana kadar `needs_locked_still` ile bekler; onaysız hiçbir şey gönderilmez.
- **Model sınırları** (`av/clips.mjs`, `seedanceProviders.ts`'ten): Seedance 2.5 4–30 sn, 2.0 4–15 sn, tam saniye; en-boy `16:9 9:16 1:1 4:3 3:4 21:9`. Planın `4:5`'i `3:4` olur, bilinmeyen `9:16`.
- **Süre ve fiyat:** istenen süre = en az 5 sn (formatın `videoClipBillSec`'i), sahneyi kaplayacak kadar, model sınırı içinde. Fiyat 5 sn birim fiyatından saniyeyle doğrusal (≈ $1,25 / 5 sn, doğrulanmamış). Onaylanan saniye denemeye yazılır (`attempt.seconds`); sahne sonradan uzasa da gönderilen klip onaylanan uzunlukta kalır.
- **Karakter tutarlılığı:** `composeClipPrompt` her görünen karakterin kilitli görünüm metnini (`lockedLook`) ve çapalarını prompt'a yazar ("Locked character looks … keep exactly as in the first frame").
- **Görünüm:** `view.clips[sahne]` gönderilecek isteği (prompt, saniye, en-boy, model) ücret ödemeden gösterir; gönderilen tam metin denemenin `fullPrompt`'unda.
- **Ekran** (`VideoStep.tsx`): sahne başına klip denetçisi: oynat, sürümler, hareket prompt'u (plana yazılır), tam metin ve istek gövdesi (salt okunur), kırpma, "Durağana çevir", Sepet'te "Sepete ekle", Adım adım'da tek klibin onayı, iptal, tekrar dene, tavan ek onayı. 0 video sahnesinde adım "atlandı · slayt gösterisi".
- **Kırpma** ücretsiz, `mix.clips[sahne] = { inSec, outSec }`. `[in, out]` sahneyi tam doldurur; uzunluk farkı hızı değiştirir (0,25×–4×). Zaman çizelgesinde `mediaStartSec` ve `playbackRate`.

## Ses

- **Üretim yolu yok.** Uygulamada Wiro TTS, müzik ya da SFX rotası yok (04: Eleven v4, Lyria, Sound Effects v3 bağlı değil). Sepette ses kalemleri "Sepete girmeyenler" altında gerekçesiyle durur; onaylanamaz, para harcanmaz.
- **Kaynak:** kullanıcının dosyası. Kütüphane klasörü `<medya>/<kullanıcı>/content-factory/audio-library/` (panelde mutlak yol ve "Yolu kopyala"); dosya yükleme uygulamanın kendi medya yüklemesiyle bu klasöre yazar, Finder'dan bırakılanlar "yeniden tara" ile görünür. Biçimler mp3, wav, m4a (yerel medya sunucusunun oynattıkları).
- **İzler** (`av/mix.mjs` `mixSlots`): plandaki her spiker satırı `vo-<sahne>` (plan dili, TR/EN), her efekt işareti `sfx-<sahne>-<n>`, bir müzik yatağı `music`.
- **Ayarlar → HyperFrames `audio[]`:** `enabled`, `gain` (0–3,98), `duck` + `duckLevel` (müzik/efekt; anlatım kısılmaz), `offsetSec` (sahne başından; müzikte videonun başından), `durationSec` (anlatımda boşsa sahne sonu), `mediaStartSec`, `fadeInSec`, `fadeOutSec`, `loop` (müzik). Anlatım yoksa ducking düşer.
- **Kayıt:** proje kaydında `mix = { version, revision, clips, tracks }`; değişiklikler tek işlemde, isteğe bağlı `basedOnRevision` ile.

## API

`GET /api/content-factory-mix?projectId` → `{ mix: { tracks, clips, library: { prefix, folder, files }, generation: { available: false, reason } } }`
`POST /api/content-factory-mix { projectId, change, basedOnRevision? }`; `change.op` = `clip | clearClip | track | source | clearSource`. Hatalar `{ error, code, messages: { tr, en } }`.

## Animatik

`previewDraft.mjs` seçili klibi (`av/store.mjs` `selectedClipFiles`) kırpmasıyla video sahnesi yapar, kütüphane dosyalarını izlere koyar (`audioTracks`), dosyası olan efekt işaretini işaret listesinden çıkarır. Dosyalar önizleme klasörüne sabit bağla (yoksa kopya) konur. Panel, kare, klip ya da mix revizyonu değişince yeniden oluşturur.

## Doğrulanmayanlar

- Gerçek Wiro çağrısı yok; Seedance 2.5'in 13 sn, `3:4` gibi değerlerle davranışı ve saniye başı fiyat canlı denenmedi.
- Animatikte video ve sesin `<hyperframes-player>` içinde WKWebView'da çalması denenmedi (testler kompozisyon dosyasını okur).
- Yükleme `supabase.storage.upload` yerel yolundan geçer; uygulama içinde denenmedi.
