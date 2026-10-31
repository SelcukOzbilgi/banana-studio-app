# HyperFrames'i Banana Studio'ya gömmek: kalite ve gömme araştırması

Tarih: 2026-10-31. Repoda kod değişmedi; yalnız bu dosya yazıldı. Bütün denemeler `/tmp/hf-quality/` altında yapıldı. Her CLI çağrısında `HYPERFRAMES_NO_TELEMETRY=1` ve `DO_NOT_TRACK=1` açıktı, `HOME` geçici bir klasöre yönlendirildi. Ücretli API çağrısı yapılmadı, HeyGen hesabına giriş yapılmadı, `mcp.json` ve token içeren dosyalar okunmadı.

## Kısa özet

1. **Aynı kalite mümkün, hatta daha iyisi de.** Mac uygulaması kendi motorunu kullanmıyor: "Export" düğmesi, bizim de kullanabileceğimiz açık kaynak `hyperframes render` komutunu çalıştırıyor. Aynı ayarları verince bizim render'ımız uygulamanınkiyle neredeyse birebir aynı çıktı (benzerlik skoru 0,999998 / 1).
2. **Uygulamanın varsayılan dışa aktarımı en yüksek kalite değil.** Uygulama 1080p videoyu varsayılan olarak Mac'in donanım kodlayıcısıyla, yaklaşık 10 Mbit/sn'de çıkarıyor. Bizim `--quality high` ayarımız ölçümde daha keskin sonuç verdi (PSNR 49,7 dB, uygulamanın varsayılanı 42,9 dB). Dosya da daha büyük: 5 sn için 11,9 MB, uygulamada 6,4 MB.
3. **İki sürüm (0.8.219 ve 0.8.221) arasında kalite farkı yok.** Kodlama ayarları iki sürümde birebir aynı. Aynı turda alınan üç render çiftinden ikisinde bütün kareler aynı çıktı. Üçüncü çiftteki fark, aynı sürümün art arda iki render'ı arasındaki rastgele sapmadan daha küçük; yani sürümden kaynaklanmıyor.
4. **Render hızlı.** 5 sn'lik 1080x1920 video (görsel, animasyon, yazı, ses) iki sürümde de 4-5 sn'de çıktı. 4K render 6,2 sn sürdü.
5. **Önizleme oynatıcısı Banana Studio'nun içinde doğrudan çalışıyor.** Açık kaynak `<hyperframes-player>` bileşenini, Banana Studio'nun kullandığı tarayıcı motorunda (WKWebView) gerçek bir pencerede denedik. Video oynadı, ileri sarma çalıştı, hata çıkmadı.
6. **Zaman çizelgeli editör (Studio) de açık kaynak ve WKWebView'da çalışıyor.** Mac uygulamasındaki zaman çizelgesi, önizleme, katmanlar ve tasarım paneli `hyperframes preview` ile geliyor. Bu ekran Banana Studio'nun motorunda tam olarak açıldı. Uygulamaya özgü kalan kısımlar şunlar: sohbetle düzenleyen ajan (Framey) ile HeyGen'in ücretli bulut hizmetleri (bulut render, avatar, dudak senkronu, seslendirme, müzik).
7. **Render için Chrome gerekiyor, ama WKWebView'da değil, arka planda.** Video, ayrı bir "headless Chrome" (yaklaşık 193 MB) ve ffmpeg ile üretiliyor. HeyGen'in kendi uygulaması bunları ilk kullanımda indiriyor, `.app`'in içine koymuyor. Bizim için de önerilen yol bu.
8. **Gömmenin önündeki iki engel küçük.** (a) Banana Studio'nun yerel sunucusu güvenlik ayarı (CSP) yüzünden iframe ve satır içi script'i engelliyor; önizleme yolu için bu ayarın gevşetilmesi gerekiyor. (b) HyperFrames, sistem yazı tiplerinin yerine Google Fonts'tan yazı tipi çekiyor; çevrimdışı çalışmak için yazı tiplerini projeye koymak gerekiyor.

---

## S1: Mac uygulamasının kalitesinde render

### 1.1 Mac uygulaması nasıl render alıyor

**Yöntem.** REA `analyze_javascript_application` aracı `app.asar` üzerinde çalıştı, ama yanıtı MCP sınırını (10 MB) aştığı için sonucu okunamadı (`resource_constraint`, `response_bytes_at_least: 10555280`). Bu yüzden `app.asar`, `npx @electron/asar extract` ile `/tmp/hf-quality/asar` klasörüne açıldı ve kod doğrudan okundu. Aşağıdaki dosya yolları bu klasöre göre.

**Yerel render, açık kaynak CLI'ın kendisi.**
- `main/render.mjs` içindeki `buildRenderArgs`, CLI'a şu argümanları veriyor:
  `render <proje> -o <çıktı> --format <f> --fps <fps> --quality <q> --workers <n> --sdr [--crf] [--prores-profile] [--resolution] [--composition=] [--frames-cache-dir] [--gpu]`
- Komut `hyperframesCliNow` ile çalıştırılıyor (`main/hyperframesInit.mjs`). Kullanılanlar: uygulamanın Node'u (`runtimes/node-darwin-arm64-*/node`, v24.22.1), indirilmiş CLI paketi (`runtimes/cli-darwin-arm64-*/node_modules/hyperframes`, 0.8.219), uygulamanın ffmpeg'i (`HYPERFRAMES_FFMPEG_PATH`/`HYPERFRAMES_FFPROBE_PATH`) ve `~/.cache/hyperframes/chrome` altındaki chrome-headless-shell 152.0.7977.30 (`HYPERFRAMES_BROWSER_PATH`, `cli-browser.json`).
- Ek ortam değişkenleri: `HYPERFRAMES_NO_UPDATE_CHECK=1`, `HYPERFRAMES_SKIP_SKILLS=1`, `FONTCONFIG_FILE` (uygulamanın `vendor/ffmpeg/.../fonts.conf` dosyası). Telemetri açıksa `HYPERFRAMES_CLIENT=desktop/...` ekleniyor, kapalıysa `HYPERFRAMES_NO_TELEMETRY=1`. Uygulamanın kurduğu CLI sarmalayıcısı (`~/Library/Application Support/HyperFrames/agent-cli/bin/hyperframes`) ayrıca `HYPERFRAMES_NO_OPTIONAL_INSTALL='sharp,onnxruntime-node'` veriyor. Bu değişken CLI'ın çalışırken isteğe bağlı paketleri kendi kendine kurmasını engelliyor; bizim çocuk sürecimizde de verilmeli.

**Varsayılan dışa aktarma ayarları** (`node_modules/@app/studio-contracts/src/exportRequest.mjs`, `frameRate.mjs`, `chunk-JJFBKGN5.mjs`):

| Ayar | Varsayılan | Not |
|---|---|---|
| format | `mp4` | WebM ve MOV (ProRes 4444/422) de seçilebiliyor. |
| fps | 30 | `DEFAULT_FILM_FPS = 30` |
| Ön ayar "1080p" | `--quality standard` | Varsayılan ön ayar bu. |
| Ön ayar "4K" | `--quality high --resolution portrait-4k` | Ekranda yalnız iki ön ayar var. |
| crf | yok (`null`) | Yalnız kullanıcı açıkça girerse `--crf` geçiyor (mp4 için en fazla 51). |
| GPU | `gpu: true`, yalnız mp4'te `--gpu` | Mac'te `h264_videotoolbox` kodlayıcısı. |
| HDR | her zaman `--sdr` | HDR'yi uygulama zorla kapatıyor. |
| workers | boş belleğe ve video sayısına göre hesaplanıyor (`renderPrep.mjs` `workersFor`) | 4 veya daha fazla çıkarsa `auto`. |

Bu tablo koddan çıkarıldı; dışa aktarma penceresi arayüzde açılıp gözlenmedi (**doğrulanmadı**).

**CLI'da bu ayarların karşılığı** (npm 0.8.221 `dist/chunk-M2F6VGCP.js`, `dist/render-SR5RISLU.js`; gömülü 0.8.219'da bu tablolar karakteri karakterine aynı):

- `ENCODER_PRESETS`: `draft` = x264 ultrafast CRF 28; `standard` = x264 medium CRF 18; `high` = x264 fast CRF 15. Piksel biçimi `yuv420p`, renk BT.709.
- `QUALITY_ALIASES`: CLI varsayılanı `looks` = standard + CRF 16; `delivery` = high.
- `--gpu` (VideoToolbox) CRF kullanmıyor, sabit bitrate kullanıyor: `genişlik x yükseklik x fps x bpp`. bpp değeri standard için 0,16, high için 0,24. 1080x1920 30 fps'de standard yaklaşık 10 Mbit/sn, high yaklaşık 15 Mbit/sn ediyor.
- Ses: AAC 192 kbit/sn, `+faststart` (WebM'de Opus 128k).

**4K ön ayarında bir zayıflık.** Uygulamanın 4K dışa aktarımı 2160x3840 çözünürlükte yalnız **15,8 Mbit/sn** çıktı (`emb-4k.mp4`, ölçüldü). Bu değer 1080x1920x30x0,24 ≈ 15 Mbit/sn hesabına uyuyor. Buradan VideoToolbox bitrate'inin çıktı boyutuna göre değil, kompozisyon boyutuna göre hesaplandığı sonucu çıkarıldı; `width`/`height` değerlerinin nereden geldiğini gösteren kod yolu okunmadı. 4K için bu düşük bir değer. Biz 4K istersek `--gpu` kullanmamalı ya da `--video-bitrate` vermeliyiz.

**Render sonrası ek işlem.** `main/podcast/exportLoudness.mjs` ses seviyelemesi yapıyor: `loudnorm I=-16:TP=-1.5:LRA=11`, AAC 192k, 48 kHz. Ama bu işlem yalnız şu üç koşul birlikte sağlanınca çalışıyor: proje bir podcast bölümü olmalı (`EPISODE_FILE` var), videoda ses olmalı ve `desktop-podcast` özellik bayrağı açık olmalı. Genel dışa aktarımlarda bu adım yok. "Flattening the cameras" adımı da podcast'e özgü (`podcast/flatten.mjs`). Bayrağın Efe'de açık olup olmadığı **doğrulanmadı**. Diskte yer kalmazsa uygulama render'ı tek worker ve ekran görüntüsü yakalama ile bir kez daha deniyor. Ayrıca ilerleme durursa render'ı sonlandıran bir izleyici var (`renderStall.mjs`).

**Uygulamaya özgü kapalı ya da bulut parçalar** (yerel render yolunda yok):
- **Bulut render:** `@app/agent-runtime/src/cloud/cloudRender.mjs` içinde `hyperframes cloud render ... --idempotency-key` çağrılıyor ve HeyGen sunucusunda render alınıyor. Fiyat `cloudRenderPricing.mjs` dosyasında: dakikası 0,15 $; high kalitede x1,25, 4K'da x2. Ödeme "plan" ya da "API balance" üzerinden. Yerel render varsayılan, bulut ise ayrı bir seçim.
- **HeyGen hizmetleri (ücretli):** `main/heygen*.mjs` dosyaları: avatar, lipsync, speech (TTS), voice clone, music, sounds, reperform, video chain, media models.
- **Yerel ses:** `kokoroVoice.mjs` (Kokoro TTS), `voiceSeparation/` (ses ayrıştırma). Çalışma zamanı paketleri: sherpa-onnx ve onnxruntime.
- **Telemetri:** `package.json` içinde Datadog RUM ve bir OAuth istemci kimliği alanları var (değerler bu rapora yazılmadı). PostHog izleri de var.
- Ücretsiz yerel render için hesap girişi gerekip gerekmediği **doğrulanmadı**. Kodda yerel render yolunda bir giriş kontrolü görülmedi.

**Uygulamanın ffmpeg'i** (`runtimes/ffmpeg-darwin-arm64-*/SOURCE.txt`): FFmpeg 8.1.2, HeyGen tarafından derlenmiş. İçinde libx264, libx265, libvpx, opus, lame ve VideoToolbox var; "nonfree" kısım yok, lisans **GPL-3**. Yalnız sistem kütüphanelerine bağlı, yani taşınabilir (`otool -L` çıktısında yalnız `/usr/lib` ve `/System` yolları var). Homebrew'deki ffmpeg 9.0.1 ise 36 dinamik kütüphaneye bağlı (çoğu Homebrew); olduğu gibi pakete konamaz.

### 1.2 Karşılaştırmalı test

**Kompozisyon** (`/tmp/hf-quality/proj/index.html`): 1080x1920, 5 sn, 30 fps. İçeriği: ffmpeg `mandelbrot` ile üretilmiş ayrıntılı bir PNG arka plan ve üzerinde 5 sn'lik ken-burns (scale + rotate, CSS animasyonu), "DÜELLO" başlığı (kontur + punch animasyonu), 1,5. saniyede gelen "Avrupa mı Asya mı?" alt yazısı ve `<audio>` olarak 440 Hz sinüs ton (48 kHz stereo WAV, `ffmpeg -f lavfi sine`).

**Çalıştırıcı:** `/tmp/hf-quality/run.sh`.
- npm CLI 0.8.221: **Banana Studio'nun kendi Node'u** ile (`/Applications/Banana Studio.app/Contents/Resources/runtime/node`, v24.22.1) ve Homebrew ffmpeg 9.0.1 ile çalıştı.
- Gömülü CLI 0.8.219: uygulamanın Node'u (v24.22.1) ve uygulamanın ffmpeg'i 8.1.2 ile, `feedbackGuard.mjs` sarmalayıcısı atlanarak doğrudan çalıştı. Böylece `127.0.0.1:62400` adresine kullanım bildirimi gitmedi.
- Her iki CLI da aynı chrome-headless-shell 152'yi kullandı. Hiçbir çalıştırmada hata yok (rc=0).

**ffprobe sonuçları** (`/tmp/hf-quality/out/*.mp4`):

| Çıktı | CLI / ffmpeg | Bayraklar | Kodlayıcı | Video bitrate | Boyut |
|---|---|---|---|---|---|
| `npm-high` | 0.8.221 / brew 9.0.1 | `--quality high` | libx264 (High), CRF 15 | 19,75 Mbit/sn | 11,9 MB |
| `emb-high` | 0.8.219 / app 8.1.2 | `--quality high` | libx264 (High), CRF 15 | 19,75 Mbit/sn | 11,9 MB |
| `npm-high-appff` | 0.8.221 / app 8.1.2 | `--quality high` | libx264 | 19,76 Mbit/sn | 11,9 MB |
| `npm-looks` | 0.8.221 / brew | (varsayılan `looks`) | libx264, CRF 16 | 16,83 Mbit/sn | 10,2 MB |
| `emb-appdefault` | 0.8.219 / app | uygulama varsayılanı¹ | h264_videotoolbox | 10,45 Mbit/sn | 6,4 MB |
| `npm-appdefault` | 0.8.221 / brew | uygulama varsayılanı¹ | h264_videotoolbox | 10,45 Mbit/sn | 6,4 MB |
| `npm-high-gpu` | 0.8.221 / brew | `--quality high --gpu --sdr` | h264_videotoolbox | 15,47 Mbit/sn | 9,3 MB |
| `emb-4k` | 0.8.219 / app | uygulama 4K ön ayarı² | h264_videotoolbox, 2160x3840 | 15,79 Mbit/sn | 9,5 MB |
| `npm-ref` | 0.8.221 / brew | `--quality high --crf 0` (referans) | libx264 High 4:4:4 Predictive | 119 Mbit/sn | 71,1 MB |

¹ `--format mp4 --fps 30 --quality standard --workers auto --sdr --resolution portrait --gpu`
² `--format mp4 --fps 30 --quality high --workers auto --sdr --resolution portrait-4k --gpu`

Bütün çıktılarda ortak değerler: h264, `yuv420p`, BT.709, 30/1 fps, 150 kare. Ses her çıktıda AAC, 48 kHz, stereo, 192,7 kbit/sn. Ses PCM md5'i ffmpeg sürümüne göre değişiyor: brew ile alınan render'lar kendi aralarında aynı, uygulama ffmpeg'iyle alınanlar da kendi aralarında aynı. Bu, iki ffmpeg'in AAC kodlayıcısının farklı olmasından kaynaklanıyor, duyulur bir fark beklenmez (dinlenerek **doğrulanmadı**).

**Kare benzerliği** (`ffmpeg -lavfi ssim / psnr`; referans `npm-ref`, CRF 0):

| Çıktı | SSIM (All) | PSNR ort. |
|---|---|---|
| npm-high | 0,99533 | 49,75 dB |
| emb-high | 0,99533 | 49,75 dB |
| npm-high-appff | 0,99532 | 49,72 dB |
| npm-looks | 0,99509 | 49,10 dB |
| npm-high-gpu | 0,99402 | 45,16 dB |
| emb-appdefault / npm-appdefault | 0,99211 | 42,91 dB |

Doğrudan karşılaştırmalar:
- `npm-high` ile `emb-high`: SSIM 1,000000, PSNR sonsuz. Kodu çözülmüş 150 karenin md5'i de aynı (`4532fe30…`).
- `emb-appdefault` ile `npm-appdefault`: SSIM 0,999998, PSNR 76,2 dB.

**Render'lar arasındaki rastgele sapma.** Aynı CLI ile aynı ayarlarla art arda alınan render'lar bire bir aynı çıkmıyor:

| Karşılaştırma | SSIM |
|---|---|
| `npm-high2` ile `npm-high3` | 0,99608 |
| `emb-high2` ile `emb-high3` | 0,99608 |
| 1. tur çifti (`npm-high` ile `emb-high`) | 1,000000 (karelerin md5'i aynı) |
| 2. tur çifti (`npm-high2` ile `emb-high2`) | 0,99875 |
| 3. tur çifti (`npm-high3` ile `emb-high3`) | 1,000000 |

İki ardışık render arasındaki fark (`npm-high2` ile `npm-high3`) 12. kareden sonra başlıyor ve 150 karenin 139'unda görülüyor. Yani sapma sürümden kaynaklanmıyor, render'ın kendi belirlenimsizliği. Muhtemel neden: donanım GPU'lu Chrome yakalaması ve hızlı yakalamadan (`drawelement`) ekran görüntüsüne geçiş. Loglarda "Fast capture: default-on drawElement disabled for this render: parallel capture has no runtime self-verification" satırı var. Nedenin bu olduğu ve `--no-browser-gpu` ya da `--docker` ile sapmanın kalkacağı **doğrulanmadı**.

**Süreler** (sürecin başlatılması dahil, duvar saati; M5 Pro):

| Ayar | 1. tur | 2. tur | 3. tur |
|---|---|---|---|
| npm `--quality high` | 6,80 sn (ilk çalıştırma; derleme önbelleği soğuktu, "compile 1.2s", sonraki turlarda 0,1-0,2 sn) | 4,59 sn | 4,11 sn |
| gömülü `--quality high` | 4,91 sn | 4,50 sn | 3,98 sn |
| Uygulama varsayılanı, gömülü | 4,24 sn | | |
| Uygulama varsayılanı, npm | 4,49 sn | | |
| 4K, gömülü | 6,23 sn | | |

CLI'ın kendi raporuna göre süre yakalama (capture) ağırlıklı: yaklaşık 2,6-3,4 sn yakalama, 0,2 sn kodlama. Worker sayısı 13 render logunun hepsinde 5'ti.

**Görsel kontrol:** `/tmp/hf-quality/out/both.png`, solda npm `--quality high`, sağda uygulama varsayılanı, 2. saniyedeki kare. İkisi aynı görünüyor; Türkçe "Ü" ve "ı" doğru çıktı.

### 1.3 S1 sonucu

- **Evet, Mac uygulamasının kalitesi bizde de var**, çünkü motor aynı. Uygulamanın varsayılanını birebir almak için:
  `hyperframes render <dir> -o out.mp4 --format mp4 --fps 30 --quality standard --sdr --resolution portrait --gpu`
- **Önerilen ayar daha iyisi:** `--quality high --sdr`. Bu, libx264 CRF 15 ve yaklaşık 20 Mbit/sn veriyor ve uygulama varsayılanına göre +6,8 dB PSNR sağlıyor. Süre farkı yok denecek kadar az. Platformlar (Shorts/Reels/TikTok) videoyu zaten yeniden kodladığı için yüksek kaynak bitrate'i son görüntüyü iyileştirir. Dosya boyutu sorun olursa `--quality high --gpu` (15 Mbit/sn, 45,2 dB) arada bir seçenek. 4K'da `--gpu` kullanılmamalı.
- Sürüm 0.8.219 ile 0.8.221 arasında kalite farkı yok (üç eşleştirilmiş turun ikisinde kare kare aynı, üçüncüsünde fark tur-içi sapmadan küçük). ffmpeg sürümü (brew 9.0.1 ya da uygulamanın 8.1.2'si) de görüntüyü ölçülebilir biçimde değiştirmiyor (49,72-49,75 dB).
- Ses seviyelemesi istiyorsak, uygulamanın podcast yolundaki `loudnorm=I=-16:TP=-1.5:LRA=11` ayarını kendi ffmpeg son adımımızda uygularız. Kısa video platformları için -14 LUFS da düşünülebilir; bu bir tasarım kararı, ölçülmedi.

---

## S2: HyperFrames'i Banana Studio'nun içine gömmek

### 2.1 Açık kaynakta ne var

Kaynak: `github.com/heygen-com/hyperframes` (Apache-2.0, 76,2 bin yıldız, son push 2026-10-31). `packages/` altında şu paketler var: `aws-lambda`, `cli`, `core`, `engine`, `gcp-cloud-run`, `inspector`, `lint`, `parsers`, `player`, `producer`, `sdk`, `sdk-playground`, `shader-transitions`, `studio-server`, `studio`. npm'deki son sürüm 0.8.223. Alt paketlerin `package.json` dosyalarında `license` alanı boş; lisans depo kökündeki Apache-2.0 `LICENSE` dosyasından geliyor. npm `hyperframes` paketinin kendi `license` alanı ise "Apache-2.0".

| Parça | Ne işe yarıyor | Gömülebilir mi | Kanıt |
|---|---|---|---|
| `@hyperframes/player` | `<hyperframes-player>` web bileşeni. Bağımlılığı yok, kompozisyonu sandbox'lı bir iframe'de oynatıyor. Kontroller, seek, hız, poster ve olay API'si var; `type="video/mp4"` ile düz MP4 de oynatıyor. Paket 0,5 MB; global build 112 KB. | **Evet**, WKWebView'da test edildi (2.2). | `packages/player/README.md`, npm `dist/hyperframes-player.global.js` |
| `@hyperframes/studio` | React 19 + Zustand + CodeMirror + Tailwind editör. Zaman çizelgesi (sürükleme ve boyutlandırma), kod editörü, canlı önizleme, inspector. | **Evet**, ama ayrı bir sunucuyla (`studio-server`). npm `hyperframes` paketinde derlenmiş hâli `dist/studio` (6,2 MB). | `packages/studio/README.md` |
| `hyperframes preview` | Studio'yu `127.0.0.1:<port>` adresinde sunuyor. `--no-open`, `--port`, `--background` bayrakları var. `--selection` ve `--context` ile dışarıdaki bir ajan Studio'da seçili öğeyi okuyabiliyor; bu, açık kaynaktaki ajan köprüsü. | **Evet**, WKWebView'da test edildi (2.2). | `hyperframes preview --help` |
| `@hyperframes/sdk` | Kompozisyonu programla düzenleme API'si (memory, fs, headless ve iframe adaptörleri, `editing`). | Kullanılabilir (test edilmedi). | `packages/sdk/package.json` |
| `@hyperframes/producer` | Render'ı kütüphane olarak çalıştırma (`createRenderJob`); içinde puppeteer var. | Mümkün, ama 05'teki karar geçerli: CLI'ı çocuk süreç olarak çalıştırmak daha iyi. | 05 raporu |
| Hazır bloklar ve skill'ler | Yaklaşık 450 blok, shader geçişleri, `dist/skills` (4,3 MB). | Proje dosyası olarak kopyalanabiliyor (`hyperframes add`). | 05 raporu |

### 2.2 WKWebView (Safari/WebKit) uyumluluğu: test edildi

**Oynatıcı.** `/tmp/hf-quality/wkswift/wk.swift`, sistemin kendi WebKit'ini kullanan gerçek bir `WKWebView` açıyor (Banana Studio'nun kullandığı motor). Bu WKWebView, `http://127.0.0.1:8765/index.html` adresindeki `<hyperframes-player src="comp/index.html">` sayfasını yükledi.
- Sonuç: `ready` olayı geldi (`{"duration":5,"compositionWidth":1080,"compositionHeight":1920}`), `seek(2)` sonrası `currentTime: 2`. Konsolda ya da sayfada hata yok.
- Ekran görüntüsü: `/tmp/hf-quality/wk/wk_t2.png`. Görsel, yazılar ve kontroller doğru.
- Sunucu logunda dışarıya istek yok; yalnız yerel dosyalar yüklendi.

**Studio editörü.** `hyperframes preview /tmp/hf-quality/proj --port 3102 --no-open --foreground`, Banana Studio'nun Node 24.22.1'iyle çalıştırıldı.
- Ekranda görünen bir WKWebView penceresinde (`wk6.swift`) Studio tam açıldı: kompozisyon listesi, önizleme, Design paneli ve beş izli zaman çizelgesi (görsel, başlık, alt yazı, ses dalga formu). `visibilityState: "visible"`, hata yok. Ekran görüntüsü: `/tmp/hf-quality/wk/studio_wk_onscreen.png`.
- Pencere ekran dışında ve uygulama `.prohibited` modundayken yapılan ilk denemede paneller boş kalmıştı (`studio_wk.png`, hata yok). Muhtemel neden, gizli sayfada çizimin ertelenmesi; o denemede `visibilityState` loglanmadı, bu yüzden neden **doğrulanmadı**. Pencere ekranda görünürken sorun yok; gerçek kullanımda da pencere görünür olacak.
- Karşılaştırma için Playwright WebKit (`studio_pwwebkit.png`) ve chrome-headless-shell (`studio_chrome.png`) ile de açıldı; ikisinde de aynı görüntü çıktı.

**Sonuç:** Önizleme ve düzenleme tarafı Chrome istemiyor, WKWebView yeterli. **Chrome yalnız render için gerekiyor**: headless Chrome kareleri puppeteer ile yakalıyor. Bu da Banana Studio'nun arayüzünden bağımsız, arka planda bir çocuk süreç.

**Test edilmeyenler:** GSAP zaman çizelgeli kompozisyonlar ve `<video>` klipli kompozisyonlar WKWebView oynatıcısında denenmedi (yalnız CSS animasyonu, görsel ve ses denendi). WebKit'in H.264 dışındaki codec'lerle davranışı da denenmedi; Studio'nun `--proxy` seçeneği bu tür codec'leri önizleme için zaten dönüştürüyor.

### 2.3 Banana Studio'ya koymanın önündeki engeller

1. **CSP (kesin engel, kod okunarak bulundu).** `desktop/server/http.mjs:29` her yanıta aynı CSP başlığını koyuyor: `script-src 'self'; frame-src https://www.youtube.com https://www.youtube-nocookie.com; frame-ancestors 'none'`. Oynatıcı kompozisyonu iframe'de açıyor ve kompozisyonlarda genellikle satır içi `<script>` (GSAP) bulunuyor. Bu CSP ile ikisi de engellenir.
   - Çözüm: Content Factory önizleme yolu için ayrı bir CSP. Ana sayfaya `frame-src 'self'` eklenir. Kompozisyon yanıtlarında `frame-ancestors 'self'` olur ve kompozisyon kendi script'lerini çalıştırabilir.
   - Bu dosya upstream'e ait; değişiklik yol bazında ve küçük tutulmalı.
   - Alternatif: Studio'yu ayrı bir `WKWebView` penceresinde, `hyperframes preview` sunucusunun kendi kökeninde açmak. Bu durumda Banana'nın CSP'sine dokunmak gerekmez.
2. **Runtime'ın CDN'den yüklenmesi.** Kompozisyonda runtime yoksa oynatıcı onu `https://cdn.jsdelivr.net/npm/@hyperframes/core@0.8.221/dist/hyperframe.runtime.iife.js` adresinden yüklüyor. Bu adres npm paketindeki `hyperframes-player.global.js` içinde yazılı. CSP de çevrimdışı çalışma da bunu engeller. Çözüm: npm `dist/hyperframe.runtime.iife.js` (596 KB) dosyasını her kompozisyona yerel bir `<script src>` olarak koymak. Testte bu yapıldı ve çalıştı.
3. **Yazı tipleri ağdan geliyor.** Hem render hem preview, `Helvetica` gibi deterministik olmayan aileleri Inter'e çevirip Google Fonts'tan çekiyor. 13 render logunun hepsinde, önbellek klasörü (`$HOME/.cache/hyperframes/fonts/inter`) dolu olduğu hâlde, bu satır ikişer kez var: "Fetched 11 font face(s) for "Inter" from Google Fonts (cached to …)". Her render'da gerçekten ağa gidilip gidilmediği ve ağ yokken render'ın çalışıp çalışmadığı **doğrulanmadı**. Studio önizlemesi de Inter'i enjekte etti ("Injected deterministic @font-face rules"). Ama Studio olmadan, düz statik sunucuda çalışan oynatıcı testinde derleyici yoktu ve WebKit sistem Helvetica'sını gösterdi. Yani düz oynatıcıyla yapılan önizleme ile render çıktısı farklı yazı tipiyle görünebilir.
   - Çözüm: Kullanılacak yazı tiplerini (ör. Türkçe glif destekli Anton/Bebas benzeri bir font) `assets/fonts/` altına koyup `@font-face` ile tanımlamak. Skill'in 9. kuralı da bunu istiyor. npm paketinde `hyperframes-localize-fonts` aracı da var.
4. **Preview sunucusunda kimlik doğrulama yok.** `127.0.0.1:3102` yalnız yerelde dinliyor, ama yabancı bir `Origin` ile gelen isteğe de 200 dönüyor (`curl -H "Origin: http://evil.example" /api/projects` → 200). Yanıtta CORS başlığı olmadığı için tarayıcı yanıtı okuyamaz, ama basit POST istekleri gönderilebilir. Yazma uçlarının bu yolla kötüye kullanılabilirliği **doğrulanmadı**. Önlem: Studio'yu yalnız düzenleme sırasında açmak ve iş bitince `--stop` ile kapatmak. Banana'nın kendi sunucusu bootstrap cookie ve Origin denetimi yaptığı için daha sıkı.

### 2.4 Motoru uygulamaya koyma yolları

**Ölçülen boyutlar:**

| Bileşen | Diskte | Sıkıştırılmış | Not |
|---|---|---|---|
| npm `hyperframes@0.8.221` + bağımlılıklar | 115 MB | 31,4 MB (tgz) | `hyperframes` paketi 24 MB; `@img` (sharp, isteğe bağlı) 27 MB; `@esbuild` 10 MB |
| chrome-headless-shell 152.0.7977.30 | 193 MB | 86,9 MB (tgz) | İmza yalnız `adhoc,linker-signed`, TeamIdentifier yok, karantina xattr'ı yok (yalnız `com.apple.provenance`) |
| HeyGen'in ffmpeg 8.1.2'si (statik, GPL-3) | 51 MB | 25,3 MB (uygulamanın indirme paketi) | `runtime-packs.json` |
| Homebrew ffmpeg 9.0.1 | — | — | 36 dylib'e bağlı; pakete konamaz |
| Banana Studio.app (bugün) | 126 MB | — | Bunun 116 MB'ı Node 24.22.1 |
| Karşılaştırma: HyperFrames.app | 323 MB | — | Bunlara ek olarak ilk kullanımda indirilen paketler: node 40 MB, cli 8,8 MB, ffmpeg 25 MB, sharp 8,7 MB, sherpa/onnx yaklaşık 33 MB, dsh 19,9 MB |

**Node sürümü:** `engines.node >=22`. Render logunda `"nodeVersion":"v24.22.1"` var ve render Banana Studio'nun paketlenmiş Node'uyla başarılı oldu. **Uyumlu.**

**Seçenek A: `.app`'in içine gömmek.**
- Uygulama yaklaşık 126 MB'tan yaklaşık 485 MB'a çıkar (126 + 115 CLI + 193 Chrome + 51 statik ffmpeg; ffmpeg Homebrew'den alınırsa yaklaşık 434 MB).
- Notarize için `.app` içindeki her Mach-O, Developer ID ile hardened runtime açık olarak yeniden imzalanmalı. Chrome'un JIT entitlement'ları ve helper süreçleri de buna dahil.
- `scripts/package-macos.mjs` şu an Node'u `allow-jit` entitlement'ıyla imzalıyor. Chrome için aynı işin yapılması gerekir ve bu iş kırılgan. Gömülü Chrome'un notarize edilip çalıştığı **doğrulanmadı**.
- Kurulu Banana Studio.app'in imzası şu an ad-hoc (`flags=0x2(adhoc)`); kişisel kullanımda notarize zaten yapılmıyor. Yine de güncellemelerin (Sparkle) boyutu büyür.

**Seçenek B: ilk kullanımda Application Support'a indirmek (önerilen).**
- HeyGen'in kendi uygulaması bunu yapıyor: `runtime-packs.json` içinde sha256 ve boyutlarla sabitlenmiş paketler, `~/Library/Application Support/HyperFrames/runtimes/` altına iniyor. Chrome için `hyperframes browser ensure` komutu `~/.cache/hyperframes/chrome` altına indiriyor.
- Bizim karşılığımız:
  - `~/Library/Application Support/Banana Studio/tools/hyperframes/` altına `npm install --ignore-scripts hyperframes@<sabit sürüm>` (yaklaşık 31 MB indirme). `@img`/sharp gerekmiyorsa `--omit=optional` ile 27 MB daha az olur; CLI'ın sharp olmadan çalıştığı **doğrulanmadı**.
  - Chrome için `hyperframes browser ensure` (yaklaşık 87 MB indirme) ya da `HYPERFRAMES_BROWSER_PATH` ile sistemdeki Google Chrome.
  - ffmpeg için Homebrew (yalnız kişisel Mac) ya da statik bir derleme. Statik ffmpeg'i bizim dağıtmamız durumunda GPL-3 yükümlülükleri doğar. Repo public olduğu için ikiliyi commit'lemek yerine ilk kullanımda indirmek daha temiz.
- `.app` boyutu ve imza işi değişmez. HeyGen'in indirdiği Chrome dosyasında macOS karantina xattr'ı yok. Bizim indirmemizde de olmaması beklenir, ama bu **doğrulanmadı**. İnen dosyalar indirildikten sonra hash ile doğrulanmalı.

**Çocuk süreç ortamı (öneri):**
```
HYPERFRAMES_NO_TELEMETRY=1  DO_NOT_TRACK=1
HYPERFRAMES_NO_UPDATE_CHECK=1  HYPERFRAMES_SKIP_SKILLS=1
HYPERFRAMES_NO_OPTIONAL_INSTALL=sharp,onnxruntime-node
HYPERFRAMES_BROWSER_PATH=<chrome-headless-shell>
HYPERFRAMES_FFMPEG_PATH=<ffmpeg>  HYPERFRAMES_FFPROBE_PATH=<ffprobe>
```
Komut, Banana'nın `runtime/node`'u ile `<tools>/node_modules/hyperframes/bin/hyperframes.mjs render ... --quality high --sdr` olur. Kurulu HyperFrames.app'in runtime klasörlerine bağlanılmamalı: sürümü dışarıdan değişiyor ve sarmalayıcısı kullanım bildirimi gönderiyor.

### 2.5 Mac uygulamasında olup bizde olmayan özellikler

| Özellik | Açık kaynakta hazır mı | Bizim için |
|---|---|---|
| Zaman çizelgesi (sürükleme, boyutlandırma, izler, ses dalga formu) | **Evet**, `@hyperframes/studio` / `hyperframes preview` | Studio'yu bir WKWebView penceresinde açmak yeterli (test edildi). |
| Canlı önizleme ve oynatıcı | **Evet**, `@hyperframes/player` | Content Factory panelinde `<hyperframes-player>` (CSP ve runtime ayarı gerekli). |
| Kod editörü, inspector, Layers/Design/Variables/Renders/Blur panelleri, Capture | **Evet**, Studio içinde | Hazır. |
| Blok kataloğu (Catalog sekmesi, yaklaşık 450 blok, shader geçişleri) | **Evet**, Studio'da Catalog sekmesi ve `hyperframes add`/`catalog` | Hazır; katalog içeriğinin ağdan gelip gelmediği **doğrulanmadı**. |
| Lint, check, `--json` raporu | **Evet**, CLI | Ajan döngüsünde doğrulama adımı olarak kullanılır. |
| Transkripsiyon (kelime zamanlı) ve yerel TTS | **Evet**, CLI `transcribe` (Whisper/Parakeet/sherpa) ve `tts` | Model ilk kullanımda iniyor; Türkçe denenmedi. |
| Değişken ve toplu render (`--variables`, `--batch`) | **Evet**, CLI | Seri üretimde işe yarar. |
| Dışa aktarma (Export) | **Evet**, Studio'nun Export düğmesi ve CLI `render` | Kalite ayarını biz seçeriz (S1). |
| Sohbetle düzenleyen ajan (Framey; Claude Code/Codex/dsh/grok seçimi, `harnessCatalog.mjs`) | **Hayır**, uygulamaya özgü. Açık kaynak Studio'da yalnız "Describe a change to the agent ⌘K" ipucu ve "Open in desktop app" yönlendirmesi var. | Kendimiz yazacağız. Claude CLI'ı zaten `runClaudeCli` ile çalıştırıyoruz. `hyperframes preview --selection --json` / `--context` ile Studio'da seçili öğe ajana verilebilir. Ajan HTML'i düzenler, `check` çalıştırır, Studio dosyayı yeniden yükler. Düğmenin masaüstü uygulaması olmadan ne yaptığı **doğrulanmadı**. |
| HeyGen avatar, lipsync, TTS sesleri, voice clone, müzik, SFX, bulut render | **Hayır**, kapalı ve ücretli (HeyGen API) | Gerek yok: video Wiro'dan, ses ve TTS Wiro ya da yerel kaynaktan gelecek. |
| Kokoro yerel ses, ses ayrıştırma (sherpa/onnx) | Kısmen (CLI `tts` var; ses ayrıştırma uygulamaya özgü) | Gerekirse sonra. |
| Podcast akışı, ses seviyeleme, kamera düzleştirme | Hayır, uygulamaya özgü | Seviyelemeyi tek bir ffmpeg `loudnorm` adımıyla kendimiz yaparız. |
| Brand kit, onboarding/lessons, moments, MCP sunucusu, bilgisayar kontrolü (`hyperframes-driver`) | Hayır | Gerek yok. |
| Bellek ve diske göre worker sayısı, takılma izleyicisi, diskte yer yoksa yeniden deneme, iptal ve süreç grubu kapatma | Hayır, uygulamanın kendi kodu (`renderPrep.mjs`, `renderStall.mjs`, `render.mjs`) | Bizim `compose.mjs` adımında küçük bir sürümünü yazacağız: `--workers` sınırı, zaman aşımı, SIGTERM→SIGKILL ve `--json` hata zarfı. |

### 2.6 S2 sonucu ve önerilen mimari

- **Oynatıcı gömülür.** Content Factory panelinde `<hyperframes-player>` kullanılır. Kompozisyon, Banana'nın yerel sunucusundan ayrı CSP'li bir yolla servis edilir, runtime ve yazı tipleri yerelde durur.
- **Editör gömülür ama ayrı süreç olarak.** "Montajı düzenle" düğmesi, `hyperframes preview --no-open --port <rastgele>` komutunu başlatır ve Swift tarafında ikinci bir `WKWebView` penceresinde `http://127.0.0.1:<port>` adresini açar. Böylece Banana'nın CSP'sine ve upstream dosyalarına dokunulmaz. Pencere kapanınca sunucu durdurulur.
- **Render çocuk süreç.** 05'teki karar geçerli: sabit sürümlü npm CLI, Banana'nın Node 24'ü, ilk kullanımda indirilen Chrome ve ffmpeg. Önerilen kalite ayarı `--quality high --sdr`; 4K'da `--gpu` yok.
- **Kendimiz yazacağımız tek büyük parça ajan sohbeti.** Claude CLI ile "seçili öğeyi şöyle değiştir" döngüsünü kuracağız. Seçim bilgisi `--selection`/`--context` ile alınır, düzenleme dosyaya yazılır, `check` ile doğrulanır.

## Doğrulanmayanlar

- 30 sn'lik, video klipli gerçek bir render'ın süresi ve kalitesi.
- WKWebView oynatıcısında GSAP zaman çizelgeli ve `<video>` klipli kompozisyonlar.
- Uygulamada yerel dışa aktarma için HeyGen girişinin gerekip gerekmediği; dışa aktarma penceresinin varsayılanlarının arayüzde gözlenmesi.
- Render'lar arasındaki rastgele sapmanın nedeni ve `--no-browser-gpu` / `--docker` ile sapmanın giderilmesi.
- Chrome'u `.app` içinde notarize edilmiş olarak dağıtmak.
- `desktop-podcast` bayrağının Efe'nin uygulamasında açık olup olmadığı (ses seviyeleme).
- Studio'daki "Describe a change to the agent" düğmesinin masaüstü uygulaması olmadan ne yaptığı.
- Preview sunucusunun yazma uçlarının başka bir siteden kötüye kullanılabilirliği.
- CLI'ın `sharp` olmadan tam çalışması; Catalog içeriğinin çevrimdışı gelmesi; Türkçe `transcribe`.
- Render'ın her seferinde Google Fonts'a gidip gitmediği ve ağ yokken çalışıp çalışmadığı.
- Ses kodlamaları arasındaki farkın duyulup duyulmadığı.

## Kanıt dosyaları

- Açılmış uygulama: `/tmp/hf-quality/asar/` (`main/render.mjs`, `main/renderPrep.mjs`, `main/hyperframesInit.mjs`, `main/ffmpegBinaries.mjs`, `main/podcast/exportLoudness.mjs`, `node_modules/@app/studio-contracts/src/exportRequest.mjs`, `.../frameRate.mjs`, `.../cloudRenderPricing.mjs`, `.../harnessCatalog.mjs`, `node_modules/@app/agent-runtime/src/cloud/cloudRender.mjs`).
- CLI kodu: `/tmp/hyperframes-smoke/node_modules/hyperframes/dist/chunk-M2F6VGCP.js` (`ENCODER_PRESETS`, `buildVideoToolboxRateControlArgs`, ses mux'u), `dist/render-SR5RISLU.js` (`QUALITY_ALIASES`). Gömülü karşılıkları `~/Library/Application Support/HyperFrames/runtimes/cli-darwin-arm64-*/node_modules/hyperframes/dist/` altında; karşılaştırmada "SAME" çıktı.
- Test projesi ve çıktılar: `/tmp/hf-quality/proj/`, `/tmp/hf-quality/out/*.mp4` ve `*.log`, `/tmp/hf-quality/run.sh`.
- WebKit testleri: `/tmp/hf-quality/wkswift/wk*.swift`, `/tmp/hf-quality/wk/wk_t2.png`, `studio_wk_onscreen.png`, `studio_pwwebkit.png`, `studio_chrome.png`, `/tmp/hf-quality/pw/*.mjs`.
- Boyut ölçümü: `/tmp/hf-quality/sz_nm.tgz`, `sz_chrome.tgz`.
