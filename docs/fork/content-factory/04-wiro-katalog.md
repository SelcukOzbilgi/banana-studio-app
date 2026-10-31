# 04 — Wiro kataloğu: Content Factory için model taraması

Kaynak: Wiro MCP (`explore`, `search_models`, `get_model_schema`, `search_docs`), 2026-10-30. Salt okuma; hiçbir görev çalıştırılmadı, ücret oluşmadı.
**Fiyat notu:** Wiro şemaları yalnız istek başına **aralık** veriyor (en düşük ayar → en yüksek ayar). Saniye fiyatları aşağıda bu aralıktan **benim tahminim**; doğrusal fiyat varsayımı. "$0 / model-reported" görünen modellerin fiyatı ancak görev bitince `totalcost`'ta çıkar. Docs'ta per-model fiyat tablosu yok (yalnız `cpr/cps/cpo/cpt` türleri).

## Repoda bugün bağlı olanlar

- **Görsel** (`api/_lib/wiro.ts`, `requestImage` Wiro dalı): `openai/gpt-image-2-5-sunburst` (+ `-custom`), `google/nano-banana-2-1`, `google/nano-banana-pro`. Katalogdan ekleme yalnız `text-to-image`, `image-to-image`, `image-editing` kategorilerinde (`wiroCatalog.mjs`, `mapWiroSchema`).
- **Video** (son commit e4e7364, `api/_lib/wiroVideo.ts`): `bytedance/seedance-2-0` ve `bytedance/seedance-2-5`; alanlar `inputImage`, `inputImageLast`, `inputImageReference`. Yerel dosyalar `desktop/server/uploads.mjs` üzerinden Wiro'ya gider.
- Ses, lipsync, müzik, SFX, upscale, video-to-video: **hiç bağlı değil**. Desen hep aynı: `POST /Run/{owner}/{model}` + `Task/Detail` yoklama + `*.wiro.ai` indirme. Ama `downloadWiroOutput` bugün yalnız png/jpeg/webp kabul ediyor; ses/video için ayrı izin listesi gerekecek.

## 1. Görsel üretim + düzenleme (anime, çok referanslı karakter tutarlılığı)

| Slug | Ne yapar | Ana girdiler | Fiyat |
|---|---|---|---|
| `google/nano-banana-2-1` | Üretim + düzenleme, güçlü istem uyumu, 4K | `inputImage` ≤14 referans, `aspectRatio` (9:16 var), `resolution` | $0.0336–0.113 / istek |
| `google/nano-banana-pro` | Gemini 3 Pro Image; en iyi metin/kompozisyon | `inputImage` ≤14 | $0.14–0.24 / çıktı |
| `bytedance/seedream-v5-pro` | Üretim + düzenleme, yerleşim kontrolü, çok dilli yazı | `inputImage` ≤10, `resolution` 1k/2k, `aspectRatio` 9:16 (1584×2816 @2k) | $0.045–0.09 / istek |

Notlar: Katalogda **anime'ye özel bir görsel modeli yok** (`recommend_model` anime karakter sayfası sorgusuna boş döndü; "anime" araması yalnız Wiro efekt şablonları ve PixVerse 3.5 stil ön ayarlarını getirdi). Anime stili istemle ve referansla sağlanacak. Tutarlılık için öneri: her karakter için Nano Banana Pro ile bir **karakter sayfası** (ön/yan/arka, ifade, silah), sonra her sahnede iki sayfa + stil karesi referans olarak Nano Banana 2.1'e. Ucuz alternatif: `google/nano-banana-2-lite` ($0.034, 14 referans, yalnız 1K). Sunburst zaten bağlı ama anime için kanıt yok; A/B testine değer.

## 2. Görselden videoya / metinden videoya

| Slug | Süre | Kare kontrolü | Ses | Fiyat (aralık → tahmini sn) |
|---|---|---|---|---|
| `bytedance/seedance-2-5` (bağlı) | 4–30 sn | ilk + son kare, `inputImageReference` 1–30 (`[Image 1]`) | `generateAudio` | $0.42–17.06 → ~$0.10/sn (480p) … ~$0.57/sn (1080p) |
| `bytedance/seedance-2-5-reference` | auto, 4–30 sn | 30 görsel + 10 video + 10 ses referansı; düzenleme/uzatma/hareket kopyalama | evet | model-reported; girdi video süresi de ücretli |
| `klingai/kling-v4` | 5–30 sn | ilk + **ara kareler** + son kare (toplam ≤10, `@image_n`) | istemde diyalog/ses | $0.785–7.05 → ~$0.16/sn 720p, ~$0.24/sn 1080p |
| `klingai/kling-v4-reference` | 5–30 sn | ≤10 referans görsel, ≤5 referans video, düzenlenecek temel video, ≤3 ses (`@voice_n`) | evet | model-reported |
| `klingai/kling-v3-turbo` | 5/10/15 sn | yalnız ilk kare; istemde çok çekim ("shot n…") | yerel ses | $0.56–2.1 → ~$0.11/sn 720p |
| `alibaba/wan-3-0` | 5–30 sn | ilk + son kare | `audioEnabled` (fiyat aynı) | $0.25–6 → ~$0.05/sn 480p … $0.20/sn 1080p |
| `minimax/h3` (eşlemede var, bağlı değil) | 4–15 sn | ilk + son kare | stereo ses, tırnaktaki söz konuşulur | $0.32–1.95 → ~$0.08/sn 768P |
| `pruna/wan-i2v` | ~5 sn sabit | ilk + son kare, `interpolateOutput` (30 fps), `sampleShift` (daha çok hareket) | yok | **$0.05–0.11 / klip** |
| `minimax/image-to-video-hailuo-02` | 6 sn (1080P) / 10 sn (768P) | ilk + son kare | yok | $0.28–0.56 |

Notlar:
- **Ana aksiyon çekimleri** için en iyi iki aday: **Kling V4** (ara kareler, yani darbe pozlarını zaman çizgisine çivileyebilirsin; dövüş koreografisi için en kontrollü) ve **Seedance 2.5** (zaten bağlı; referans görsellerle iki karakteri aynı karede tutma, yerel ses). Seedance şeması "sağlayıcı bazen insan yüzlerini reddedebilir" diyor; anime yüzlerde risk düşük ama sıfır değil.
- **Ucuz hareket** (ara çekimler, saç/pelerin, kamera itişi, toz): `pruna/wan-i2v` açık ara en ucuzu (~$0.1/klip). Biraz daha kalite ve ses gerekirse `minimax/h3` 768P ya da `alibaba/wan-3-0` 480/720p.
- Veo ve Sora bu taramada katalogda görünmedi (en yeni 40 image-to-video sonucunda yok). Google tarafında `google/gemini-omni-flash` (5–10 sn 720p, $1.06) ve `-r2v` (klip düzenleme, $1.1) var.
- Tüm "uncensored" türevleri (`wiro-partners/*`, `*-uncensored`) bilerek dışarıda; gerek yok.

## 3. TTS (Türkçe + İngilizce)

| Slug | Türkçe | Ses seçimi / duygu | Klonlama | Fiyat |
|---|---|---|---|---|
| `elevenlabs/eleven-v4` | evet (`languageCode: tr`) | 21 hazır ses (Adam, Brian, Callum…); `[shouting]`, `[excited]`, `[whispering]` etiketleri; `stability`; `timestamps` (kelime zamanları JSON) | Wiro'da özel ses kimliği alanı yok | $0.00008 / karakter |
| `resemble-ai/chatterbox-multilingual` | evet (`tr`) | `exaggeration` 0.25–2.0 (duygu yoğunluğu) | evet, `inputAudio` kısa klip | $0.00035 / karakter |
| `google/gemini-3-1-tts` | dil alanı yok (otomatik algılama; Türkçe kalitesi doğrulanmadı) | 30 ses, istemde ifade etiketleri | yok | model-reported |

Ek: `elevenlabs/eleven-v4-dialogue` / `-turbo-dialogue` (çok konuşmacılı), `k2-fsa/omnivoice` (600+ dil, sıfır-atış klon), `wiro/voice-clone` (17 dil, ~$0.027/çalıştırma), `elevenlabs/speech-to-speech-v2` (kaydı başka sese çevirir). **Anons/spiker için ilk tercih Eleven V4**: Türkçe resmi, `[shouting]` etiketi tam "duel announcer" tonu, `timestamps` çıktısı altyazı ve kurgu senkronu için çok değerli.

## 4. Lipsync / konuşan kafa

| Slug | Girdi | Not | Fiyat |
|---|---|---|---|
| `pruna/p-video-avatar` | portre + metin ya da ses | 720p/1080p | $0.025–0.045 / video sn |
| `pruna/p-video-2-pro-avatar` | portre + `inputAudio` (1 sn–3 dk) ya da `script` | `voiceLanguage` listesinde Türkçe yok → Türkçe için hazır ses dosyası ver | model-reported |
| `wan-ai/wan2-2-a14b-speech-to-video` | görsel + konuşma/şarkı | kamera hareketi istemle | $0.045–0.095 / istek |
| `wiro/memo` | portre + ses | şarkı da söyletir | ~$0.22 / çalıştırma |

Bu modeller gerçekçi yüzlerle eğitilmiş görünüyor; anime yüzde ağız şekli tutarsızlığı riski yüksek. Düello için genelde gereksiz: spiker ekran dışı kalır, karakter repliği gerekiyorsa Seedance 2.5 / Kling V4 içinde yerel diyalogla ("tırnak içinde söz") üretmek daha tutarlı olur.

## 5. Müzik ve SFX

- **SFX:** `elevenlabs/sound-effects-v3` — 1–30 sn, `loop`, `promptInfluence`; **$0.002–0.06 / istek**. Yedek: `stabilityai/stable-audio-3-small-sfx`.
- **Müzik:** `google/lyria-3-5` — **$0.08 sabit**, istemde süre/BPM/yapı (`[0:00-0:10] Intro`), "Instrumental only" ile vokalsiz, referans görsel ≤10 (karakter sayfalarını vererek "temalı" müzik). `elevenlabs/text-to-music-v2` — 10 sn–5 dk, `instrumental`, $0.025–0.75. Yedek: `stabilityai/stable-audio-3-small-music`.

## 6. Upscale / kare ara değerleme

- `pruna/p-video-upscale` — 720p/1080p/2K/4K, `fps` 16–60 (girdiden yüksekse ara kare üretir), ses ve oran korunur; 1080p'de en çok 40 sn. Fiyat model-reported; 30 fps üstü daha pahalı.
- `pruna/wan-i2v` içindeki `interpolateOutput` (30 fps) tek başına ucuz çözüm.
- Ayrı bir RIFE/FILM tipi interpolasyon modeli bulunamadı.

## 7. Video-to-video / hareket aktarımı ("trend reel temposunu kopyala")

| Slug | Ne yapar |
|---|---|
| `klingai/kling-v3-motion-control` (+ `v2-6`) | Tek görseldeki karaktere 3–30 sn referans videodaki hareketi/ifadeyi giydirir; `mode` std/pro, `characterOrientation` image (≤10 sn) / video (≤30 sn), `originalSound` |
| `bytedance/seedance-2-5-reference` | `inputVideo` 1–10 klip (toplam 30 sn): "copy its motion", düzenleme, uzatma; `inputAudio` ritim/zamanlama için (ücretsiz) |
| `klingai/kling-v4-reference` | `inputVideo` "hareket, kamera, tempo" referansı; `inputVideoBase` ile düzenleme |
| `minimax/h3-r2v`, `alibaba/wan-3-0-r2v`, `google/gemini-omni-flash-r2v` | Görsel+video+ses referanslı üretim / klip düzenleme |

Tempo kopyalama için en uygun: **Seedance 2.5 Reference** (video + ses referansı birlikte) ya da çekim bazında **Kling V3 Motion Control**. Dikkat: başkasının reel'ini doğrudan girdi yapmak telif/kişilik hakkı riski taşır; ritim ve kamera dili için kendi kaydın ya da lisanslı referans kullan.

## Önerilen zincir: 30 sn dikey anime düello

Plan (Claude CLI): 10 çekimlik shot list, her çekim için ilk/son kare istemi, hook metni, spiker metni, SFX listesi.

1. **Karakter sayfaları** — Nano Banana Pro, 2 karakter × 2–3 deneme → ≈ $0.8–1.4
2. **Sahne kareleri** (9:16, 2K) — Nano Banana 2.1, iki sayfa + stil karesi referans; ~12 kare (aksiyon çekimlerinde ilk+son) × 1.5 tekrar ≈ $0.6–2.0
3. **Darbe kareleri** (impact frames: siyah-beyaz ters renk, hız çizgileri) — aynı model, 3 kare ≈ $0.1–0.3; kurguda 2–4 kare tutulur, video gerekmez
4. **Ana aksiyon** — Kling V4 720p, 3 çekim × 5 sn, ilk/ara/son kare; ×2 tekrar → **≈ $4.7** (Seedance 2.5 720p alternatifi tahminen ≈ $5–8)
5. **Ucuz hareket** — `pruna/wan-i2v` 720p + interpolasyon, 5 çekim × ~5 sn, ×2 → ≈ $1.1
6. **Spiker** — Eleven V4 (`tr` ya da `en`, `[shouting]`, `timestamps`), ~400 karakter × 3 deneme → ≈ $0.10
7. **SFX** — Sound Effects v3, ~10 ses (kılıç çarpışması, whoosh, darbe, kalabalık) → ≈ $0.1–0.6
8. **Müzik** — Lyria 3.5, 30 sn enstrümantal, 2 deneme → $0.16
9. **(İsteğe bağlı) upscale** — P-Video-Upscale 1080p, 30 sn → fiyat bilinmiyor (model-reported)
10. **Kurgu** — uygulama dışında (CapCut/DaVinci/ffmpeg). Wiro'da `wiro/video-merge`, `wiro/video-audio-merge`, `wiro/video-caption` gibi ~$0.001'lik araçlar var ama tek tek kurgu kontrolü vermiyor.

**Tahmini toplam: ≈ $8–12** (tekrarlar dahil, upscale hariç). **Bu bir tahmindir**; Kling/Seedance fiyatları aralıktan doğrusal türetildi, gerçek ücret `totalcost`'ta görülür.

## Boşluklar ve riskler

- Anime'ye özel görsel modeli yok; stil tutarlılığı tamamen referans + istem disiplinine bağlı.
- Birçok güçlü modelin fiyatı "model-reported" (Seedance Reference, Kling V4 Reference, Motion Control, P-Video-Upscale, P-Video 2 Pro Avatar): önceden tahmin yok. İlk çalıştırmada küçük bir deneme yapıp `totalcost` not edilmeli.
- Repo yalnız görsel ve Seedance'ı biliyor: Kling/Wan/H3 için `wiroVideo.ts`'teki alan eşlemesi modele göre genişlemeli (Kling'de `inputImageMiddle`, Hailuo'da `inputImage2` gibi farklı adlar var).
- `downloadWiroOutput` yalnız görsel MIME kabul ediyor; ses (mp3) ve video için ayrı indirme yolu gerekir.
- ElevenLabs'ta Wiro üzerinden kendi klon sesini kullanma alanı yok; klon gerekiyorsa Chatterbox Multilingual (Türkçe) ya da OmniVoice.
- Lipsync modelleri anime yüzlerde doğrulanmadı.
- Veo/Sora katalogda bulunamadı (tarama en yeni 40 image-to-video ile sınırlı; tam katalog 154 model).
