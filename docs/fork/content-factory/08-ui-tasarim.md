# Content Factory: arayüz tasarımı

Tarih: 2026-10-31. Kapsam: Content Factory'nin arayüzde nasıl görüneceği ve mevcut ekranlarda neyin değişeceği. Kod değişmedi, ücretli çağrı yapılmadı. Satır numaraları `efe/studio-upgrades` @ b63b69d'ye göre. Görsel taslak: [`08-ui-mockup.html`](08-ui-mockup.html).

İşaretler: **[D]** = kodda/dokümanda doğrulandı (dosya:satır ya da kaynak verildi). **[Ö]** = öneri ya da tasarım kararı. **doğrulanmadı** = denenmedi ya da kaynakta yok.

Kısa cevap: Banana Studio'nun bugünkü ekranlarının neredeyse hiçbiri değişmiyor. Üst çubuğa tek bir "Content Factory" düğmesi ekleniyor. Bu düğme, galerinin üstüne açılan tam ekran bir çalışma alanı açıyor. Bütün yeni ekranlar `src/components/contentFactory/` altında yeni dosyalar olarak yazılıyor. Mevcut dosyalarda yalnız `WorkspaceBar.tsx` (yaklaşık 3 satır) ve `App.tsx` (yaklaşık 8 satır) değişiyor. Bitmiş video, kareler ve klipler galeriye normal kayıt olarak, seri klasörünün içine düşüyor. Böylece galerinin klasör, önizleme, karşılaştırma, varyasyon ve zip özellikleri bedavaya geliyor.

---

## 1. Bugünkü arayüz

**Tek ekran, router yok [D].** `App.tsx:1721-1801` tek bir dikey düzen kuruyor:

1. **`WorkspaceBar`** (`WorkspaceBar.tsx:20-27`): ince üst çubuk. Solda "Banana Studio · Local workspace · This computer", sağda "AI settings" ve yerelde "Provider keys". AI settings, `<dialog>` içinde `TextModelSettings`, `ProviderRoutingSettings` ve `WiroModelSettings`'i açıyor (`:28-33`).
2. **`Gallery`** (`App.tsx:1732`): ekranın geri kalanını kaplayan, kaydırılabilir galeri. İç içe klasörler (`Folder {id,name,parentId}`, `types.ts:655-660`), klasör kartlarında küçük önizleme (`FolderPreview.tsx`), arama, yardım, paylaşım, klasör stil kilidi (`FolderStyleLockDialog`), detay görüntüleyici, gömülü video oynatıcı (`CustomVideoPlayer`, `Gallery.tsx:321`, dışa aktarılmıyor), varyasyon, düzenleme, kurtarma.
3. **`Controls`** (`App.tsx:1774`): altta, ortalanmış ve sabit (`fixed bottom-0 … max-w-[1400px]`, `Controls.tsx:1965`) prompt paneli. Görsel/video modu, referanslar, şablonlar, brainstorm, küçültülebilen "Generation bar" (`Controls.tsx:1858`).
4. **`HistoryPanel`** (`App.tsx:1793`): sağdan açılan geçmiş paneli.
5. Yalnız web'de `AdminPanel` (yerelde yok).

**Gezinme [D]:** Sayfa yok. "Gezinme" galeride klasörler arasında `currentFolderId` değiştirmek (`App.tsx:1735-1736`) ve modal/diyalog açmaktan ibaret. Diyaloglar yerel `<dialog>` + `showModal()` deseniyle yazılmış (`WorkspaceBar.tsx:13-18`, `FolderStyleLockDialog.tsx:9-17`).

**Görsel dil [D]:**

| Öğe | Değer | Kaynak |
|---|---|---|
| Tema | Yalnız koyu. `dark:` sınıfı yok, açık tema yok. | `index.html:17-20`, grep |
| Zemin | `#0d1117` (`gray-950`) | `tailwind.config.js:4`, `App.tsx:1721` |
| Panel / diyalog | `#161b22`, açılır menüler `#1c2128`, prompt paneli `#121821`/95 + blur | `WorkspaceBar.tsx:28`, `Controls.tsx:323`, `PromptComposerUI.tsx:5` |
| Çizgi | `border-white/[0.07]`, `border-gray-700/800`, `white/10` | `WorkspaceBar.tsx:20,28` |
| Vurgu | violet: `#8b5cf6` (500), `#7c3aed` (600), metin `#c4b5fd` (300) ve `#a78bfa` (400), zemin `violet-500/15` | sınıf sayımı (Controls/Gallery) |
| Ana eylem düğmesi | **lime** gradyan `#a3e635 → #bef264`, siyah yazı, kalın | `PromptComposerUI.tsx:14` |
| Durum | amber (uyarı), red-400 (hata), emerald/lime (bitti), cyan (video izleri) | sınıf sayımı |
| Metin | beyaz başlık, `gray-200/300` gövde, `gray-400/500` ikincil, `gray-600` pasif | sınıf sayımı |
| Yazı tipi | Tailwind `font-sans` = sistem yığını (Mac'te SF Pro). Özel font yüklenmiyor. Boyutlar küçük: `text-xs`, `text-[11px]`, `text-[10px]`. | `index.html`, `App.tsx:1721` |
| Köşe | `rounded-lg` 8 px (en sık), `rounded-xl` 12 px, `rounded-2xl` 16 px (diyalog), prompt paneli `1.6rem`, çipler `rounded-full` | sınıf sayımı, `Controls.tsx:1996` |
| İkonlar | `lucide-react` | `Gallery.tsx:9` |
| Katmanlar | Controls `z-[120]`, açılır menüler `z-[200]`, toast `fixed top-4 right-4 z-[200]` | `Controls.tsx:1858,1965`, `Toast.tsx:121` |

Content Factory bu dili aynen kullanıyor: yeni renk ya da font eklenmiyor. Tek yeni anlam, karakter renkleri (Poyraz turkuaz `#2FE6D8`, Lodos turuncu `#FF7A1A`); bunlar arayüz rengi değil, plan verisi.

---

## 2. Giriş noktası

**[Ö] Üst çubukta, "AI settings"in soluna bir düğme:** `🎬 Content Factory` (lucide `Clapperboard`). Yalnız `isLocalWorkspace()` iken görünür (`WorkspaceBar.tsx:11` zaten hesaplıyor). Devam eden bir çalışma varsa düğmenin yanında küçük bir rozet çıkar: "2/7" ya da onay bekliyorsa amber nokta.

**Neden burası:** Bugün "mod" kavramı yalnız Controls içinde (görsel/video). Content Factory çok adımlı bir iş akışı olduğu için alttaki tek satırlık prompt paneline sığmıyor. Galeriye düğme koymak `Gallery.tsx`'e (3.501 satır, upstream'in en sık değişen dosyası) dokunmak demek. Üst çubuk hem görünür hem de dosya küçük.

**Açılış biçimi [Ö]:** `WorkspaceBar`'ın altında, galerinin üstüne binen tam alan bir katman (`absolute inset-x-0 top-[çubuk] bottom-0 z-[130]`, zemin `#0d1117`). Galeri arkada bağlı kalıyor, böylece kaydırma ve klasör durumu kaybolmuyor. `z-[130]` Controls'ün (`z-[120]`) üstünde, toast'ların (`z-[200]`) altında; bildirimler görünmeye devam ediyor. Kapatınca (`Esc` ya da "← Galeriye dön") olduğu gibi galeriye dönülüyor. Çalışma sunucuda sürdüğü için katmanı kapatmak işi durdurmuyor.

Alternatif (önerilmez): `factoryOpen` iken Gallery/Controls'ü hiç render etmemek. Daha temiz görünür ama galeri durumunu sıfırlar ve `App.tsx`'te daha çok satır değişir.

---

## 3. Ekran akışı

Katmanın iskeleti bütün adımlarda aynı:

```
┌ Üst satır: ← Galeri · "Boğaz Düellosu #1" · çalışma seçici ▾ · ⋯ ────────────┐
│ Adım çubuğu: 1 Kurulum › 2 Plan › 3 Kareler › 4 Video › 5 Ses › 6 Montaj › 7 Bitti │
├──────────────────────────────────────────────┬──────────────────────────────┤
│ Adımın içeriği (kaydırılır)                  │ Sağ sütun (yapışkan):        │
│                                              │ • Maliyet göstergesi          │
│                                              │ • Sıradaki onay              │
│                                              │ • Seri klasörü kısayolu       │
└──────────────────────────────────────────────┴──────────────────────────────┘
```

Dar pencerede (`< 1024px`) sağ sütun içeriğin altına iniyor. Adım çubuğundaki her adım tıklanabilir, ama yalnız tamamlanmış ya da şu anki adıma gidilebilir. İleriye atlamak, önceki adımın onayını gerektirir.

### (a) Kurulum: stil + konu + süre

- **Stil kartları:** Format kartlarından (`src/lib/contentFactory/styles/*.json`, bkz. `03-kod-haritasi.md` §4) gelen yatay kart sırası. Kartta: başlık ("Boğaz Düellosu"), `description`'daki üç ifade, `9:16 · 30 sn · 12 sahne · 140 BPM` ve CSS gradyanlı bir kapak (`thumbnail` boş olduğu için). İlk sürümde tek kart var. Yanında "Reel'den stil çıkar" kartı soluk ve "yakında" etiketli duruyor.
- **Konu:** çok satırlı alan (`PROMPT_INPUT_CLASS` görünümü). Örnek: "Poyraz (Avrupa, rüzgâr) vs Lodos (Asya, ateş), 15 Temmuz Şehitler Köprüsü'nde gün batımı düellosu."
- **Süre:** segmentli seçim `15 · 30 · 45 · 60 sn`. Varsayılan, format kartının `totalSeconds` değeri (30). Sahne sayısı tahmini canlı gösterilir ("≈ 12 sahne").
- **Ayarlar (katlanır):** dil (`tr`), video sahne sayısı (`3` / `4`), görsel modeli (Controls'teki varsayılan), seri klasörü (`Yeni: "Boğaz Düellosu"` ya da mevcut klasör).
- **Eylem:** lime düğme **"Planı oluştur"** + altında "Ücretsiz · Claude aboneliği (yerel CLI)". Bu adımda ücretli çağrı yok; maliyet göstergesi yalnız tahmini toplamı gösterir.

### (b) Plan inceleme

- **Üst bilgi:** düzenlenebilir başlık ve `hookText` ("AVRUPA mı ASYA mı?"; 40 karakter sayacı). Altında karakter çipleri: `POYRAZ · RÜZGÂR` (turkuaz nokta), `LODOS · ATEŞ` (turuncu), `??? · gizem` (mor).
- **Süre şeridi:** 30 saniyelik yatay bir çubuk; 12 sahne, süreleriyle orantılı bloklar. Video sahneleri cyan çerçeveli, drop anları (9,0 ve 18,0 sn) ince çizgiyle işaretli. Bir bloğa tıklamak listede o sahneye kaydırır.
- **Sahne listesi:** her satırda sıra no, süre (adım 0,1 sn), tür rozeti (`VİDEO` cyan ya da `DURAĞAN · ken-burns-in` gri), ekran yazısı, seslendirme repliği, bölge ve landmark etiketleri. Satır açılınca: `imagePrompt`, varsa `videoPrompt`, `motionIfStill` seçici, SFX çipleri, referans karakterler.
- **Satır eylemleri:** metni yerinde düzenle · "Bu sahneyi yeniden yaz" (Claude'a tek sahnelik istek, isteğe bağlı not ile) · video ↔ durağan değiştir · yukarı/aşağı taşı · sil/çoğalt.
- **Doğrulama bandı** (06 §3'teki kurallar, canlı): `Toplam 30,0 / 30 sn ✓` · `Video sahne 3 (3–4) ✓` · `Her sahnede landmark ✓` · `Replikler süreye sığıyor ✓ / s07 uzun ⚠`. Kırmızı bir madde varsa "Onayla" kapalıdır.
- **Alt eylemler:** "Yeniden planla" (bütün planı, isteğe bağlı bir notla, ör. "daha az konuşma") · "Taslak olarak kaydet" · lime **"Planı onayla → Karakterler"**. Plan sürümleri saklanır; "Önceki plan ▾" ile geri dönülebilir.

### (c) Karakter sayfaları ve kare onayı

İki alt bölüm, aynı ekranda alt alta:

1. **Karakter sayfaları (önce):** her karakter için bir kart: referans sayfası görseli (ön/yan/arka + yüz), `identityAnchors` listesi (onay kutusu gibi; kalite kontrol listesinden), "Yeniden üret", "Onayla". Onaylanan sayfa isteğe bağlı olarak **Kayıtlı Kişi** (`SavedPerson`, `types.ts:667`) olarak saklanır; bir sonraki bölümde aynı karakter hazır gelir. Kareler, üç sayfa onaylanmadan başlamaz (06 §1: kimlik önce sabitlenir).
2. **Kare ızgarası:** 12 dikey küçük resim (9:16), sahne sırasına göre. Her karede durum (`sırada`, `üretiliyor`, `hazır`, `onaylı ✓`, `hata`) ve sürüm şeridi (`v1 · v2 · v3`). Kareye tıklayınca büyük önizleme, anchor kontrol listesi ve eylemler açılır: "Onayla" · "Yeniden üret" (prompt'u düzenleyerek) · "Galeride aç" · "Sürümleri karşılaştır" (mevcut `ImageCompareDialog`). Toplu eylemler: "Hepsini onayla", "Seçilenleri yeniden üret".

**Galeri bağlantısı [Ö]:** Kareler normal görsel kuyruğundan geçer ve galeride seri klasörünün `Kareler` alt klasörüne düşer. Kullanıcı galerideki varyasyon/düzenleme araçlarını da kullanabilir; o zaman yeni görsel aynı klasöre gelir. Factory'deki karede **"Klasörden seç"** ile o görseli bu sahnenin seçili sürümü yapabilir. Factory'nin kendi "Yeniden üret" düğmesi ise görseli sahne kimliğiyle (`contentFactory: {runId, sceneId}`) kuyruğa atar; sürüm şeridine kendiliğinden eklenir. Galerinin kendi düğmeleri bu meta veriyi bilmediği için otomatik bağlanmaz (bkz. Açık sorular).

### (d) Ücretli adım onayları ve maliyet göstergesi

**Kural [Ö]:** Ücretli her adım (karakter sayfaları, kareler, toplu yeniden üretim, video, ses) bir **onay diyaloğundan** geçmeden başlamaz. Ücretsiz adımlar (Claude planı, montaj, render) onaysız çalışır.

**Onay diyaloğu** (`<dialog>`, `#161b22`, `rounded-2xl`; WorkspaceBar diyaloğu deseni):

```
Video üretimi — 3 klip                         [×]
───────────────────────────────────────────────
s01  Hook · köprüde çarpışma        5 sn   ≈ $—
s05  Kablolarda ilk çarpışma        5 sn   ≈ $—
s09  Su üstünde final               5 sn   ≈ $—
Model: Seedance (Wiro) · 9:16 · ilk kare = onaylı kare
───────────────────────────────────────────────
Tahmini toplam       ≈ $—     (fiyat kaynağı: …)
Bu bölümde harcanan    $—   ·   Bütçe kalan $—
⚠ Wiro ücreti iş bitince kesinleşir; gerçek tutar video detayında görünür.
                     [Vazgeç]  [Onayla ve başlat ≈ $—]
```

- Satır satır kalem, birim, adet, tahmini tutar; tahminin kaynağı açıkça yazılı (ör. "son 20 görselin ortalaması" ya da "Wiro fiyat sorgusu").
- Bütçe tavanı (bölüm başına, ayarlardan) aşılacaksa düğme amber olur ve "Tavanı aş" onayı ister.
- Onaylanan iş için kalıcı bir kayıt tutulur; "Onayla"ya iki kez basmak iki iş açmaz (03 §1'deki dispatch işareti mantığı).

**Maliyet göstergesi** (sağ sütun, her adımda görünür): üç satır `Harcanan` (kesinleşen), `Onaylanan` (çalışan işlerin tahmini), `Kalan tahmin` (henüz onaylanmamış adımlar). Altında adım adım küçük döküm ve ince bir yığılmış çubuk.

**Fiyat kaynağı [D/doğrulanmadı]:** Görsel için Controls zaten geçmiş maliyet örneklerinden tahmin yapıyor (`imageCostHistory`, `App.tsx:1777`). Wiro videosu için bugün ön tahmin **yok**: Controls, sağlayıcı EvoLink değilse tahmini `null` bırakıyor (`Controls.tsx:1940`) ve Wiro için "Billed at finish" diyor (`Controls.tsx:2511`). Video satırının tutarı için Wiro'nun fiyat bilgisini okuyan bir yol gerekiyor; bu doğrulanmadı. Tutar bilinmiyorsa diyalog `≈ ?` gösterir ve onayı yine ister. Taslaktaki dolar rakamları örnektir.

### (e) Üretim ilerlemesi (adım adım, kaldığı yerden devam)

- Dikey adım listesi: `Plan ✓` · `Karakter sayfaları ✓ 3/3` · `Kareler ⟳ 9/12` · `Video ⏸ onay bekliyor` · `Ses ○ sırada` · `Montaj ○` · `Render ○`. Her adım açılınca alt işler görünür: sahne no, durum, süre, maliyet ve Wiro görev kimliği "kaydedildi" ibaresi. Bu ibare, kimliğin sunucuya yazıldığını, yani pencere kapansa da işin kaybolmayacağını gösterir.
- **Kaldığı yerden devam:** Çalışma sunucuda kalıcı (`content_factory_runs`, 03 §4). Katman açılınca yarım bir çalışma varsa üstte bir bant çıkar: "Boğaz Düellosu #1 · 4. adımda (Video) onay bekliyor · **Devam et**". Hata alan alt iş "Tekrar dene" ve "Atla (durağan yap)" seçenekleri sunar. Tekrar denenecek iş ücretliyse yine onay diyaloğu açılır.
- **Mevcut video yolundan farkı:** Bugünkü video yoklaması tarayıcıda çalışıyor ve pencere kapanınca duruyor (03 §1, Y4). Factory adımları sunucu orkestratöründe koştuğu için arayüz yalnız durumu okuyor. Bu ekran bir "izleme" ekranı, işi kendisi yürütmüyor.
- Factory katmanı kapalıyken ilerleme, üst çubuktaki rozette görünür; adım bitince ya da onay gerekince toast (`useToast`, `Toast.tsx:180`) düşer.

### (f) Montaj önizleme ve hafif düzenleme

Ekran ikiye bölünür: solda 9:16 önizleme, sağda seçili öğenin denetçisi; altta tam genişlikte zaman çizelgesi.

**Zaman çizelgesi:** 30 saniyelik cetvel, 140 BPM ızgarası (≈0,43 sn) ve drop işaretleri. İzler:
1. `Görüntü`: 12 sahne bloğu. Video blokları cyan, durağanlar gri ve üstünde hareket türü yazılı.
2. `Yazı`: hook ve ara başlıklar ("AVRUPA mı ASYA mı?", "POYRAZ · AVRUPA", "BİTTİ Mİ?", "KİM KAZANDI?", CTA).
3. `Seslendirme`: replik blokları ve kelime zamanları.
4. `SFX`: nokta işaretleri (bass_hit, flash, clang…).
5. `Müzik`: tek uzun blok, drop'larda ses zarfı.

**Hafif düzenleme (yalnız bunlar):**
- **Sahne süresi:** blok kenarını sürükle (ızgaraya yapışır, toplam süre canlı gösterilir) ya da denetçide sayı gir.
- **Yazı:** metin, satır kırma, konum bandı (üst %18–35 / alt), vurgu kelimesi rengi (turkuaz/turuncu).
- **Efekt zamanlaması:** flaş, shake ve zoom-punch işaretini kaydır (±kare); speed ramp noktaları.
- **Ses:** iz başına seviye, replik kaydırma.
- Sahneyi değiştirmek ya da yeniden üretmek bu ekranda yok; "Karelere dön" bağlantısı var.

**Render:** "Taslak render" (hızlı, düşük kalite) ve lime **"Son render"**. Render ücretsiz ve yerel (HyperFrames CLI, 05 §4). İlerleme çubuğu ve `hyperframes check` uyarıları ("0. kare boş" gibi) burada listelenir. Her render bir sürüm olarak saklanır (`v1`, `v2`…).

**Önizleme için iki seçenek:**

**Seçenek A — HyperFrames oynatıcısı gömülebilirse [önerilen].**
- `@hyperframes/player` npm'de var: sürüm 0.8.223, "Embeddable web component for HyperFrames compositions", README'de lisans **MIT** (npm metadata'sındaki `license` alanı ayrıca doğrulanmadı) **[D: `npm view`, 2026-10-31]**. Kullanım: `<hyperframes-player src=".../index.html" controls>`. Kompozisyonu Shadow DOM içindeki sandbox iframe'de oynatıyor; `play/pause/seek`, `currentTime`, `timeupdate` (~10 fps) olayları ve `setRuntimeData(channel, payload)` var.
- Kazanç: önizleme, render'la **aynı** `index.html`'i oynatır, yani gördüğün şey çıkacak olan şeydir. Zaman çizelgesindeki oynatma kafası `seek()` ve `timeupdate` ile bağlanır. Yazı değişiklikleri `setRuntimeData('captions', …)` ile yeniden render beklemeden yansıtılabilir (kompozisyon şablonu bu kanalı dinleyecek şekilde yazılırsa).
- Riskler ve yapılacaklar:
  1. **CDN:** README, kompozisyonda GSAP timeline olup runtime yoksa oynatıcının runtime'ı **CDN'den** yüklediğini söylüyor. Masaüstü uygulaması çevrimdışı ve dış kaynaksız çalışmalı. Bizim şablon runtime'ı kendi içinde taşımalı; bu doğrulanmadı.
  2. **Güvenlik:** Varsayılan sandbox `allow-same-origin` içeriyor ve README bunu "güvenilir içerik modu, izolasyon değil" diye tanımlıyor. Kompozisyonu biz deterministik şablondan ürettiğimiz için kabul edilebilir; yine de `sandbox-origin="opaque"` denenmeli.
  3. **Sürüm:** Oynatıcı 0.8.223, sunucudaki sabit CLI 0.8.221 (05 §4). İkisi aynı sürüme sabitlenmeli.
  4. **Medya yolu:** Kompozisyon ve klipler yerel sunucudan (`127.0.0.1:<port>/storage/...`, `http.mjs:56-57`) servis edilmeli; iframe içinden bu yolların ve bootstrap cookie'nin çalıştığı doğrulanmadı.
  5. Paket boyutu ve WKWebView uyumu (Shadow DOM, custom element) doğrulanmadı. Oynatıcı yalnız Factory katmanında dinamik `import()` ile yüklenmeli.
- Yeni dosya: `contentFactory/HyperframesPreview.tsx` (custom element sarmalayıcı).

**Seçenek B — gömülemezse kendi HTML önizlememiz.**
- `contentFactory/HtmlPreview.tsx`: 9:16 bir kutu içinde, plan verisinden üst üste yerleştirilmiş `<img>`/`<video>` katmanları. Ken-burns, zoom-punch, shake ve flaş CSS `transform`/`opacity` animasyonlarıyla; yazılar HTML katmanı; ses `<audio>` elemanlarıyla. Hepsi tek bir `requestAnimationFrame` saatine bağlı. Zaman hesabı saf bir modülde (`lib/contentFactory/timelineMath.ts`) olur ve testlenir.
- Kazanç: bağımlılık yok, anında tepki, WKWebView'da kesin çalışır.
- Kayıp: render'la birebir aynı değil (geçiş blokları, shader'lar, font metrikleri farklı olabilir). Önizlemenin üstünde "Yaklaşık önizleme, kesin sonuç için Taslak render" notu durur.
- **B'nin basit hâli:** her düzenlemeden sonra hızlı bir taslak render alıp çıkan MP4'ü düz `<video>` ile oynatmak. Kesinlikle doğru ama her değişiklikte render bekletir (30 sn'lik bir kısa için tahminen 1–3 dk, 05 §3; ölçülmedi).

**Öneri:** Önce A'yı küçük bir denemeyle (gerçek bir kompozisyon, çevrimdışı, WKWebView) doğrula. Olmazsa B'yi kur, B'nin basit hâlini de "kesin önizleme" düğmesi olarak tut. Zaman çizelgesi ve denetçi iki seçenekte de aynı; yalnız önizleme kutusu değişir.

### (g) Bitmiş video galeride

- Son render bitince Factory "Bitti" adımına geçer: büyük 9:16 oynatıcı (düz `<video>`; galerinin `CustomVideoPlayer`'ı dışa aktarılmadığı için kullanılmaz), başlık, süre, toplam maliyet dökümü, `nextEpisodeSuggestions` kartları ("#2 — Köprünün Gölgesi" → yeni bölümü bu kurulumla başlat).
- **Galeride:** MP4, `generations` koleksiyonuna `mediaType: 'video'` olarak yazılır (03 §4). Klasör yapısı [Ö]:
  ```
  Boğaz Düellosu/                 ← seri klasörü (FolderPreview kapakları kendiliğinden)
    #1 Poyraz vs Lodos/
      Boğaz Düellosu #1.mp4       ← bitmiş video (en üstte)
      Kareler/   (12 + sürümler + 3 karakter sayfası)
      Klipler/   (3 Seedance klibi)
  ```
  Ses dosyaları galeriye girmez (galeri yalnız görsel ve video gösteriyor, `types.ts:24`); çalışma klasöründe kalır.
- "Galeride göster" düğmesi katmanı kapatıp `currentFolderId`'yi bölüm klasörüne ayarlar (App'e tek bir callback).
- Galeri tarafında kod değişmiyor: klasör, kapak önizlemesi, video oynatma, indirme ve zip zaten var.

---

## 4. Mevcut dosyalarda değişenler

| Dosya | Değişiklik | Satır (tahmin) |
|---|---|---|
| `src/components/WorkspaceBar.tsx` | `Clapperboard` ikonu importu; isteğe bağlı `onOpenContentFactory?: () => void` prop'u; `local && onOpenContentFactory` iken bir düğme (`:22`'nin önüne). | +2, ~1 değişen |
| `src/App.tsx` | `ContentFactoryPanel` importu; `const [isFactoryOpen, setIsFactoryOpen] = useState(false)`; `<WorkspaceBar … onOpenContentFactory={…}>` (`:1723`); `{isLocalWorkspace() && isFactoryOpen && <ContentFactoryPanel onClose={…} onShowInGallery={id => { setCurrentFolderId(id); setIsFactoryOpen(false); }} />}` (`:1723`'ten sonra). | +6, ~1 değişen |
| `desktop/server/main.mjs` | Route kaydı (arayüz değil, 03 §4'te yazılı). | +1–2 |
| `Gallery.tsx`, `Controls.tsx`, `HistoryPanel.tsx`, CSS, `tailwind.config.js` | **Değişmiyor.** | 0 |

Toplam upstream dokunuşu: arayüzde yaklaşık 10 satır, iki dosya. Rozet (çalışan iş göstergesi) için `WorkspaceBar`'a durum vermek yerine rozeti `ContentFactoryLauncher` adlı yeni bir bileşen çizer; `WorkspaceBar` yalnız onu render eder. Böylece satır sayısı artmaz.

**Yeni dosyalar [Ö]** (`src/components/contentFactory/`):

| Dosya | İş |
|---|---|
| `ContentFactoryPanel.tsx` | Katman, üst satır, adım çubuğu, sağ sütun; çalışma seçimi ve yükleme |
| `ContentFactoryLauncher.tsx` | Üst çubuk düğmesi + durum rozeti |
| `FactoryStepper.tsx` | Adım çubuğu |
| `SetupStep.tsx` | (a) stil kartları, konu, süre |
| `PlanReview.tsx`, `SceneRow.tsx`, `DurationStrip.tsx`, `PlanChecks.tsx` | (b) |
| `CharacterSheets.tsx`, `FrameGrid.tsx`, `FrameInspector.tsx` | (c) |
| `CostGateDialog.tsx`, `CostMeter.tsx` | (d) |
| `ProductionProgress.tsx`, `ResumeBanner.tsx` | (e) |
| `MontageEditor.tsx`, `Timeline.tsx`, `ClipInspector.tsx`, `HyperframesPreview.tsx` **veya** `HtmlPreview.tsx` | (f) |
| `FinishedEpisode.tsx` | (g) |

Saf mantık `src/lib/contentFactory/` altında (`planChecks.ts`, `timelineMath.ts`, `costEstimate.ts`) ve `tests/content-factory-*.test.mjs` ile testli. Bunun nedeni, frontend'in fiilen tipsiz olması (03 §5, O4). İstemci servisi: `src/services/contentFactoryService.ts` (`/api/content-factory`).

---

## 5. Yeniden kullanılacak mevcut parçalar

| Parça | Nerede | Factory'de nerede kullanılır |
|---|---|---|
| `PROMPT_INPUT_CLASS`, `PROMPT_TEXTAREA_CLASS`, `promptGenerateClass` (lime ana düğme) | `PromptComposerUI.tsx:5-14` | Konu alanı, sahne metin alanları, "Planı oluştur"/"Onayla"/"Son render" |
| `<dialog>` + `showModal()` deseni | `WorkspaceBar.tsx:13-33`, `FolderStyleLockDialog.tsx` | Maliyet onay diyaloğu |
| `Dropdown` | `ControlDropdown.tsx:16` | Hareket türü, model, klasör seçimi |
| `useToast` / `ToastContainer` | `Toast.tsx:111,180` | Adım bitti / onay bekliyor bildirimleri |
| `ImageCompareDialog` | `ImageCompareDialog.tsx:28` | Kare sürümlerini karşılaştırma |
| `DetailImage` | `GalleryDetailImage.tsx:6` | Kare büyük önizlemesi (doğrulanmadı: prop'ları Factory'ye uyuyor mu) |
| `FolderPreview` | `FolderPreview.tsx` | Çalışma seçicide seri kapakları |
| `SavedPerson`, `buildPersonIdentityContract` | `types.ts:667`, `personReferences.ts:188` | Onaylı karakter sayfasını kalıcı karakter yapmak |
| Görsel kuyruğu (`generateMedia`) ve geçmiş maliyet örnekleri | `geminiService.ts:875`, `App.tsx:1777` | Kareler ve görsel maliyet tahmini |
| Klasörler (`saveFolder`, `moveImagesToFolder`) | `storageService.ts:1906-2189` | Seri/bölüm/Kareler klasörleri |
| `lucide-react` ikonları | proje geneli | `Clapperboard`, `Film`, `Wand2`, `RefreshCw`, `Check`, `CircleDollarSign`, `Play` |

Kullanılmayanlar: `CustomVideoPlayer` (Gallery içinde, dışa aktarılmıyor; aktarmak upstream değişikliği olur), `Controls` (Factory kendi formunu çizer), `HistoryPanel`.

---

## 6. Açık sorular

1. **Wiro video fiyatı önceden nasıl okunacak?** Bugün Wiro video için ön tahmin yok (`Controls.tsx:1940,2511`). Katalog fiyatı mı, bir fiyat sorgusu mu, yoksa geçmiş işlerin ortalaması mı? Bilinmeyen tutarla onay istenebilir mi ("≈ ?")?
2. **Bütçe tavanı:** Bölüm başına bir tavan istiyor musun? Varsayılan ne olsun?
3. **Galeride yeniden üretilen kare otomatik bağlansın mı?** Galerinin varyasyon/düzenleme düğmeleri sahne kimliğini bilmiyor. Ya "Klasörden seç" ile elle bağlanır (öneri, upstream'e dokunmaz) ya da galeriye küçük bir meta veri aktarımı eklenir (Gallery'ye dokunur).
4. **Önizleme seçeneği:** A için bir günlük doğrulama denemesi yapılsın mı (çevrimdışı runtime, WKWebView, yerel medya yolu)?
5. **Ses adımının arayüzü:** TTS modeli/sesi Wiro katalogundan henüz seçilmedi (03 §4: doğrulanmadı). Ses adımında ses seçimi ve replik başına "yeniden seslendir" yeterli mi, yoksa ses dinleyip seçme ekranı mı gerekiyor?
6. **Dil:** Uygulamanın geri kalanı İngilizce ("AI settings", "Generation bar"). Factory ekranları Türkçe mi olsun, İngilizce mi, yoksa karışık mı kalsın? Taslak Türkçe.
7. **Klasör adları ve yapı:** `Seri / #N Başlık / Kareler, Klipler` uygun mu? Bitmiş video bölüm klasörünün kökünde mi dursun, ayrı bir "Bitenler" klasöründe mi?
8. **Seri kalıcılığı:** Format kartı + karakterler bir "seri" olarak saklanıp "#2"de kendiliğinden gelsin mi? Gelecekse kurulum ekranına "Seriye devam et" seçeneği eklenir.
