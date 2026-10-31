# Content Factory: HyperFrames montaj motoru olarak

Tarih: 2026-10-30. Kapsam: Content Factory hattının "kompozit/export" adımı için HyperFrames'in değerlendirilmesi. Repoda kod değişmedi; smoke test yalnız `/tmp/hyperframes-smoke` içinde yapıldı.

## Kısa karar

**Uygun.** HyperFrames, istenen adımı (klip sıralama/kırpma, geçiş, büyük hook metni, kelime zamanlı altyazı, flaş efekti, müzik/SFX miksi, H.264/AAC MP4) tek bir HTML kompozisyonu ve tek CLI komutuyla karşılıyor. Apache-2.0 lisanslı, hesap ya da ödeme istemiyor ve ajanla sürülecek şekilde tasarlanmış. Bu Mac'te 3 sn'lik 1080x1920 test render'ı 7,6 sn sürdü ve sorunsuz çıktı verdi. Önerilen entegrasyon: `desktop/server` içinden **sürümü sabitlenmiş CLI'ı çocuk süreç olarak çalıştırmak**. esbuild paketine gömülmemeli.

## 1. Ne, kim, lisans, olgunluk

- **Ne:** HTML, CSS, medya ve seek edilebilir animasyonları deterministik MP4'e çeviren açık kaynak bir çerçeve. Sloganı "Write HTML. Render video. Built for agents." Yanında ayrıca bir masaüstü "Studio" editörü var (hyperframes.studio); bizim ihtiyacımız olan kısım açık kaynak CLI ve render çekirdeği.
- **Kim:** HeyGen (`github.com/heygen-com/hyperframes`).
- **Lisans:** Apache-2.0 (repodaki `LICENSE` ve npm `license` alanı). Ticari kısıtı yok; kişisel kullanım da ticari kullanım da serbest. Remotion'daki şirket lisansı meselesi burada yok.
- **Olgunluk:** Repo 2026-03-10'da açılmış. 75,7 bin yıldız, 6,9 bin fork, 121 katkıcı ve 214 açık issue var; son push 2026-10-30. npm'deki son sürüm `0.8.221` (2026-10-30). Çok hızlı ama hâlâ 0.x bir sürüm serisi; neredeyse her gün yeni sürüm çıkıyor. **Sürümü sabitlemek şart.**
- **Telemetri:** Varsayılan olarak açık. Komut adlarını ve render performansını toplar, proje adı ya da içerik göndermez. `HYPERFRAMES_NO_TELEMETRY=1` veya `DO_NOT_TRACK=1` ile kapanır. Bizim çocuk sürecimizde her zaman kapalı olmalı.

## 2. Nasıl çalışıyor

- **Kompozisyon biçimi:** Düz bir HTML dosyası (`index.html`). Kök elemanda `data-composition-id`, `data-width/height` ve `data-duration` bulunur. Zamanlanan her eleman `class="clip"` alır ve `data-start`, `data-duration`, `data-track-index` taşır. Zaman çizelgesine `<video>`, `<img>`, `<audio>` ve iç içe kompozisyonlar girebilir. Kırpma için `data-media-start` ve `data-playback-start`, hız için `data-playback-rate` kullanılır; müzik döngüsü için `<audio loop>` yeterli. Animasyon GSAP, Anime.js, CSS/WAAPI veya Lottie ile yazılır; GSAP zaman çizelgesi `window.__timelines[id]` altına kaydedilir. `data-composition-variables` ile tanımlanan değişkenler CLI'da `--variables`/`--variables-file` ile ezilebilir; `--batch` her satır için ayrı bir video üretir.
- **Render motoru:** puppeteer-core ile headless Chrome kare kare seek edilir, ekran görüntüsü alınır ve FFmpeg ile kodlanır. Ses de FFmpeg ile miks edilir. Çıktı biçimleri: mp4 (varsayılan kalite `looks`, CRF 16), webm/mov (alfa kanallı), gif, png-sequence ve hls. `--docker` bayrağı tam deterministik çıktı verir.
- **Arayüzler:** `hyperframes` CLI'ı (`init`, `check`, `preview`, `render`, `transcribe`, `browser`, `add`, `catalog`…) etkileşimsiz çalışır: eksik bir bayrak soru sormak yerine hata verir. Node içinden çağırmak için `@hyperframes/producer` (`createRenderJob` + `executeRenderJob`, ilerleme callback'i ile), düzenleme için `@hyperframes/sdk` da var.
- **Ajanlar için:** Claude Code eklentisi ve skill'leri var (`/hyperframes`, `/hyperframes-cli`, `/hyperframes-registry`, `/media-use`). `check` komutu lint, çalışma zamanı, yerleşim, kontrast ve ses kontrollerini yapıp JSON rapor yazıyor; bu, ajan döngüsündeki "doğrula" adımı için çok elverişli. Smoke testte timeline kaydının eksik olduğunu ve 0. karenin boş kaldığını kendisi yakaladı.
- **Hazır parçalar:** Yaklaşık 450 blok içeren bir kayıt (geçişler, overlay'ler, kinetik tipografi, altyazılar, kamera hareketleri) ve shader geçişleri paketi var. Ses tarafında: Kokoro yerel TTS, yerel Whisper/Parakeet ile kelime zamanlı transkripsiyon (`transcribe`; `.srt`/`.vtt` içe aktarma da destekleniyor), hazır bir SFX seti ve ses analizi (voice/music/sfx tahmini, anlatım altında müziği kısma). HeyGen anahtarı yalnız isteğe bağlı ücretli sesler için gerekiyor.

## 3. macOS gereksinimleri ve hız

- Node 22 veya üstü (bizim gömülü Node 24 uygun), FFmpeg (bu Mac'te `/opt/homebrew/bin/ffmpeg` hazır) ve bir Chrome. Chrome için `hyperframes browser ensure`, `~/.cache/hyperframes` altına chrome-headless-shell indiriyor. `HYPERFRAMES_BROWSER_PATH` ile sistemdeki Google Chrome da kullanılabiliyor; smoke testte bu yol kullanıldı ve indirme yapılmadı.
- GPU zorunlu değil. `--browser-gpu` otomatik algılıyor, yoksa SwiftShader'a düşüyor.
- Kurulum: `npm install hyperframes`, yaklaşık 115 MB `node_modules`. Paketin kendi install script'i yok; bağımlılıklarda yalnız esbuild'in standart `postinstall`'u var (`prepare` script'leri registry kurulumunda çalışmıyor).
- Hız (ölçülen, Apple M5 Pro): 3 sn, 30 fps, 1080x1920 için `render` toplam **7,56 sn** sürdü (süreç başlangıcı dahil). 30 sn'lik, video klipli bir kısa için kabaca 1-3 dakika beklenebilir; bu bir tahmin, ölçülmedi. Uzun render'larda `--workers` ve disk kullanımı uyarıları dokümanda var.

## 4. Banana Studio'ya entegrasyon

`03-kod-haritasi.md` içindeki "Kompozit/altyazı" kararı için üçüncü bir seçenek: (c) HyperFrames.

**Önerilen yol: CLI'ı çocuk süreç olarak çalıştırmak.**

1. `desktop/server/contentFactory/steps/compose.mjs`: Plan JSON'unu (sahneler, klip yolları, süreler, hook metni, kelime zamanları, SFX işaretleri) **kendi şablonumuzla** deterministik bir `index.html`'e çevirir. Bunu Claude'a serbest HTML yazdırmak yerine yapmamızın nedeni tekrarlanabilirlik ve test edilebilirlik. Proje klasörü `workspace.upload('content-factory/<run>/…')` alanında açılır; klipler ve ses dosyaları `assets/` altına kopyalanır.
2. `hyperframes check --json` ile doğrulanır; hata varsa (isteğe bağlı) Claude CLI'a düzeltme yaptırılır. Ardından `hyperframes render -o <run>/final.mp4 --quality high` çalıştırılır. Bunun için `runClaudeCli` ile aynı desende bir `spawnImpl` enjeksiyonu kullanılır; böylece testlerde sahte süreç verilebilir.
3. Ortam değişkenleri: `HYPERFRAMES_NO_TELEMETRY=1`, `DO_NOT_TRACK=1`, `HYPERFRAMES_BROWSER_PATH` (sistem Chrome'u) ve `PATH`'e Homebrew. Süreç uzun sürdüğü için iş, `jobLoop` desenine benzeyen kalıcı bir adım olmalı: render bir kez başlatılır, çıktı dosyası varsa tekrar çalıştırılmaz.
4. **Neyi paketleyelim:** Hiçbirini. Bu yalnız kişisel Mac'te çalışacak, o yüzden Homebrew ffmpeg ve sistem Chrome'una güvenmek kabul edilebilir. CLI, `~/Library/Application Support/Banana Studio/tools/hyperframes` altına **sabit sürümle** (`hyperframes@0.8.221`) `npm install` ile bir kez kurulur; uygulama da `node_modules/.bin/hyperframes`'i gömülü Node 24 ile çalıştırır. Her seferinde `npx hyperframes@latest` kullanmak çok hızlı değişen bir 0.x sürümde kırılma riski taşıdığı için önerilmez.
5. **Kütüphane olarak kullanmak** (`@hyperframes/producer`) mümkün, ama puppeteer'ı, fontları ve runtime varlıklarını esbuild ile tek `server.mjs`'e gömmek zahmetli olur ve upstream merge yüzeyini büyütür. Süreç sınırı ayrıca bir çökme ya da bellek sorununu sunucudan izole eder.
6. **Altyazı zamanlaması:** TTS adımı kelime zamanlarını veriyorsa doğrudan onlar kullanılır; vermiyorsa `hyperframes transcribe voice.mp3 --language tr` (Whisper; Türkçe için çok dilli model, `small` veya `medium`) çalıştırılır. Whisper modeli ilk kullanımda indirilir; bu test edilmedi.
7. **Anime düello kısası için parçalar:** Klipler `<video class="clip">` ile dizilir ve kırpılır; geçişler ve flaşlar kayıttaki geçiş/shader blokları veya bir GSAP beyaz flaş katmanıyla yapılır; büyük hook metni ve vurgulu kelimeli altyazı rayı kinetik tipografi bloklarıyla; müzik `<audio loop>` ile, SFX'ler zamanlanmış `<audio>` elemanlarıyla. Çıktı H.264 olarak alınır (yuv420p doğrulandı).

## 5. Smoke testin sonucu

- Klasör: `/tmp/hyperframes-smoke` (global kurulum, sudo ya da profil değişikliği yapılmadı; `HOME` geçici olarak `/tmp/hyperframes-smoke/home` yapıldı, telemetri kapalıydı).
- Kurulum: `npm install --ignore-scripts hyperframes@0.8.221` (önce bağımlılıkların install script'leri incelendi; yalnız esbuild `postinstall` vardı, darwin-arm64 ikilisi zaten yüklüydü).
- Kompozisyon: tek renkli arka plan `div` + "DÜELLO" metni (CSS "punch" animasyonu), `data-no-timeline`. İlk `check`, timeline kaydı eksik olduğu için hata verdi; `data-no-timeline` eklenince geçti (yalnız "0. kare boş" uyarısı kaldı).
- Komut: `HYPERFRAMES_BROWSER_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ../node_modules/.bin/hyperframes render --output /tmp/hyperframes-smoke/out.mp4 --quiet`
- Süre: real 7,56 sn. Çıktı: `/tmp/hyperframes-smoke/out.mp4` (71 KB), `ffprobe`: h264, 1080x1920, yuv420p, 30 fps, 3,000 sn. 1,5 sn'deki kare görsel olarak doğrulandı; Türkçe "Ü" doğru çıktı.
- **Test edilmeyenler:** Video klip gömme, ses/AAC miksi, geçiş blokları, `transcribe` ve 30 sn'lik gerçek render süresi. Bir sonraki adım olarak gerçek Wiro klipleri ve bir ses dosyasıyla 30 sn'lik bir prototip render'ı önerilir.

## 6. Alternatifler

**Remotion** de headless Chrome ve FFmpeg kullanıyor ve çok olgun, ama React/TSX projesi istiyor (HyperFrames'in kendi deneyinde yaklaşık 950 MB `node_modules`). Lisansı da belli büyüklüğün üstündeki şirketler için ücretli; kişisel kullanımda sorun değil, yine de ağır. **Revideo** (Motion Canvas'ın render odaklı fork'u) MIT lisanslı ve programatik, ama topluluğu küçük, gelişmesi yavaş. **Motion Canvas** editör odaklı bir animasyon aracı, otomatik bir boru hattı için uygun değil. **Düz ffmpeg** (concat + xfade + drawtext/ASS altyazı + amix) hiç bağımlılık getirmez ve en hızlısı; ama kinetik hook metni, vurgulu kelime altyazıları ve flaş/darbe efektleri filtre grafikleriyle yazıldığında çabuk kırılgan ve okunmaz hâle geliyor. HyperFrames'in avantajı: Claude'un iyi yazdığı HTML/CSS, hazır altyazı ve geçiş blokları, `check` ile kendini doğrulayan bir ajan döngüsü ve izin verici bir lisans. Dezavantajları: genç ve hızlı değişen bir 0.x sürüm, Chrome bağımlılığı ve varsayılan olarak açık telemetri. Sonuç: montaj için HyperFrames, son dokunuşlar (loudness normalizasyonu, gerekirse yeniden kodlama) için düz ffmpeg.

## Kaynaklar

- https://hyperframes.studio/
- https://github.com/heygen-com/hyperframes (README, `LICENSE`, `docs/`; incelenen commit `44ee07a`, 2026-10-30)
- https://www.npmjs.com/package/hyperframes (0.8.221, Apache-2.0, `engines.node >=22`)
- https://hyperframes.heygen.com/introduction
- https://hyperframes.heygen.com/concepts/compositions
- https://hyperframes.heygen.com/packages/cli (render, transcribe, browser, telemetry)
- https://hyperframes.heygen.com/packages/producer
- https://hyperframes.heygen.com/guides/voice-and-audio
- https://hyperframes.heygen.com/guides/captions-and-recuts
- https://hyperframes.heygen.com/guides/hyperframes-vs-remotion

## Kurulan uygulama (2026-10-30)

1. **Kurulum:** `/Applications/HyperFrames.app` (HyperFrames Studio). Bundle id `dev.hyperframes.desktop`, sürüm 0.1.0 (build b565). Electron + Squirrel, 323 MB. İmza: Developer ID Application: HeyGen Technology Inc. (2VW993BDT8), notarize edilmiş. URL şemaları: `hyperframes-signin`, `hyperframes-open`. Ayrı bir "HeyGen" uygulaması yok.
2. **CLI:** `hyperframes` PATH'te yok. Uygulama kendi sarmalayıcısını kuruyor: `~/Library/Application Support/HyperFrames/agent-cli/bin/hyperframes`. Bu sarmalayıcı, uygulamanın node'u ile `runtimes/cli-darwin-arm64-*/node_modules/hyperframes`'i bir `feedbackGuard.mjs` üzerinden çalıştırıyor ve kullanımı `127.0.0.1:62400/api/usage/sharing` adresine bildiriyor. Gömülü CLI **0.8.219**; bizim test ettiğimiz npm sürümü 0.8.221, app config'teki `latestVersion` da 0.8.221. Uygulamanın kendi ffmpeg/ffprobe'u var (`runtimes/ffmpeg-darwin-arm64-*`). chrome-headless-shell `mac_arm-152.0.7977.30` olarak `~/.cache/hyperframes/chrome` altına indirilmiş. Bunlara ek olarak `~/.hyperframes/` (config, cache) ve node, sharp, onnx/sherpa runtime'ları da kurulmuş. Bundle'da vendored skill'ler var: hyperframes-cli, studio, remotion-to-hyperframes ve diğerleri.
3. **MCP / Claude:** Uygulamada gömülü bir MCP sunucusu var (MCP SDK kodu ve `Application Support/HyperFrames/mcp.json`; token alanı var, değeri okunmadı). `harness.json` içinde `engine: "claude"` yazıyor, yani uygulama ajan olarak yerel Claude'u kullanıyor. `~/.claude/settings.json`'da hyperframes/heygen kaydı yok. Kullanıcı düzeyindeki Claude MCP config dosyası guard yüzünden kontrol edilemedi. Doküman yalnız Claude.ai/ChatGPT için bir MCP rehberine bağlantı veriyor; Claude Code entegrasyonunu belgelemiyor.
4. **Yerel klasör ve hesap:** Doküman projelerin "içe aktarıldıkları klasörde" kalabildiğini ve her birinin normal bir HyperFrames projesi olduğunu söylüyor. Yani pipeline'ın ürettiği klasörü içe aktarıp gözden geçirmek mümkün görünüyor; `index.html` açıkça anılmıyor. Doküman ayrıca "Ücretsiz HeyGen hesabıyla giriş" diyor. İlk tıklamada giriş isteniyor ama "Not now" ile ertelenebiliyor. Girişsiz yerel kullanımın tam mümkün olup olmadığı yazmıyor; denenmedi.
5. **Telemetri:** Açık. `~/.hyperframes/config.json` içinde `telemetryEnabled: true` ve bir anonymousId var. Bundle'da PostHog ve Datadog RUM izleri var (`dd_logs`, `rum`, `diagnostic-uploads`). Kodda `HYPERFRAMES_NO_TELEMETRY` env değişkeni geçiyor ama dokümanda opt-out anlatılmıyor; doküman yalnızca bir bildirim gösterildiğini söylüyor.

**Sonuç:** Pipeline'da Studio'nun gömülü CLI'ına bağlanma. Sunucu, sabitlenmiş npm `hyperframes@0.8.221` ile çalışmaya devam etsin ve çocuk süreçte `HYPERFRAMES_NO_TELEMETRY=1` ayarlansın. Studio yalnız inceleme aracı olarak kalsın; 0.8.219 ile 0.8.221 arasındaki sürüm farkı ilk içe aktarmada kontrol edilmeli.
