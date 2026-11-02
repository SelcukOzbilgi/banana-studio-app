# 11 — Üretim çekirdeği, sepet ve onay (Content Factory)

Dal: `efe/cf-core`. Kapsam: ücretli üretim (karakter sayfası, sahne karesi, video klip, ses) için ortak çekirdek, sepet ve onay kuralları, 3. adım Kareler. Video, Ses ve Montaj adımları bu çekirdeği ve sepeti aynen kullanır; yeni sağlayıcı entegrasyonu yazılmadı.

## Para kuralları (sunucuda zorlanır)

1. **Onaysız gönderim yok.** Her ücretli iş bir *deneme*dir (`itemId`, `n`). Deneme yalnız kayıtlı bir onay `(itemId, n)` satırını denemenin tahmini fiyatıyla içeriyorsa ve onayın toplamı satırlarının toplamına eşitse gönderilir (`model.mjs` `authorizeAttempt`). Aksi halde deneme `failed / not_authorized` olur, adaptör hiç çağrılmaz.
2. **Onay, gösterilen sepetin aynısıdır.** İstemci satırları (`itemId`, `n`) ve gösterdiği toplamı yollar; sunucu aynı kalemleri yeniden fiyatlar. Kalem, deneme numarası ya da toplam farklıysa `409 quote_changed` ve güncel sepet döner; hiçbir şey kaydedilmez (`checkApproval`).
3. **Ödeme modu.** `cart` (Sepet, varsayılan): tek onay bütün partiyi kapsar. `stepwise` (Adım adım): her onay tek adımı kapsar (karakterler → kareler → video → ses); iki adımı karıştıran onay `stepwise_one_phase` ile reddedilir.
4. **Bütçe tavanı.** Onayda: harcanan + süren + onaylı bekleyen + bu sepet > tavan ise `402 over_budget`; istemci "Tavanı aşmayı onaylıyorum" kutusuyla `allowOverCap: true` yollarsa onay kaydedilir. Gönderimde: kesinleşen + çalışan + bu deneme > tavan ise (gerçek ücret tahmini aştığında olur) deneme `paused_budget` olur ve gönderilmez; `resume` ek onayıyla devam eder (10 §6 G14).
5. **Çift ücret yok.** Adaptör çağrılmadan önce kalıcı `submitting` işareti yazılır. İşaretli deneme yalnız izlenir (poll), uygulama yeniden başlasa da (`recover` → `unknown`) bir daha gönderilmez. Deneme kimliği (`cf_<sha256>`) deterministiktir; resim kuyruğu işleri bu kimlikle anahtarlar, Seedance rotası görev kaydı olan satırı ikinci kez göndermez. `retry` hiçbir şey göndermez: dışarıdaki işi izler, biten işi bırakır, başarısız iş için tek satırlık sepet döndürür (yeni onay gerekir).
6. **Kullanım kaydı.** Görseller uygulamanın kendi yolundan `usage_logs`'a gerçek Wiro ücretiyle yazılır (`api/openai-image-generate.ts:210`). Klipler bitince aynı tabloya `video_generate` satırı yazılır (`adapters.mjs`).

## Veri modeli

Proje kaydında `production` alanı (`planState`'in yanında; yeni tablo yok):

```
production = { version: 1, revision, items: { [itemId]: Item }, approvals: Approval[], folder: { seriesFolderId, episodeFolderId } }
Item     = { id, kind: character|still|video|audio, ref, locked, selected: n|null, attempts: Attempt[] }
Attempt  = { n, status, approvalId, estimateUsd, verified, basePrompt, planGeneration, generationId,
             submittedAt, finishedAt, actualUsd, charged: true|false|null, asset: { generationId, storagePath, mediaType }, error, waitReason }
Approval = { id, at, mode, phase, lines: [{ itemId, n, estimateUsd }], totalUsd, allowOverCap, capUsd }
```

Durumlar: `queued` → `submitting` → `running` → `done | failed`; `paused_budget` (tavan), `unknown` (gönderildi ama doğrulanamadı; yalnız izlenir), `cancelled`.
Kalem kimlikleri plandan gelir: `char:<id>`, `still:<sahne>`, `video:<sahne>` ve Ses adımının her izi için bir kalem (`av/mix.mjs mixSlots`): `audio:vo-<sahne>` (spiker satırı), `audio:sfx-<sahne>-<n>` (efekt işareti), `audio:music` (müzik yatağı).
Sıra: kare, sahnedeki karakterlerin sayfaları **kilitli** olunca; klip, sahne karesi **onaylı (kilitli)** olunca gönderilir. Eşzamanlılık: görsel 2, video 2 (Wiro video sınırıyla aynı).

## Fiyatlar

| Kalem | Fiyat | Kaynak |
|---|---|---|
| Karakter sayfası, sahne karesi | Kayıtlı Wiro kataloğunda `google/nano-banana-2-1` 1K satırı; yoksa ≈ $0,063 **doğrulanmamış** | `store.mjs` `factoryUnitPrices` → `wiroFixedPrice` |
| Video klip (Seedance 2.5, 720p) | 5 sn ≈ $1,25 **doğrulanmamış**, saniyeyle doğrusal (12 Video) | `model.mjs` `DESIGN_PRICES`, `av/clips.mjs` |
| Ses | Anlatım karakter başına $0,00008 (Eleven v4, doğrulanmış), müzik istek başına $0,04 (Lyria 3), efekt üst sınır $0,06 (Sound Effects v3, ≈ doğrulanmamış). Wiro anahtarı yoksa "girmeyenler" altında `no_wiro` | `generate/store.mjs FACTORY_AUDIO`, `model.mjs audioPrice` |

## Adaptörler → uygulamanın mevcut yolları

| Adaptör | Çağırdığı mevcut yol | Not |
|---|---|---|
| `image` (`adapters.mjs` `createImageAdapter`) | `/api/openai-image-enqueue` işleyicisi (`api/openai-image-enqueue.ts:8`) → `enqueue_image_job` (`desktop/server/store.mjs:151`) → iş döngüsü (`desktop/server/main.mjs:50`) → `runImageJob` (`api/_lib/imageJobRunner.ts`) → Wiro (`api/_lib/wiro.ts` `requestWiroImage`) | Model `gemini-nano-banana-2.1`, sağlayıcı `wiro`, 1K. Referanslar: kilitli sayfalar yerel medya URL'si olarak (`personId`, `personName`); Wiro'ya multipart gider. Sonuç normal galeri satırıdır, bölüm klasöründe. İptal yalnız kuyrukta bekleyen (claim edilmemiş) işte mümkün. |
| `video` (`createVideoAdapter`) | `main.mjs:66` sarmalı (yerel kareyi Wiro'ya yükler) → `api/seedance-video.ts:28/52` → `api/_lib/wiroVideo.ts:123/165` | `image_to_video`, Seedance 2.5, 720p, 9:16, 5 sn, `generateAudio: false`. Önce galeri satırı yazılır; rota satır başına tek Run gönderir. Wiro'ya gitmiş klip iptal edilemez. |
| `audio` (`createAudioAdapter`) | `main.mjs` imzalı Wiro istemcisi (`api/_lib/wiro.ts` yardımcıları) → doğrudan `/Run/<slug>` ve `/Task/Detail` | İş kaydı (`content_factory_audio_jobs`) Run'dan önce yazılır; kaydı olan iş bir daha gönderilmez. 429 → kayıt silinir, aynı deneme bekleyip yeniden gider. Onaylanan metin, efekt süresi ve spiker sesi onayda dondurulur. Sonuç `media/<kullanıcı>/content-factory/audio-generated/` altına kopyalanır, kendi izinde çalar; kütüphaneden seçilen dosya onu geçersiz kılar. Başarılı Run başına bir `usage_logs` satırı (action `generate`). |

Adaptör arayüzü (sahteleri testlerde): `submit(job) → { status: accepted|rejected|deferred|unknown }`, `poll(job) → { status: running|done|failed|missing|unknown, asset?, actualUsd?, charged? }`, `cancel?(job) → { cancelled }`.

Galeri klasörleri: ilk onayda `cf-series-<seriesId>` (seri adı) ve altında `cf-episode-<projectId>` ("#1 · başlık"), galerinin kendi `folders` satır biçimiyle (`store.mjs` `ensureEpisodeFolders`).

## Sunucu API'si

`desktop/server/contentFactory/generate/index.mjs`: `createFactoryProduction({ workspace, enqueue, seedance, wake })` → `{ core, routes }`; `main.mjs:80` bağlar, `core.start()` sunucu açılınca.

`core` (`core.mjs:47`): `view(projectId)`, `quote(projectId, { items?, phases? })`, `approve(projectId, { lines, totalUsd, allowOverCap? })`, `approveOverCap(projectId, { itemIds, totalUsd })`, `cancel(projectId, itemId)`, `retry(projectId, itemId)`, `select(projectId, itemId, n)`, `lock(projectId, itemId, locked)`, `tick()`, `start()`, `stop()`, `recover()`.

HTTP: `GET /api/content-factory-production?projectId=…` (görünüm; `active` iken yokla) ve `POST /api/content-factory-production` `{ action: quote|approve|resume|cancel|retry|select|lock, projectId, … }`. Hatalar `{ error, code, messages: { tr, en }, quote? }`.

## İstemci API'si

`src/services/contentFactoryProductionService.ts`: `getProduction`, `quoteProduction`, `approveProduction`, `resumeOverCap`, `cancelProductionItem`, `retryProductionItem`, `selectProductionVersion`, `lockProductionItem`. Türler ve saf yardımcılar: `src/lib/contentFactory/production.ts` (`ProductionView`, `CartQuote`, `itemState`, `shownAttempt`, `withoutLines`, `approvalRequest`, `railNumbers`, `stillsKey`, `framesBlocker`). React: `src/components/contentFactory/useProduction.ts` (`useProduction`, `useCart`, `retryItem`) ve `CartDialog.tsx`.

Video adımı için örnek: `cart.open({ phases: ['video'] })` (Adım adım) ya da `cart.open({ items: ['video:s05'], phases: [] })` (tek klibi yeniden üret); klibin sonucu `itemById(view, 'video:s05')` → `shownAttempt(...).asset`.

## Önizleme

`previewDraft.mjs` `composePreviewDraft({ …, stills })` sahnenin seçili karesini yer tutucunun yerine kopyalar; `routes.mjs` bunu `selectedStillFiles` ile besler. Panel `stillsKey(view)` değişince animatiği yeniden oluşturur.

## Doğrulanmayanlar

- Gerçek Wiro çağrısı yapılmadı; adaptörler yalnız sahte işleyicilerle ve iş kuyruğunun yerel kaydıyla test edildi.
- Seedance 2.5 720p 5 sn fiyatı ve video adaptörünün bitiş yolu (dosya yolu `…/wiro-video/<task>.mp4`) canlı denenmedi.
- Nano Banana 2.1'in 16:9 karakter sayfası ve 2 referansla kimlik tutarlılığı denenmedi.
