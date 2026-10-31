# Higgsfield "Content Factory": REA ile web istemcisi analizi

Tarih: 2026-10-30. Kaynak: yalnız herkese açık, oturumsuz sayfa ve onun yüklediği JS/CSS paketleri. Giriş yapılmadı, token kullanılmadı, üretim ya da ücretli işlem tetiklenmedi. Kod kopyalanmadı; aşağıdaki yapılar özet, alan adları kısa tanımlayıcılardır.

## 1. Neler incelendi

| Adım | Araç | Sonuç |
| --- | --- | --- |
| Yerel headless Chrome (127.0.0.1:9333, geçici profil) | `list_browser_targets` | `https://higgsfield.ai/content-factory` hedefi bulundu |
| Paket analizi (higgsfield.ai + assets.higgsfield.ai) | `analyze_web_bundle` | 197 betik ayrıştırıldı, ayrıştırma hatası 0; 1260 chunk kenarı; rota/uç nokta adayları |
| Pasif sayfa yakalama, betik kaynakları ve erişilebilirlik metniyle | `inspect_web_page` → `export_evidence_bundle` → `export_web_scripts` | 198 dosya yerelde (`/tmp/hf-rea/`, repoya girmedi) |
| Tek sayfa yüklemesinin ağ olayları | `capture_browser_scenario` (launch, headless) | Yükleme sırasında yapılan istekler (gövdesiz) |

**REA dışı:** (a) uygun URL'yi bulmak için `curl` ile 4 aday yol denendi; (b) sayfa HTML'i bir kez indirildi (SSR ile gömülü stil listesini okumak için); (c) sayfanın kendi yüklediği herkese açık `l10n.higgsfield.ai/.../en.*.json` dosyasından UI metin kimlikleri çözüldü. Toplamda yaklaşık 8 sayfa ya da dosya yüklemesi yapıldı.

**Sınırlar:** Giriş gerektiren akış hiç çalıştırılmadı. Bu yüzden POST gövdeleri ve yanıtlar gerçek trafikte gözlenmedi; şekiller istemcideki zod şemalarından ve payload kurucularından okundu. Sunucu tarafındaki boru hattı (planlama, sahne üretimi, hangi model) istemcide görünmüyor.

## 2. Ürün kimliği ve rotalar (kanıtlı)

- Dahili ürün adı **"What If"**. Menü öğesi `What If` → `/content-factory`. Eski `/_private/what-if` rotası `/content-factory`'e yönlendiriyor. Analytics ürün anahtarı `content_factory`.
- Job-set tipi ve model kimliği: **`what_if_v1`** (`WHAT_IF` enum'u; video model listesinde de geçiyor). Çıktı türü `video`.
- İlgili rotalar: `/content-factory?preset=<slug>` ("bu stili yeniden üret" bağlantısı), `/what-if/shared/$code` (paylaşım sayfası).
- Uygulama TanStack Router + Vite (Next.js izleri de var), kimlik doğrulama Clerk. API ağ geçidi `fnf-api-gw.higgsfield.ai/fnf`, CMS `.../fnf-cms-api`.

## 3. Akış (UI adımları)

Sayfadaki erişilebilirlik metni ve l10n çözümlemesine göre (kanıtlı):

1. **Explore** sekmesi: "Generate viral short videos" ve "Pick a trending style to start from". 56 stil kartı var; her kartta önizleme videosu ve "Use … as reference" düğmesi bulunuyor. Sayfadaki ikinci sekme **My generations**. "My presets" sayfa sekmesi değil; referans seçme penceresinin içindeki bir sekme.
2. **Composer**: "Make a video about…" (konu, en fazla 2000 karakter) ve "Add images or videos" (en fazla 40 dosya). İsteğe bağlı olarak **Reference** eklenebiliyor: bir stil preset'i ya da "TikTok veya Instagram linki" (`reference_url`).
3. **Ayarlar**: *Length* 15–300 sn, 5 sn adımla (varsayılan 30). *Episodes* 1–4 (varsayılan 1). `what_if_v1` payload'ında en-boy oranı alanı **yok**.
4. **Kardeş ürün "Faceless"**: aynı composer kabuğunu kullanıyor ama ayrı bir paket parçasında duruyor (`faceless-config-chips`, `faceless-genre`). Ayarları şunlar: *Aspect ratio* 16:9 / 9:16; *Pick animation style* ("Editorial Motion Graphics", "Flat 2D Papercraft", "Studio 3D"); mod `scene_based` ("Scene by scene video") ya da `fully_animated` ("Frame by Frame"); tür (Kids, Education, history storytelling…). Bu ayarlar `what_if_v1` şemasında geçmiyor. Ayrı bir `/jobs/v2/youtube_faceless_video` rotası var; Faceless büyük olasılıkla bu ayrı job tipini kullanıyor.
5. **Fiyat tahmini → Generate**: "credits reserved upfront" mesajı, ardından üretim. Bekleyen bölüm kartı istemci tarafında geçici olarak `generating` gösteriliyor; bu, sunucunun döndürdüğü bir durum değeri değil.
6. **Seri devamı**: "Next episode topic" ve "What happens in the next episode?". Sunucu bir sonraki bölüm için en fazla 3 öneri `{title, description}` döndürüyor.
7. Alternatif yol olarak **"Generate in Claude"** var: `/what-if/compose`, Higgsfield MCP bağlantılı bir Claude için `claude.ai/new?q=…` bağlantısı ve hazır mesaj üretiyor.

Hata metinleri sunucuda bir **planlama** aşaması olduğunu gösteriyor: "Couldn't plan your episodes. You weren't charged…", "Another batch is still being prepared for this series".

## 4. İstekler ve job deseni

**Kanıtlı (şema ya da kod istemcide açıkça görülüyor):**

- `GET {cms}/what-if-styles` kimlik bilgisi göndermiyor (`credentials: omit`), herkese açık. Sayfa bu listeyi SSR ile HTML'e gömüyor.
- `GET /what-if/series/{seriesId}/suggestions` → `{items: [{title, description}] (≤3)}`.
- `GET /what-if/presets/shared/{code}` → paylaşım kaydı. Doğrulamada `job_set_type == "what_if_v1"` ve `kind = what_if_style` kontrol ediliyor.
- `POST /what-if/compose` (oturum zorunlu, `workspaceId` ile). Gövde `{inputs: {media: {images: [id], videos: [id]}, slot_values: {prompt, duration_seconds, episode_count, preset_id?, reference_url?}}}`. Seri varsa prompt'un sonuna "Series: <başlık>" ekleniyor. `inputs` 64 KB'ı geçerse istek gönderilmeden 413 hatası veriliyor. Yanıt `{message, handoff: "url"|"copy", web_url, app_url}`. 422 durumunda `{code: "invalid_inputs", errors: [{path, code, message}]}` dönüyor.
- **Üretim job'u** (genel job-set fabrikası, `variant: package-fnf`, `feature: video`, mutationKey `job-set-video-what-if`). Sağlayıcıya giden parametreler: `prompt`, `medias: [{role: "image"|"video", data: {id, type: "media_input"|"video_input"}}]`, `preset_id` (UUID ya da null), `series_id` (UUID), `duration_seconds`, `episode_count`, `folder_id?`. Ayrıca bilinen ek anahtarlar `parent_id`, `use_unlim`, `episode_id`, `episode_index`, `topic`.
- Tekrar korumalı gönderim: her farklı gövde için `Idempotency-Key: what-if-<uuid>` başlığı ekleniyor. 408, 409 ve 5xx yanıtlarında 2 sn sonra bir kez yeniden deneniyor.
- Medya önce `/uploads/multipart/{init, part-urls, complete, abort}` ile yükleniyor, sonra kimliğiyle job'a bağlanıyor.
- Durum takibi genel mekanizmayla yapılıyor: `POST /jobs/status-batch {ids: [...]}` → `{items: [{id, status, …}]}` (15 sn zaman aşımı); tek kayıt için `GET /job-sets/{id}`. Durum değerleri `queued`, `waiting`, `in_progress`/`processing`, `completed`, `failed`, `nsfw`, `canceled`.
- Kredi formülleri. Tahmin: `63 × süre_sn × bölüm / 60`. Rezervasyon: `120 × ⌈süre/60⌉ × bölüm`. Kullanılmayan rezervasyon iade ediliyor.

**Tahmin:** Gönderim büyük olasılıkla `POST /jobs/v2/what_if_v1` adresine `{params: {...}}` gövdesiyle gidiyor. Genel fabrika diğer modellerde `/jobs/v2/{fnfJob}` kullanıyor ve yanıtı `job_sets[]` olarak dönüyor; ancak bu fabrikanın `fnfJob` değeri what-if için doğrudan okunamadı. Her bölüm büyük olasılıkla ayrı bir job olarak açılıyor (`episode_index`).

## 5. Stil (preset) şeması (kanıtlı)

CMS kaydının ham alanları: `id` (UUID), `slug`, `title`, `description`, `tags[]`, `thumbnail_media.url`, `preview_video_media.url`, `source_url` (örneğin bir Instagram reel'i), `views`, `likes`. İstemci bunu `{id, slug, name, description, tags, thumbnailUrl, previewVideoUrl, sourceUrl, stats: {views, likes}}` biçimine çeviriyor. Medya `static-public-media.higgsfield.ai/what-if-styles/published/<sha256>` altında duruyor.

Örnek: `haze-countdown`, "Haze Countdown", açıklaması "Hazy grey city streets · big countdown timers · flying debris"; etiketler bu üç ifade; `source_url` bir Instagram reel'i.

Bu kayıtlarda **prompt, model kimliği ya da en-boy oranı alanı yok.** Stilin üretim talimatı sunucuda `preset_id` üzerinden çözülüyor (tahmin). Description alanı "·" ile ayrılmış üç görsel anahtar kelimeden oluşuyor, yani bir prompt özeti gibi çalışıyor.

## 6. Referans verilen modeller

- Content Factory'nin kendisi istemcide tek bir model kimliği taşıyor: `what_if_v1`. Altta hangi LLM ya da görüntü/video modelleriyle sahne ürettiği **görünmüyor**.
- Aynı pakette sitenin genel video model listesi var (Content Factory'ye özgü değil): `kling2_6/3_0/4_0`, `seedance_2_0/2_5`, `veo3`/`veo3_1`, `sora2_video`, `wan2_2…wan3_0_prime`, `minimax_hailuo/h3`, `flux_3_video` ve diğerleri. Görüntü tarafında `nano_banana`, `seedream_v5_*`, `gpt_image_2`, `flux_kontext`, soul ailesi.
- "Generate in Claude" yolu, metin ve planlama işinin Claude + Higgsfield MCP ile de yapılabildiğini gösteriyor.

## 7. Kanıtlı ve tahmin

| Kanıtlı (paket ya da DOM'da görüldü) | Tahmin |
| --- | --- |
| Ürün = What If, tip `what_if_v1`, rota `/content-factory` | Gönderim yolu `POST /jobs/v2/what_if_v1` |
| Payload alanları ve doğrulama sınırları (2000 karakter, 40 dosya, 15–300 sn, 1–4 bölüm, UUID'ler) | Sunucuda iki aşama: LLM ile bölüm planı, sonra sahne başına görüntü/video job'ları |
| `/what-if/compose`, `/series/{id}/suggestions`, `/what-if-styles`, paylaşım uçları | Stil prompt'u sunucuda, `preset_id` ile çözülüyor |
| Idempotency-Key, status-batch ile durum takibi, durum değerleri | Her bölüm ayrı bir job (`episode_index`) |
| Stil kayıt şeması ve 56 stil | Faceless (en-boy oranı, `scene_based`/`fully_animated`) `what_if_v1` değil, ayrı bir job tipi (`youtube_faceless_video`) |
| Kredi formülleri | Kullanılan alt modeller |

## 8. Banana Studio için çıkarım

Yerel karşılık için gereken minimum şunlar:

- **Stil kaydı:** `{id, slug, name, description, tags, thumbnail, previewVideo, sourceUrl}`, buna bizim tarafta `stylePrompt` ve `defaultModel` eklenir.
- **İş girdisi:** `{topic, medias[], styleId | referenceUrl, durationSeconds 15–300, episodeCount 1–4, seriesId}`. En-boy oranını Higgsfield bu job'da göndermiyor; istersek bizim tarafta ayrıca ekleriz.
- **Akış:** Claude CLI ile bölüm ve sahne planı çıkarılır, sahneler Wiro ile üretilir, durum toplu yoklamayla izlenir, gönderimde idempotency anahtarı kullanılır.
- **Seri:** "sonraki bölüm" önerisi (en fazla 3 başlık ve açıklama) yine Claude ile üretilir.
