# 12 · Montaj (adım 6) ve Bitti (adım 7)

Bu belge Content Factory'nin son iki adımını anlatır: hafif zaman çizelgesi, yerel HyperFrames render'ı, Studio'ya devir, metin eleştirmeni ve bitmiş bölümün galeriye kaydı. Üretim çekirdeği (11) ve HyperFrames modülü (05, 07) üzerine kuruludur; yeni bir sağlayıcı entegrasyonu yoktur.

## Dosyalar

| Yer | İş |
|---|---|
| `src/lib/contentFactory/montage.ts` | Düzenleme biçimi, sınırlar, `sanitizeMontageEdits` (panel ve sunucu aynı kuralı kullanır), görünüm tipleri |
| `desktop/server/contentFactory/montage/timeline.mjs` | Plan + düzenlemeler → HyperFrames zaman çizelgesi (`buildMontageTimeline`), eleştirmen için metin özet (`describeMontage`) |
| `desktop/server/contentFactory/montage/media.mjs` | Seçili kare ve klipleri montaj klasörüne kopyalar; eksik kareye yer tutucu |
| `desktop/server/contentFactory/montage/store.mjs` | Proje kaydındaki `montage` alanı, revizyonlu kayıt, adım ilerletme |
| `desktop/server/contentFactory/montage/service.mjs` | `/api/content-factory-montage` uç noktası: render işleri, Studio, eleştirmen, Bitti eylemleri |
| `src/services/contentFactoryMontageService.ts`, `src/components/contentFactory/useMontage.ts` | İstemci |
| `MontageStep.tsx`, `DoneStep.tsx`, `MontagePreview.tsx` | Ekranlar ve kalıcı önizleme |

Disk düzeni (uygulama veri klasörü içinde): `content-factory/montage/<projectId>/{media,preview,timeline,studio,export,renders}`.

## Montaj

- **Hafif zaman çizelgesi:** sahne sırası (oklar), süre (0,3–15 sn), video sahnede klip başı kırpması (klip süresi `max(4, round(plan süresi))`, video adaptörüyle aynı), durağan sahnede hareket hazır ayarı (klipte yalnız video ile çalışanlar listelenir), kesme başına gelen geçiş, ekran yazısı ve altyazı metni + konumu, yazı/altyazı anahtarları, parça seviyeleri (seslendirme, müzik, efekt).
- Her değişiklik panelde hemen görünür, 450 ms sonra revizyonla kaydedilir (eski revizyon 409 alır, son hâl yüklenir). Kayıt sonrası önizleme yeniden kurulur (`preview` eylemi, yer tutucular ve sahne etiketleriyle).
- **Ses:** uygulamada ses üretim yolu yok; seviyeler kaydedilir ve parça geldiğinde uygulanır. Kaydırıcının altında nedeni yazar.
- **Render:** `renderProject` (hyperframes/render.mjs), mp4, `--sdr`, `gpu: false` (4K'da da GPU yok). Son render `quality: high` ve eksik kare varken başlamaz (neden Kareler'e bağlanır); taslak render `quality: draft` ve yer tutucu kullanabilir. İlerleme `@hf-progress` satırlarından gelir, "Durdur" süreç grubunu öldürür, yarım dosya kalmaz. Aynı anda tek render. Çalışma ortamı eksikse 409 `runtime_missing` ve kurulum kartı (onaylı kurulum, boyutlarıyla).
- **HyperFrames Studio:** "Studio'da aç" kompozisyonun `studio/` kopyasını bir kez oluşturur ve `studioOpenCommand` ile (`/usr/bin/open -b dev.hyperframes.desktop <klasör>`) açar. Studio kurulu değilse düğmenin altındaki neden indirme sayfasına bağlantıdır.
  - **Geri okuma:** Studio dosyayı yerinde düzenler. Sunucu `index.html` özetini açılıştaki özetle karşılaştırır ve "Studio'da düzenlendi" gösterir; "Studio kopyasını render et" o kopyayı olduğu gibi render eder. Studio düzenlemesini hafif zaman çizelgesine geri çevirmek mümkün değil (serbest HTML), bu yüzden yapılmadı; ekranda yazar. "Kopyayı zaman çizelgesinden yeniden oluştur" rötuşu siler (onay ister).
- **Eleştirmen:** yalnız düğmeyle. Montaj metin olarak (sıra, süreler, hareket, geçiş, yazılar, ipuçları) `plan/providers.mjs` koşucularına gider. Claude ücretsizdir (abonelik). Gemini ücretlidir: düğmede tahmini tutar yazar, tıklayınca onay kutusu tahmini tekrar gösterir; sunucu yalnız aynı tahminle gelen isteği çalıştırır (`confirm_cost`). Tahmin: istem karakter/4 token + 4000 çıktı tokenı, Gemini 3.8 Flash liste fiyatı (authService.ts ile aynı), sente yukarı yuvarlanır. Kullanım `usage_logs`'a plan rotalarının yazdığı gibi yazılır (Claude 0, Gemini token fiyatıyla). Gemini metin çağrıları, plan adımındaki gibi, bütçe tavanına dahil değildir; onay kutusu bunu söyler.

## Bitti

- **Galeriye kaydet:** yalnız son render. MP4 `media/<kullanıcı>/content-factory/<projectId>/<renderId>.mp4` yoluna kopyalanır, `generations` tablosuna `type: video` satırı yazılır, klasör üretim çekirdeğinin `ensureEpisodeFolders` yardımcısıyla seri › bölüm klasörü olur. Kimlik `cf-final-<renderId>`; iki kez kaydetmek tek satır bırakır. Proje adımı `done` olur.
- **Özet:** süre, sahne, kare/klip sayısı, gerçek maliyet (üretim çekirdeğinin `budgetView` "harcanan" değeri) ve plan tahmini (görsel × (karakter + sahne) + klip × video sahnesi, kayıtlı Wiro fiyatı ya da tasarım tahmini, ≈ işaretli), fark, sağlayıcılar (plan modeli, Nano Banana 2.1 · Wiro, Seedance 2.5 · Wiro, HyperFrames 0.8.221).
- **Yeni bölüm (aynı seri):** konu sorulur (plandaki sonraki bölüm önerileri tıklanabilir). Aynı seride sonraki numarayla taslak açılır; kilitli karakter sayfaları seçili sürümleriyle, maliyeti 0 ve `carriedFrom` işaretiyle yeni bölümün üretimine taşınır. Planlayıcı zaten serinin karakterlerini (`seriesCharacters`) aynı kimliklerle kullanır, bu yüzden taşınan sayfalar kilitli sayılır ve yeniden ücretlendirilmez.
- **Bölümü çoğalt:** aynı seride yeni numara; plan, seçili karakter/kare/klip sonuçları (maliyet 0) ve montaj düzenlemeleri kopyalanır, render ve galeri kaydı kopyalanmaz.
- **Proje klasörünü dışa aktar:** `~/Downloads/Banana Studio/<seri #n>/` içine `video.mp4` (son render), `plan.json`, `montage.json` (düzenlemeler + zaman çizelgesi), `hyperframes/` (Studio'da açılır, CLI ile render edilir) ve `media/`; ardından Finder'da gösterilir.
- **Finder'da göster:** kaydedilmiş MP4 için `open -R`.

## Testler

`tests/content-factory-montage.test.mjs`: sahte render, sahte koşucular, sahte `open`; sağlayıcı çağrısı yok, geçici klasörler. Chrome (HyperFrames önbelleğinde) ve ffmpeg varsa üç sahnelik yer tutucu montajı gerçek CLI ile geçici bir HOME'da render eder; yoksa atlanır.

## Açık kalanlar

- Studio düzenlemeleri zaman çizelgesine geri okunmaz (yalnız Studio kopyası render edilir).
- Ses parçası yok; seviyeler kayıtlı ama etkisiz.
- Gerçek Wiro kareleri/klipleriyle uçtan uca render denenmedi (sahte dosyalar ve yer tutucularla denendi).
- Render ve eleştirmen işleri bellekte; uygulama kapanınca yarım iş unutulur (dosyalar kalır, yarım MP4 kalmaz).
