# Content Factory: arayüz tasarımı v2

Tarih: 2026-10-31. Kapsam: Efe'nin v1'e ([`08-ui-tasarim.md`](08-ui-tasarim.md), [`08-ui-mockup.html`](08-ui-mockup.html)) verdiği beş geri bildirime cevap ve buna göre güncellenmiş akış. Görsel taslak: [`10-ui-mockup-v2.html`](10-ui-mockup-v2.html) (58 KB, tek dosya, dış kaynak yok). Kod değişmedi, commit yok, ücretli çağrı yok. Satır numaraları `efe/studio-upgrades` @ b63b69d'ye göre.

İşaretler: **[D]** = kodda ya da önceki raporlarda doğrulandı (kaynak verildi). **[Ö]** = öneri ya da tasarım kararı. **doğrulanmadı** = denenmedi ya da kaynakta yok. **[09]** = [`09-ai-saglayicilar.md`](09-ai-saglayicilar.md)'den alındı. 09 bu belgenin taslağı bittikten sonra geldi; sağlayıcıyla ilgili her şey ona göre düzeltildi. En önemli üç bulgusu:
1. Kişisel hesaplarda Gemini CLI kapandı. Yerine **Antigravity CLI (`agy`)** var ve bu makinede girişli.
2. Antigravity koşullarının 6. maddesi "üçüncü taraf yazılımla erişimi" yasaklıyor. Bu yüzden her `agy` çağrısı **kullanıcı tıklamasıyla** başlamalı ve Gemini anahtarı varsayılan olarak kapalı olmalı.
3. İş bölümü "Claude yazar, Gemini bakar".

**Kısa cevap.** v1'in görsel dili (koyu zemin, mor vurgu, lime ana düğme, küçük yazılar, 8/12/16 px köşeler) aynen kalıyor. Değişen beş şey:

1. Üst çubuktaki düğme artık işin durumunu gösteriyor. Altı durumu var ve her biri farklı bir animasyonla ayırt ediliyor.
2. "Stil" ekranda kendini anlatıyor ve beş esneklik modu var. Konu alanına Enhance ekleniyor. Plan çok aşamalı yazılıyor (taslak, eleştiri, düzeltme) ve iki plan karşılaştırılabiliyor. Claude kendiliğinden çalışıyor; Gemini (`agy`) yalnız düğmeye basınca.
3. Plan ekranına prompt kütüphanesi, sahne alternatifleri, eleştirmen notları ve karakter tutarlılık kontrolü ekleniyor.
4. Video sahne sayısı sabit değil (0..N). Her sahnede bir anahtar var ve maliyet anahtara basıldıkça güncelleniyor. Her klibin her şeyi yeni bir "klip denetçisi"nde görülüyor.
5. Ekran üç sütuna dönüyor: soldaki adım listesi, ortadaki ve her adımda aynı yerde duran HyperFrames önizlemesi, sağdaki denetçi. Montaj için gerçek HyperFrames editörü ayrı bir pencerede açılıyor.

---

## 1. v1'den farklar

| Konu | v1 | v2 |
|---|---|---|
| Giriş düğmesi | Düğme ve sabit "4/7" rozeti | 6 durumlu canlı düğme (boşta, plan yazılıyor, ilerliyor, onay bekliyor, hata, bitti), hover'da "hızlı bakış" kartı. Tek dokunuşla onay açılıyor. |
| Stil | Bir kart ve "Reel'den çıkar (yakında)" | "Stil nedir" açıklaması, tarif (alan + kilit) görünümü, tempo şeridi ve 5 mod: hazır, özelleştir, konudan öner, reel'den çıkar, stilsiz. "Kendi stillerim" ve "Stil olarak kaydet" eklendi. |
| Konu | Düz metin alanı | Enhance (⌘⇧E) ve Geri al, eklenen kısım yeşil vurgulu, öneri çipleri, "3 farklı konu". |
| Planlayıcı | Yalnız Claude CLI | Sağlayıcı kartları (Claude açık; Gemini `agy` varsayılan kapalı, yalnız tıklamayla **[09]**), "Tek AI / Karşılaştır / Birleştir" ve Claude eleştirmen anahtarı (en fazla 1 tur). Hepsi abonelikle. |
| Video sayısı | Kurulumda `3 / 4` seçimi, doğrulamada "3–4 ✓" zorunlu | Kurulumdaki seçim **kaldırıldı**. Plan her sahne için öneri yapar, kullanıcı her satırda Video/Durağan anahtarına basar, 0..N serbest. "3–4" yalnız bilgi rozeti. |
| Maliyet | Sağ sütunda statik gösterge | Plan ekranının üstünde canlı sayaç: anahtara basınca sayaç yeni değere kayarak gider, yığılmış çubuk güncellenir, bütçe tavanı aşılırsa rozet amber olur. |
| Sahne düzenleme | Metni düzenle / yeniden yaz | Ek olarak prompt kütüphanesi etiketleri, 3 metin alternatifi (ücretsiz), alternatif kare (ücretli, onaylı), eleştirmen notları ve karakter çapası kontrolü. |
| Video üretimi | Onay diyaloğunda 3 satır | Klip denetçisi: prompt ve otomatik ön ek, referans görseller (ilk kare, son kare, karakter sayfaları), model ve ayarlar, istek gövdesi, animatik önizleme, sürümler, "yalnız bu klibi yeniden üret". |
| Yerleşim | Üstte adım çubuğu, ortada içerik, sağda maliyet sütunu | Solda dikey adımlar ve maliyet, ortada **kalıcı önizleme**, sağda denetçi, altta sahne şeridi. Toplu işlem çubuğu, geri al ve klavye kısayolları var. |
| Montaj | Kendi hafif zaman çizelgemiz + oynatıcı (A) ya da HTML önizleme (B) | Üç katman: hafif düzenleme (bizim), `hyperframes preview` editörü **ayrı pencerede** (önerilen) ve AI ile düzenleme satırı ("Claude'a söyle"). |
| Plan kuralları | 06 §3: video sahne 3–4 zorunlu | Bu kural **uyarı değil bilgi** olur. 06 §3'teki listenin güncellenmesi gerekir (bkz. §4.4). |

---

## 2. Geri bildirimlere cevap

### 2.1 Giriş noktası: işleme göre etkileşimli ve animasyonlu

**Düğmenin durumları [Ö]** (taslak ekran 1):

| Durum | Görünüm | Animasyon | Tıklayınca |
|---|---|---|---|
| Boşta | Lime çerçeve, "🎬 Content Factory" (uygulamada lucide `Clapperboard`) | Yalnız hover'da zemin açılır | Katman açılır |
| Plan yazılıyor (ücretsiz AI) | Mor, "Plan yazılıyor" | Dönen halka (0,9 sn tur). Süre bilinmediği için ilerleme göstermez. | Katman, plan adımı |
| Ücretli iş ilerliyor | Mor, "Kareler 9/12 · Boğaz #1" | Dolan halka (`conic-gradient`). Değer **gerçek ilerleme**; taslaktaki salınım yalnız gösterim için. | Katman, ilgili adım |
| Onay bekliyor | Amber, "Onay bekliyor" | Nabız halkası (1,6 sn) | **Doğrudan maliyet onay diyaloğu**, katman açılmaz |
| Hata | Kırmızı nokta, "1 klip hata" | Animasyon yok (alarm yorgunluğu) | Katman, hatalı alt iş seçili |
| Bitti | Lime ✓ | ✓ "pop" ile belirir, bir kez parlama süpürür, 10 sn sonra "boşta"ya döner | Katman, Bitti adımı |

**Hızlı bakış kartı [Ö]:** Düğmenin üstünde 400 ms durunca ya da odaklanınca açılır. İçinde bölüm adı, 7 parçalı mini ilerleme, "9/12 kare · kalan ≈ 1 dk · harcanan $0,68", sıradaki eylem ("Video onayı · 3 klip ≈ $3,75") ve iki düğme var: "Aç" ve "Bitince haber ver". "Bitince haber ver" seçilirse bildirim toast'u gelir, istenirse sistem bildirimi de gönderilir (Swift köprüsü gerekir; doğrulanmadı). Kalan süre tahmini bir önceki işlerin ortalamasından hesaplanır. Veri yoksa gösterilmez.

**Neden bu durumlar:** Efe'nin ihtiyacı "katmanı açmadan ne olduğunu bilmek". Amber nabız tek dikkat çeken durum. Bu bilinçli bir seçim: kullanıcının harekete geçmesi gereken tek an onay. Hata durumunda kırmızı renk ve yazı yeterli, ayrıca hareket gerekmiyor.

**21st.dev [D: `mcp__21st__search`, 2026-10-31]:** Araç erişilebilir oldu. Yalnız ücretsiz arama kullanıldı, `get_component` (ücretli ve kotalı) çağrılmadı, yani kod indirilmedi. 21st'in arama sonuçlarında lisans alanı yok, bu yüzden her bileşenin lisansı kaynak sayfasından ayrıca doğrulanmalı. Bulunan bileşenlerin çoğu `motion` (framer-motion) kullanıyor ve projede bu paket yok (`package.json`: React 19.2.3, Tailwind 3.4.17, lucide-react; animasyon kütüphanesi yok **[D]**). **Öneri: bileşenleri yalnız esin kaynağı olarak kullan, aynı etkiyi CSS/Tailwind keyframe'leriyle yeniden yaz, bağımlılık ekleme.** Bu yol hem upstream birleştirmesini kolay tutar hem de lisans sorusunu ortadan kaldırır.

| 21st bileşeni (id) | Ne alınır | Nerede | Lisans |
|---|---|---|---|
| shadcnspace "Animated Progress Stepper" (28558) | Yay animasyonlu ilerleme çizgisi, yürüyen nokta, ikonun ✓'ye dönüşmesi | `FactoryStepper`, `StepRail` (adım geçişi) | doğrulanmadı |
| originui "Stepper" (769), sean0205 "Vertical Titled Stepper" (29815) | Dikey adım listesi, yükleniyor/✓ göstergesi | Sol adım sütunu | Origin UI projesi MIT olarak biliniyor; 21st sayfasında doğrulanmadı |
| danielpetho "Number Ticker" (20459), shadcnspace "Currency Counter" (21513) | Sayının hedefe kayarak gitmesi | `CostMeter` canlı sayaç | doğrulanmadı |
| dillionverma "Shimmer Button" (833) | Kenarda dolaşan parıltı | "Bitti" durumu, Enhance düğmesi | Magic UI projesi MIT olarak biliniyor; 21st sayfasında doğrulanmadı |
| kvnkld "AI Agent Input" (23594) | Tek tıkla "enhance prompt" yeniden yazma durumu | Konu alanı, sahne prompt'u | doğrulanmadı |
| pacekit "AI Suggestions" (20132) | Giren ve çıkan öneri çipleri | Konu önerileri, kütüphane önerileri | doğrulanmadı |
| kokonutd "Clip Trimmer" (39903) | Saniyeye yapışan kırpma tutamakları, döngülü oynatma kafası | Klip denetçisindeki kırpma (1,2 → 3,7 sn), hafif montaj zaman çizelgesi | doğrulanmadı |

### 2.2 Stil kartı neden anlaşılmadı, şimdi ne var

**Sorun:** v1'de stil, "bir kapak resmi ve dört çip"ten ibaretti. Kart neyi sabitlediğini ve konu değişince neyin değiştiğini söylemiyordu.

**Çözüm 1, tanım ekranda [Ö]:** Stil bölümünün başında tek satırlık bir açıklama var: **"Stil = kanıtlanmış bir viral formatın tarifi. Tempo, sahne süreleri, hook kalıbı, kamera dili, yazı yerleşimi ve müzik sabit kalır; konu ve karakterler değişir."** Altında küçük bir denklem duruyor: `Stil (format) + Konu (senin fikrin) = Bölüm planı · aynı stille sınırsız konu`.

**Çözüm 2, tarif görünümü:** Kart, `formatCard` alanlarını (06 §2 **[D]**) insan diliyle satır satır gösterir. Her satırın sağında bir kilit var:

| Satır | Kaynak alan | Varsayılan |
|---|---|---|
| Tempo | `bpm`, `pacing`, beat süreleri | 🔒 kilitli |
| Hook kalıbı | `hookPattern` | 🔒 |
| Kamera dili | `beats[].camera`, `shotType` | 🔓 AI uyarlar |
| Yazı | `captionStyle` | 🔒 |
| Müzik/SFX | `audioCue`, `sfxPalette` | 🔒 |
| Görsel dil | `stylePrompt`, `colorGrade` | 🔓 AI uyarlar |

Kilitli satırlar planlayıcıya "değiştirme" diye gider. Açık satırlarda ise AI konuya göre uyarlama yapabilir. Örneğin "Çay vs Kahve" konusunda köprü kamerası mutfağa uyarlanır. Bu, stil ile konu arasındaki esnekliği tek bakışta gösteriyor. Kartın üstündeki **tempo şeridi** 12 beat'i süreleriyle gösterir. Video beat'leri cyan renktedir, şeritte yeşil bir oynatma kafası döner ve "stil = ritim" fikri böylece görsel olarak da anlaşılır.

Kartın altında **"Bu stille başka konular"** çipleri var ("Galata vs Kız Kulesi", "Çay vs Kahve", "Kuzey vs Güney #2"). Tıklanınca konu alanını doldururlar. Esnekliği anlatan en doğrudan şey bu çipler.

**Çözüm 3, beş mod (sekme) [Ö]:**

| Mod | Ne yapar | Planlayıcıya etkisi | Doğrulama bandına etkisi |
|---|---|---|---|
| Hazır stil | Kayıtlı bir formatı seçer | Kilitli alanlar sabit | Tam: süre, vuruş ızgarası, drop'lar, landmark |
| Özelleştir | Stilin **kopyasını** açar; tempo, süre, sahne sayısı ve hook alanları düzenlenir; "Stil olarak kaydet…" | Kopya kullanılır, orijinal bozulmaz | Kopyanın değerleriyle tam |
| Konudan öner | Konu yazılınca AI 3 stil önerir (kayıtlı olanlar + taslak yeni stiller, "%92 uyum") | Seçilen öneri, taslak stil olarak açılır | Taslağın değerleriyle |
| Reel'den çıkar | Dosya verilir. **Gemini 4 Argon (`agy`)** videoyu izler ve zaman damgalı bir "kanıt" listesi çıkarır: sahne süreleri, kesme sayısı, hook, kamera dili, yazı yerleşimi. Claude bu listeyi `formatCard` JSON'una çevirir ve taslak stil oluşur **[09 §2]**. Gemini kapalıysa sekmede "Gemini gerekli" yazar ve ayarlara yönlendirir. | Yalnız **tarif** çıkarılır; görüntü, karakter ve ses kopyalanmaz (06 §1 telif notu) | Taslağın değerleriyle |
| Stilsiz (serbest) | Format kartı yok | Tempo, sahne sayısı ve hook'u AI konudan seçer | Yalnız "toplam süre" ve "yazı güvenli alanda" kalır; vuruş ızgarası ve drop kontrolü kapanır. Beğenilirse "Bu planı stil olarak kaydet". |

**"Kendi stillerim":** Kaydedilen stiller `src/lib/contentFactory/styles/*.json` (03 §4) ile aynı biçimde, kullanıcı klasöründe tutulur. Çalışma yolu sunucu tarafında belirlenecek (doğrulanmadı).

**Konu alanı ve Enhance [D/Ö]:** Uygulamada Enhance zaten var: `handleEnhance` (`Controls.tsx:837`), ⌘⇧E kısayolu (`Controls.tsx:1587`), "Revert" (`:900`), düğme sınıfı `promptEnhanceClass` (`PromptComposerUI.tsx:13`), servis `enhancePrompt` (`geminiService.ts:288`). Ama 09 §3.1'e göre bu hat **tek bir görsel promptu** yazmak için kurulmuş; konu metnine uygulanırsa hikâye brifini tek sahnelik bir tarife çevirir. Bu yüzden Factory mevcut Enhance'in **görünüşünü ve kısayolunu** alır, arkada ise kendi sunucu modülündeki `topic.enhance` işini çalıştırır (09 §3.2). Bu iş Claude'a gider ve şemalı `{ improvedTopic, angle, hookOptions[3], risks[] }` döndürür. Controls'e ve `claudeText.mjs` içindeki `ACTIONS` listesine dokunulmaz.

Arayüzde değişen kısım yeşil vurguyla gelir (fark görünümü) ve vurgu 1,2 sn'de söner. **"✓ Kabul / ↺ Reddet"** düğmeleri var; metin, kullanıcı onaylamadan değişmez. `hookOptions` üç **hook çipi** olarak görünür ("AVRUPA mı ASYA mı?", "Boğaz kimin?"…). Bir çipe tıklanınca o metin planın `hookText` önerisi olur. `risks` amber çip olarak görünür ("gerçek kişi adı", "telifli karakter adı"); risk yoksa yeşil "risk: yok ✓" çıkar. Hepsi tek çağrıda gelir ve ücretsizdir. Factory içinde ⌘⇧E bu işi çağırır; Controls'ün aynı kısayolu yutulur (G1).

**Planı kim yazsın [Ö, 09 §2 ve §5.1 ile uyumlu]:**
- Sağlayıcı kartları:
  - **Claude:** yerel Claude CLI, bugün bağlı **[D]** (`runClaudeCli`, `claudeCli.mjs:132`). Varsayılan açık.
  - **Gemini:** Google AI Pro, `agy`. **Varsayılan kapalı.** Açarken 09 §1.7'deki koşul uyarısı gösterilir; kartta "yalnız tıklamayla" yazar.
- Varsayılan akış (09 §5.1): Claude taslak yazar → kod kontrol eder → şemalı bir bulgu listesiyle (`blocker / major / minor`) eleştiri yapılır → Claude düzeltir. En fazla 1 tur, plan başına 3–5 CLI çağrısı. Bu akışta eleştirmen **Claude**'dur (ayrı çağrı, ayrı rol).
- Strateji seçenekleri:
  - **Tek AI:** tek plan.
  - **Karşılaştır:** Claude iki farklı açıdan iki plan yazar. Plan ekranının başlığında `Plan A / Plan B / Birleşik` sekmeleri çıkar.
  - **Birleştir:** Claude iki planın en iyi sahnelerini tek plana toplar; hangi sahnenin hangi plandan geldiği rozetle gösterilir.
  - "Gemini'den plan B iste" ve "Gemini'ye eleştirt" plan ekranında **ayrı düğmelerdir**, kendiliğinden çalışmaz.
- Eleştiri notlarının hepsi otomatik uygulanmaz. Düzeltme turu yalnız `blocker` ve `major` bulguları işler; kalanlar sahne satırında "Uygula / Yoksay" ile kullanıcıya bırakılır.
- Altta "Ücretsiz · abonelik · ≈ 4–7 CLI çağrısı, 1–2 dk" yazar (ölçülmedi). Gemini'nin her çağrısı ~7 bin token ek yükle kotadan düşer (09 §1.3). Bu yüzden Gemini düğmelerinin yanında bir sayaç durur: "bu bölümde 2/≈10 Gemini çağrısı".

### 2.3 Plan inceleme: AI'dan en çok faydayı almak

Taslak ekran 3. Hepsi sahne satırı açılınca görünür. Kapalı satır sade kalır.

- **Prompt kütüphanesi (sağ panel, `L` kısayolu):** Veri modeli 09 §4.1'deki `PromptLibraryEntry` (`category`, `fragment`, `videoFragment`, `mediaKind`, `models[].rating`, `conflictsWith`, `source.license`).
  - Sekmeler bu kategorileri gruplar: **Kamera** (`camera_move`, `shot_size`, `angle`), **Lens**, **Işık** (`lighting`, `color_grade`), **Anime FX** (`vfx_anime`), **Kurgu** (`transition`, `edit_pattern`, `motion_still`).
  - Bir karta tıklanınca kart sahnenin `libraryRefs` listesine eklenir (09 §4.2) ve prompt metninde renkli bir "token" olarak görünür (kamera cyan, ışık amber, efekt mor).
  - Orkestratör `fragment`'ı video sahnesinde `videoPrompt`'a, durağan sahnede `imagePrompt`'a ekler. `mediaKind: edit` kartları modele gitmez, montaja gider.
  - Kartın sağındaki küçük yazı `models[].rating` alanından gelir ("Seedance: çalıştı ✓"). Bu değer, kullanıcı kareleri ve klipleri onaylayıp reddettikçe kendiliğinden dolar.
  - `conflictsWith` ile çakışan kartlar eklenirse token kırmızı çizgili görünür.
  - Planlayıcı zaten konuya uyan 20–30 kartı seçip kullanmış olur; panel elle ekleme ve değiştirme içindir.
  - "Paket içe aktar", 09 §4.3'teki sihirbazı açar: alan eşleme ya da Claude ile çıkarma, önizleme tablosu; onay olmadan hiçbir şey kaydedilmez. Higgsfield içeriği `private-use-only` olarak işaretlenir ve repoya girmez.
- **Enhance (sahne başına):** Konu alanındakiyle aynı hat, ama sahne prompt'unda çalışır ve stil ön ekini tekrar yazmaz.
- **Alternatifler, iki ayrı düğme (bilinçli):**
  - "⟲ 3 alternatif yaz": metin, **ücretsiz**, abonelikle. 09 §5.3'teki gibi üç ayrı eksende gelir: **A kamera**, **B kompozisyon**, **C duygu/tempo**. Komşu sahneler bağlam olarak verilir. A/B/C kartları satırın altında açılır; seçilen alternatif prompt'un yerini alır, diğerleri sahne geçmişinde kalır.
  - "🖼 Alternatif kare": görsel, **ücretli** (≈ bir görsel ücreti), maliyet onayından geçer. Plan aşamasında bile çalışabilir; plan onaylanmadan tek kare denemek için.
- **Eleştirmen notları:** Mor kenarlı bir kutuda sahneye bağlı notlar durur. Her notta bir önem rozeti (`major`, `minor`) ve somut bir eylem düğmesi var ("Son kare ekle", "Uygula"). Notun kaynağı yazılır. Kutunun başında "Gemini'ye eleştirt ↗" çipi durur; ikinci görüş yalnız bu çipe tıklanınca istenir.
- **Karakter tutarlılık kontrolü, iki katmanlı:**
  1. *Metin katmanı (anında, ücretsiz, yerel kod):* Sahnedeki her karakterin `identityAnchors` maddelerinin prompt'ta geçip geçmediği kontrol edilir. Satırda `Poyraz 5/5 ✓`, `Lodos 4/5 · "amber eyes, mole" eksik` çipi ve "+ Ekle" düğmesi görünür. Bu saf bir fonksiyondur (`lib/contentFactory/anchorCheck.ts`) ve test edilir.
  2. *Görsel katmanı (kareler geldikten sonra):* "Kareleri kontrol et" düğmesi bütün kareleri ve karakter sayfalarını **tek çağrıda** Gemini 3.8 Flash'a (`agy`) verir. Her çapa için evet/hayır ve gerekçe ister (09 §2, §5.4). Gemini kapalıysa aynı iş Claude ile yapılır; Claude görsel okuyabiliyor (`claudeCli.mjs:86-93`). Sonuç kare denetçisinde `Lodos 3/5 ⚠ · Gemini QA` olarak görünür. Yeniden üretim yalnız bir öneridir; karar ve ücret onayı kullanıcıda.

### 2.4 "Neden hep 3 klip?": video sayısı 0..N ve klip denetçisi

**Karar [Ö]:** Video sahne sayısı kurulumda seçilmez. Plan, her sahne için `needsVideoModel` önerir (şemada zaten var, 06 §3 **[D]**). Önerinin kısa bir gerekçesi de gelir. Bunun için şemaya isteğe bağlı bir alan eklenir: `videoReason`, ör. "hook: hareket olmadan çarpışma okunmaz". Kullanıcı her satırda **▶ Video / ▢ Durağan** anahtarına basar (`V` kısayolu). Kurallardaki "3–4" yalnız bilgi rozetidir: `Video 3 · öneri 3–4`. 0 olursa rozet "slayt gösterisi" der, 5 ve üstünde "(bilgi)" der. Hiçbiri onayı engellemez. Engelleyen tek şey bütçe tavanı, o da yalnız ek onay ister.

**Canlı maliyet:** Anahtara basınca sayaç 400 ms'de yeni değere kayarak gider ve değişirken lime renkte kısa bir zıplama yapar. Satırın sağındaki fark (`+$1,25`) anında değişir, yığılmış çubuk (görsel mor, video cyan, tavana kalan boş) güncellenir. Taslakta bu çalışır: 3 → 5 video $4,70 → $7,20, 0 video $0,95.

Örnek fiyatlar: görsel ≈ $0,063 (nano-banana-2-1 aralığı $0,034–0,113, 04 **[D]**), Seedance 2.5 720p 5 sn ≈ $1,25. Bu ikinci rakam 04'teki 480p $0,10/sn ile 1080p $0,57/sn arasından **tahmin edildi, doğrulanmadı**. Durağan sahnenin hareketi montajda yapılır ve ücretsizdir.

**Klip denetçisi [Ö]** (taslak ekran 4; plan satırındaki "Klip denetçisi →" ya da çalışma alanında video sahnesi seçilince açılır):

| Bölüm | İçerik | Düzenlenebilir mi |
|---|---|---|
| Başlık | `VİDEO` rozeti, sahne no ve adı, model seçici "Seedance 2.5 · Wiro ▾" | Model değiştirilebilir (Kling V4 vb. için `wiroVideo.ts` eşlemesi gerekir, 04 **[D]**) |
| Video prompt'u | `videoPrompt`, kütüphane etiketleriyle | Evet, Enhance de var |
| Otomatik ön ek (katlanır) | `stylePrompt` + karakter çapaları + `negativePrompt`; modele giden **tam** metin | Salt okunur. Değiştirmek için stil ya da karakter düzenlenir. |
| Referans görseller | İlk kare (onaylı sahne karesi, sürümüyle), son kare (boş · "s06'dan al"), karakter sayfaları | Evet: sürükle bırak, "klasörden seç", kaldır. Alanlar `inputImage`, `inputImageLast`, `inputImageReference` (04 **[D]**). |
| Ayarlar | Süre (model en az 4–5 sn üretir; "kullanılan 2,5"), kırpma aralığı, en-boy, çözünürlük, seed, yerel ses, speed ramp | Evet. **Seed alanı 04 kataloğunda yok, doğrulanmadı;** model desteklemiyorsa alan gizlenir. |
| İstek gövdesi (katlanır) | Wiro'ya gidecek JSON (anahtarlar ve yerel yollar maskeli) | Salt okunur |
| Önizleme | **Animatik:** sahne karesi + çizilen hareket yolu + kamera hareketi (ken-burns, pan) + temas anında flaş + speed ramp, `<hyperframes-player>` içinde | Ücretsiz. "v1 ↔ v2" sekmesi üretilmiş sürümleri yan yana oynatır. |
| Sürümler | `v1 · yüz kaydı` (kırmızı), `v2 ✓ seçili` | Sürüm seçilir, montaj seçili sürümü kullanır |
| Eylemler | "Durağana çevir" · lime **"Bu klibi yeniden üret ≈ $1,25"** | Ücretli düğme v1 §d'deki onay diyaloğundan geçer |

**Animatik nasıl üretilir [Ö]:** Montajdaki kompozisyon üreticisi (05/07) bir "taslak modu" ile çalışır. Video sahnesinin yerine kare konur ve plandaki `videoPrompt`'tan kaba bir hareket çıkarılır: kamera yönü kütüphane etiketinden (tracking → yatay kayma, crash zoom → hızlı ölçek), temas anı `speedRamp`'ten. Bu çıkarımın ayrıntısı **doğrulanmadı**. Amaç, gerçek klibi taklit etmek değil; zamanlama ve kadrajı **para harcamadan** kontrol etmek.

### 2.5 Ergonomi ve HyperFrames'i yedirmek

**Yerleşim [Ö]** (taslak ekran 5):

```
┌ ← Galeri · Boğaz Düellosu #1 · Çalışmalar ▾ · ⌘K ───────────────────────────────┐
├────────────┬──────────────────────────────────┬────────────────────────────────┤
│ Adımlar    │  Kalıcı önizleme (9:16)           │  Denetçi (seçili öğe)           │
│ ✓ Kurulum  │  <hyperframes-player>             │  sahne / kare / klip / yazı     │
│ ✓ Plan v3  │  "Bölüm animatiği | Seçili sahne" │  eylemler + maliyetleri         │
│ ● Kareler  │                                   │                                │
│ ◐ Video ⚠  │  Adımın kendi içeriği (liste,     │                                │
│ ○ Ses …    │  ızgara, form) önizlemenin altında │                                │
│ Maliyet    │  ya da yerine (Kurulum'da)        │                                │
├────────────┴──────────────────────────────────┴────────────────────────────────┤
│ Sahne şeridi: 12 küçük resim · çoklu seçim · toplu eylem çubuğu · geri al toast   │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Tek kalıcı önizleme.** Plan onaylandığı anda bölümün animatiği oluşur ve önizleme alanında oynamaya başlar. İlk hâli: yer tutucu desenli kartlar, gerçek yazılar ve zamanlamalar, vuruş ızgarası. Kareler geldikçe yer tutucuların yerini gerçek görseller alır, klipler geldikçe videolar. Önizleme her adımda **aynı yerde** durur, adım değişince yalnız sol ve sağ içerik değişir. Kullanıcı böylece "bölüm şu an nasıl görünüyor" sorusunu hiç sormaz. Sahne şeridinde o an oynayan sahnenin çerçevesi lime renkte yanar. Geçici ses için iki seçenek var: yalnız müzik ve vuruş, ya da HyperFrames CLI'ın yerel `tts`'i (07 §2.5; Türkçe denenmedi).
- **Sol adım listesi:** Dikey liste. Her adımda durum, kısa alt bilgi ("v3 · 12 sahne", "onay bekliyor · 3 klip") ve altta üç satır maliyet var (v1'deki maliyet sütunu buraya taşındı).
- **Sağ denetçi:** Seçili ne ise onu gösterir (sahne, kare, klip, yazı). Eylemler maliyetleriyle birlikte yazılır.
- **Klavye kısayolları:** `J/K` sahne, `Space` oynat, `V` video/durağan, `E` Enhance, `A` onayla, `R` yeniden üret (ücretliyse onay açılır), `L` kütüphane, `⌘Z` geri al, `⌘K` komut paleti, `?` tüm kısayollar. Tek harfli kısayollar metin alanındayken çalışmaz.
- **Toplu işlemler:** Sahne şeridinde `⇧`-tık aralık, `⌘`-tık tek tek seçer. Alttan bir eylem çubuğu kayarak gelir: "2 kare seçili · Onayla · Durağan/Video · Yeniden üret ≈ $0,12".
- **Geri al:** Toast içinde "Geri al ⌘Z" düğmesi durur. Neyin geri alınabildiği §6'da (G7) tanımlı.
- **Montaj editörü:** §4.6 ve §6 (G2).

**Kendi önerilerim [Ö]:**
1. **"Sıradaki eylem" tek düğmesi:** Üst satırın sağında hep tek bir lime düğme durur ve o an yapılacak en mantıklı şeyi gösterir ("Planı onayla", "3 klibi onayla ≈ $3,75", "Son render"). Kullanıcı akışı bilmese de ilerler.
2. **⌘K komut paleti:** "s07'yi durağan yap", "Lodos çapalarını tüm sahnelere ekle", "bölümü #2 olarak çoğalt". Eylem sayısı arttıkça menü yerine geçer.
3. **Onay kuyruğu:** Ücretli işler tek tek değil, bir **sepet** olarak birikir ("2 kare + 1 klip ≈ $1,37"). Tek onayla gönderilir. Onay diyaloğu sayısı ve maliyet sürprizi azalır.
4. **Sürüm şeridi her yerde aynı:** Kare, klip, plan ve render aynı `v1 · v2 ✓` bileşenini kullanır. Seçili sürüm montaja giden sürümdür.
5. **Odak modu (`F`):** Sol ve sağ sütunlar kapanır, önizleme büyür. Sunum ve inceleme için.
6. **Plan karşılaştırma görünümü:** "Karşılaştır" modunda iki plan sahne sahne hizalanır; sahne üzerinde "bunu al" diye seçim yapılır. Birleştirme işini AI'ya bırakmadan elle yapma yolu.

---

## 3. Ekran akışı

```
[Üst çubuk düğmesi] ──tık──▶ Katman (yarım iş varsa: "Devam et" bandı)
   │ amber iken tık ─────────▶ Doğrudan maliyet onayı
   ▼
1 Kurulum: stil modu → konu (+Enhance, öneriler) → süre, tavan → planlayıcı (Claude/Gemini, strateji, eleştirmen)
   │ "Planı oluştur" (ücretsiz)
   ▼
2 Plan: [Karşılaştır ise A/B/Birleşik] → sahne satırları (anahtar, kütüphane, alternatif, eleştirmen, çapa)
   │ canlı maliyet · "Planı onayla" → animatik önizleme doğar
   ▼
3 Karakterler + Kareler (ücretli, sepet/onay) → kare denetçisi, toplu eylem, görsel çapa kontrolü
   ▼
4 Video: N klip (N = anahtarı açık sahne sayısı, 0 ise atlanır) → klip denetçisi → sepet/onay
   ▼
5 Ses → 6 Montaj (hafif düzenleme | editör penceresi | AI satırı) → Taslak/Son render (ücretsiz)
   ▼
7 Bitti: video, maliyet dökümü, sonraki bölüm önerileri → "Galeride göster"
```

N = 0 olursa 4. adım listede "atlandı" olarak görünür ve akış Ses'e geçer.

---

## 4. Bileşenler

### 4.1 Mevcut dosyalara dokunuş

| Dosya | Değişiklik | Satır (tahmin) |
|---|---|---|
| `src/components/WorkspaceBar.tsx` | `ContentFactoryLauncher` importu ve `local` iken render (`:22`'nin önüne). Durum ve animasyon tamamen yeni bileşende. | +2 |
| `src/App.tsx` | `isFactoryOpen` durumu; `<ContentFactoryPanel onClose onShowInGallery>` (v1 §4 ile aynı) | +6, ~1 değişen |
| `desktop/server/http.mjs` | **Yalnız** oynatıcı panelde gömülürse: ana sayfa CSP'sine `frame-src 'self'`; `/api/content-factory/compositions/*` için ayrı CSP (kompozisyon script'i ve `frame-ancestors 'self'`). 07 §2.3 **[D]**. | +6–10 (upstream dosyası) |
| `desktop/server/main.mjs` | Route kaydı, editör sunucusunu başlat/durdur uçları | +2–4 |
| Swift (`macos/…`) | Editör için ikinci `WKWebView` penceresi ve `postNativeAction('factoryEditor', {port})` | ~60–90 (Swift, upstream'de yok) |
| `Gallery.tsx`, `Controls.tsx`, CSS, `tailwind.config.js` | **Değişmiyor.** Kısayol çakışması Factory tarafında çözülür (§6, G1). | 0 |

### 4.2 Yeni dosyalar (`src/components/contentFactory/`)

| Dosya | İş | Satır (tahmin) |
|---|---|---|
| `ContentFactoryPanel.tsx` | Katman, 3 sütun düzeni, çalışma seçimi, kısayol kapsamı | 220 |
| `ContentFactoryLauncher.tsx` | 6 durumlu düğme + hızlı bakış kartı | 120 |
| `StepRail.tsx` | Sol dikey adımlar + maliyet özeti | 90 |
| `FactoryStepper.tsx` | Dar pencerede yatay adım çubuğu (yürüyen nokta) | 60 |
| `NextActionButton.tsx` | "Sıradaki eylem" | 40 |
| `PersistentPreview.tsx` | `<hyperframes-player>` sarmalayıcı, animatik/sahne modu, dinamik `import()` | 140 |
| `setup/StyleExplainer.tsx`, `setup/StyleRecipe.tsx`, `setup/StyleModeTabs.tsx`, `setup/BeatStrip.tsx` | Stil açıklaması, tarif + kilitler, 5 mod, tempo şeridi | 80 + 120 + 140 + 50 |
| `setup/TopicField.tsx` | Konu + Enhance + Geri al + öneri çipleri | 120 |
| `setup/PlannerPicker.tsx` | Sağlayıcı kartları, strateji, eleştirmen anahtarı | 100 |
| `plan/PlanReview.tsx`, `plan/SceneRow.tsx`, `plan/VideoToggle.tsx` | Plan listesi, satır, anahtar | 160 + 180 + 40 |
| `plan/PromptLibrary.tsx`, `plan/PromptTokens.tsx` | Kütüphane paneli, prompt içi renkli etiketler | 150 + 80 |
| `plan/AlternativesRow.tsx`, `plan/CriticNotes.tsx`, `plan/AnchorChips.tsx` | Alternatifler, eleştirmen, çapa çipleri | 70 + 80 + 60 |
| `plan/PlanCompare.tsx` | A/B/Birleşik görünümü | 150 |
| `CostMeter.tsx` | Canlı sayaç + yığılmış çubuk + tavan | 90 |
| `CostCart.tsx`, `CostGateDialog.tsx` | Ödeme sepeti, onay diyaloğu (v1 deseni) | 110 + 120 |
| `frames/CharacterSheets.tsx`, `frames/FrameInspector.tsx` | v1 (c) | 150 + 140 |
| `clips/ClipInspector.tsx`, `clips/ReferenceSlots.tsx`, `clips/ClipSettings.tsx`, `clips/RequestPreview.tsx` | Klip denetçisi | 160 + 110 + 120 + 50 |
| `VersionStrip.tsx` | Ortak sürüm şeridi | 60 |
| `SceneFilmstrip.tsx`, `BulkBar.tsx`, `UndoToast.tsx` | Şerit, çoklu seçim, toplu eylem, geri al | 120 + 60 + 40 |
| `CommandPalette.tsx`, `ShortcutHelp.tsx` | ⌘K, `?` | 140 + 50 |
| `montage/MontageStep.tsx`, `montage/LightTimeline.tsx`, `montage/EditorLauncher.tsx`, `montage/AgentEditBar.tsx` | Hafif düzenleme, editör penceresi, "Claude'a söyle" | 120 + 200 + 60 + 90 |
| `ProductionProgress.tsx`, `ResumeBanner.tsx`, `FinishedEpisode.tsx` | v1 (e) ve (g) | 120 + 40 + 100 |

Toplam yaklaşık 4.800 satır TSX (tahmin). Saf mantık `src/lib/contentFactory/` altında ve `tests/content-factory-*.test.mjs` ile testli: `planChecks.ts` (0..N kuralı dahil), `anchorCheck.ts`, `costEstimate.ts`, `timelineMath.ts`, `animaticFromPlan.ts`, `promptLibrary.ts` (etiket ekle/çıkar), `shortcutScope.ts`. Yaklaşık 900 satır ve testleri.

### 4.3 Ortak görsel parçalar
v1 §5'teki tablo geçerli (`PROMPT_INPUT_CLASS`, `promptGenerateClass`, `promptEnhanceClass`, `<dialog>` deseni, `Dropdown`, `useToast`, `ImageCompareDialog`, `lucide-react`). Yeni ikonlar: `Clapperboard`, `Sparkles`, `Wand2`, `Library`, `Lock`/`Unlock`, `SplitSquareHorizontal`, `Undo2`, `Command`.

### 4.4 Plan kurallarında değişiklik (06 §3)
- "`needsVideoModel=true` olan sahne sayısı 3–4 olmalı" kuralı → **bilgi**: `videoCount` raporlanır, engellemez.
- Aynı kural, 09 §5.2'deki `planChecks.ts` kural listesinde de "video sahne sayısı 3-4" olarak geçiyor. Orada da bilgiye çevrilmeli.
- Şemaya isteğe bağlı bir alan eklenir: `videoReason: string | null` (≤80 karakter). 09 §4.2'deki `libraryRefs: string[]` de eklenir.
- Stilsiz modda `beatIndex` isteğe bağlı olur ya da `-1` alır (karar: §6, G10).

### 4.5 Eklenen veri
Çalışma kaydına (03 §4 `content_factory_runs`) şunlar eklenir: `plannerConfig {providers, strategy, critic}`, `planVariants[]`, `criticFindings[]` (09 §5.1 biçimi; sahneye bağlı, durum: açık / uygulandı / yoksayıldı), `styleOverrides` (kilit durumları), `geminiCallCount` (bölüm başına sayaç), sahne başına `libraryRefs[]`, klip başına `clipSettings {model, durationSec, trim, aspect, resolution, seed?, audio, refs}`.

### 4.6 Montaj: üç katman
1. **Hafif düzenleme** (bizim): süre, yazı, efekt zamanı, ses seviyesi (v1 §f). Önizleme yine `<hyperframes-player>`.
2. **HyperFrames editörü, ayrı pencere (önerilen):** "Editörde aç" düğmesi `hyperframes preview --no-open --port <rastgele>` komutunu başlatır, Swift ikinci bir `WKWebView` penceresinde `127.0.0.1:<port>` adresini açar. Pencere kapanınca `--stop` çalışır. 07 §2.6 **[D]**: WKWebView'da tam açıldığı görüldü. Banana'nın CSP'sine dokunulmaz.
3. **AI satırı:** "Claude'a söyle: hook yazısını 0,2 sn erken getir". Claude CLI `--selection`/`--context` ile seçili öğeyi alır (07 §2.5), HTML'i düzenler ve `check` çalıştırır. Editör dosyayı yeniden yükler. Masaüstü uygulaması olmadan bu döngünün davranışı **doğrulanmadı**.

**Panelde gömme (alternatif):** Editörü katmandaki bir iframe'de açmak tek pencerede kalmayı sağlar. Ama `http.mjs:29` CSP'sine `frame-src http://127.0.0.1:*` gerekir (upstream dosyası) ve preview sunucusunda kimlik doğrulama yok (07 §2.3). Bu seçenek önerilmiyor.

---

## 5. Animasyon ve etkileşim tarifi

Hepsi CSS keyframe ya da `transition` ile yapılır, JS yalnız sayı tween'inde kullanılır. Yeni bağımlılık yok. Tailwind'de `tailwind.config.js`'e dokunmamak için keyframe'ler `contentFactory/factory.css` içinde durur ve bileşen tarafından import edilir. `@media (prefers-reduced-motion: reduce)` açıksa bütün animasyon ve geçişler kapanır, bilgi renk ve yazıyla yine iletilir. Sayaç ise doğrudan yeni değeri gösterir.

| Öğe | Tetik | Animasyon | Süre / eğri | Not |
|---|---|---|---|---|
| Düğme: plan yazılıyor | AI işi başladı | Halka döner (`rotate`) | 0,9 sn, doğrusal, sonsuz | Süre bilinmiyor |
| Düğme: ilerleme | `progress` olayı | `conic-gradient` yüzdesi (`@property --p`) | 300 ms geçiş | Safari 16.4+ `@property` destekler; yoksa anlık değişir |
| Düğme: onay bekliyor | Durum = onay | Amber `box-shadow` nabzı | 1,6 sn, ease-out, sonsuz | Tek sürekli dikkat çeken öğe |
| Düğme: bitti | Render bitti | ✓ `scale .4→1` yaylı + parlama süpürmesi | 0,6 sn + 2,4 sn × ≤3 | 10 sn sonra boşta görünümüne döner |
| Hızlı bakış kartı | 400 ms hover / odak | `opacity` + `translateY(-6px→0)` | 0,35 sn ease-out | Klavye ile de açılır |
| Adım geçişi | Adım değişti | Yeni adım numarası `pop`; bağlantı çizgisi `scaleX 0→1`; içerik `translateX(12px)→0` + `opacity` | 0,5 / 1,2 / 0,5 sn | Önizleme yerinde kalır, kaymaz |
| Tempo şeridi | Stil kartı görünür | Oynatma kafası şeritte kayar | Stilin süresi / 5 (≈6 sn), sonsuz | Ritmi "gösterir" |
| Enhance sonucu | Yanıt geldi | Eklenen metin vurgusu yeşilden söner | 1,2 sn | Geri al düğmesi 10 sn öne çıkar |
| Video/Durağan anahtarı | Tık / `V` | Arka plan rengi geçişi | 0,2 sn | Satırdaki fark anında değişir |
| Maliyet sayacı | Toplam değişti | Sayı tween'i (rAF) + `translateY(-3px)` lime zıplama; çubuk `flex-grow` geçişi | 0,4 sn | Tavan aşılırsa rozet amber olur |
| Animatik | Önizleme oynuyor | Ken-burns `scale`, hareket yolu, temasta beyaz flaş | Sahne süresi | Plan verisinden üretilir |
| Toplu eylem çubuğu | ≥1 seçim | `translateY(8px)→0` + `opacity` | 0,45 sn | Seçim kalkınca ters animasyon |
| Geri al toast'u | Geri alınabilir işlem | Aynı kayma; 6 sn sonra kapanır | 0,45 sn | `useToast` deseni |
| Şerit vurgusu | Önizleme oynarken | Oynayan sahneye lime `outline` | Sahne süresi | Önizleme ve liste eşlemesi |

Uygulamada `left`/`top` yerine `transform` kullanılmalı. Taslaktaki bazı demolar (oynatma kafası, dövüşçü noktaları) kısalık için `left` ile yazıldı.

---

## 6. Kendini grill et

Tasarımın zayıf yerleri, belirsiz kararlar ve kullanıcının kafasının karışacağı noktalar. Her sorunun altında karar önerisi var.

**G1. Factory katmanı açıkken klavye kimin?** `Controls` ve `Gallery` katmanın altında bağlı kalıyor ve kendi kısayollarını dinliyor. `Controls.tsx:1608` document üzerinde ⌘⇧E (Enhance, `:1587`) ve ⌘Z'yi ("galeriden silinen görseli geri al", `:1596`) yakalıyor. `Gallery.tsx` window üzerinde en az beş keydown dinleyicisi kuruyor (`:574, :779, :929, :1151, :1334`). Factory'de ⌘Z'ye basan kullanıcı, galeride görünmeyen bir silmeyi geri alabilir. Bu sessiz ve tehlikeli bir hata.
→ **Karar:** Factory, açıkken `window`'a **capture** aşamasında bir dinleyici ekler. Kendi kısayollarını işler, ⌘ ile başlayan bütün kısayolları (metin alanlarında ⌘C/V/X/A hariç) `stopPropagation` ile yutar. `shortcutScope.ts` testli olur. Gallery dinleyicilerinin koşulları tek tek okunmadı (doğrulanmadı). Daha kesin yol `App.tsx`'te Factory açıkken Controls'ü render etmemektir, ama bu prompt taslağını sıfırlayabilir (Controls'ün durumu nerede tutuluyor, doğrulanmadı).

**G2. "Tek kalıcı önizleme" panelde iframe istiyor. CSP'ye dokunmadan olur mu?** Hayır. `<hyperframes-player>` kompozisyonu Shadow DOM içindeki bir iframe'de açıyor (07 §2.1). `http.mjs:29` ise `frame-src`'yi yalnız YouTube'a açıyor. Editörü ayrı pencereye almak CSP'yi kurtarır ama oynatıcıyı kurtarmaz.
→ **Karar:** Oynatıcı panelde kalır, `http.mjs`'e yol bazlı küçük bir CSP ayrımı eklenir (yaklaşık 6–10 satır upstream). Editör ise ayrı pencerede açılır. Upstream'e dokunmak kabul edilmezse yedek plan v1'deki **B seçeneği** (`HtmlPreview`, iframe yok). Önizleme alanı aynı kalır, yalnız render'la birebirlik kaybolur.

**G3. Plan aşamasında yer tutuculu animatik gerçek bir değer mi, yoksa gösteriş mi?** Yazıların okunması, tempo, drop anları ve sahne süreleri yer tutucuyla da kontrol edilebilir; bunlar planın en çok hata yapılan yerleri. Görsel olmadığı için "güzellik" kontrolü yapılamaz.
→ **Karar:** Değerli, ama ucuz tutulur. Yer tutucu sahne no, ekran yazısı ve hareket türünü gösterir; ses yalnız vuruş tıkı ve müzik. TTS ilk sürümde yok. Animatik üretimi 2 sn'yi geçerse (ölçülmedi) plan ekranında otomatik değil, düğmeyle oluşturulur.

**G4. "Alternatif kare" ücretli, ama plan ekranı "ücretsiz adım" olarak biliniyordu. Kullanıcı şaşırır mı?**
→ **Karar:** Plan ekranında ücretli **tek** düğme bu olur ve fiyatı düğmenin üstünde yazar ("≈ $0,06 · onaylı"). Doğrudan çalışmaz, sepete eklenir. Sepet doluyken üst satırda "Sepet: 1 · $0,06" görünür. Kural: **ücretli her şey sepetten geçer, sepet de onaydan.**

**G5. "İki AI karşılaştır" gecikmeyi ikiye katlıyor. Eleştirmen ne zaman ve neyin üzerinde çalışmalı?**
→ **Karar:** Varsayılan akış "Claude taslak + Claude eleştiri + Claude düzeltme"dir: en fazla 1 tur, 3–5 çağrı (09 §5.1). Eleştirmen bütün planı tek çağrıda okur. Eleştirmene brif verilmez, yalnız plan JSON'u ve format kartı verilir; böylece yazarın gerekçesine kapılmaz. "Karşılaştır" seçeneğinde iki taslak paralel yazılır ve sonuçlar geldikçe sekmelere düşer; kullanıcı ilk gelen planla çalışmaya başlayabilir. Gemini'nin plan B'si ya da eleştirisi yalnız düğmeyle istenir.

**G5b. Efe'nin istediği "iki AI" (Claude + Gemini) varsayılan olarak kapalı. Bu, isteği boşa çıkarmıyor mu?**
→ **Karar:** Hayır, iki AI görevlerine göre ayrılıyor. Claude bütün metin işlerini kendiliğinden yapar. Gemini ise yalnız Claude'un yapamadığı ya da ikinci gözün gerçekten değer kattığı işlerde çalışır: reel izleme, kare ve klip kontrolü, ikinci eleştiri. Bu işler tek tıkla başlar ve bölüm başına ~10 çağrı sınırıyla sayaçta görünür. Gerekçe, 09 §1.7'deki hesap kapatma riski. 09'daki B planı (AI Studio API anahtarı) seçilirse bu kısıt kalkar ve Gemini adımları da kendiliğinden çalışabilir. Arayüz iki durumu aynı düğmelerle destekler; değişen yalnız "yalnız tıklamayla" etiketi.

**G6. 0 video sahnesi olunca bu hâlâ aynı ürün mü?** Kurala göre her şey ken-burns ve flaştan oluşan bir slayt gösterisi olur. Düello formatı için zayıf, ama bazı stiller (efsane anlatısı, liste) için doğru seçim.
→ **Karar:** 0'a izin verilir. Rozet bunu açıkça "slayt gösterisi" diye adlandırır ve stilin `recommendedVideoRange` alanı (yeni, isteğe bağlı) bilgi olarak gösterilir. Engel yok; bilgilendirme var.

**G7. Ücretli işlemlerde "geri al" olamaz. Kullanıcı ⌘Z'nin parayı geri getireceğini sanabilir mi?**
→ **Karar:** Geri al yalnız **seçim ve metni** geri alır: prompt düzenlemesi, anahtar değişikliği, sürüm seçimi, sahne silme/taşıma, eleştirmen notu uygulama. Üretilen görsel ve klip silinmez, eski sürüm olarak kalır, yani "sürüme dön" de bir geri alma sayılır. Ücretli işten sonra gelen toast'ta "Geri al" düğmesi **yoktur**, yerinde "Önceki sürüme dön" yazar. Gönderilmiş bir Wiro işini iptal etmek ayrı bir eylemdir ("İptal et", ücret kesilebilir; 03 §1).

**G8. Kilitli ve açık stil alanları kafa karıştırmaz mı? Kullanıcı kilidi neden açsın?**
→ **Karar:** Varsayılan kilitler stil dosyasından gelir, kullanıcı çoğu zaman dokunmaz. Kilidin üstünde tek satırlık bir ipucu var: "Kilitli = konu ne olursa olsun aynı kalır". Kilit değiştirmek stili değil yalnız **bu bölümü** etkiler. Kalıcı değişiklik "Özelleştir → Stil olarak kaydet" ile yapılır.

**G9. "Reel'den stil çıkar" telif ve hesap açısından güvenli mi?** Tarif çıkarmak (süreler, ritim, kamera dili) içerik kopyalamak değil. Ama reel'i indirip bir modele yüklemek platform şartlarına takılabilir, üstelik bu iş `agy` üzerinden yapılırsa 09 §1.7'deki hesap riski de devreye girer. Ayrıca reel'in açıklama ve yorum metni prompta konursa prompt enjeksiyonu riski doğar (09 §6.1).
→ **Karar:**
- Girdi yalnız bir video dosyasıdır; bağlantıdan otomatik indirme yok. Reel'in açıklama ve yorum metni prompta konmaz.
- Çıkarılan tarifte reel'den hiçbir görsel, ses ya da metin saklanmaz; yalnız sayılar ve kalıp tarifleri tutulur. Kaynak `sourceUrl` olarak not edilir.
- Ekranda "yalnız tarif çıkarılır" ve "tıklamayla · agy" rozetleri durur.
- Hukuki değerlendirme bu belgenin kapsamında değil (doğrulanmadı).

**G10. Stilsiz modda format kartı yok. Plan şeması, tempo şeridi ve doğrulama ne olacak?**
→ **Karar:** Planlayıcı önce bir "geçici format kartı" üretir (beats + pacing), sonra planı bu karta göre yazar. Geçici kart ekranda gösterilir ve "Stil olarak kaydet" ile kalıcı olabilir. Böylece şema ve ekranlar aynı kalır, `beatIndex` hep dolu olur. Doğrulama bandı, AI'nın kendi kurduğu tempoyu "bilgi" olarak gösterir.

**G11. Animatikteki hareket taslağı gerçek klipten çok farklı çıkarsa yanıltıcı olmaz mı?**
→ **Karar:** Animatikte her zaman "Taslak · gerçek klip farklı olur" etiketi durur. Yalnız kadraj, zamanlama ve temas anı için kullanılır. Bir klip üretildikten sonra "v1 ↔ animatik" karşılaştırması animatiğin ne kadar yanıldığını gösterir. Bu bir sonraki animatiklerin ayarı için de veri olur (ileride).

**G12. Üç sütun 720–1024 px pencerede sıkışmaz mı?**
→ **Karar:** 1024 px altında sağ denetçi bir **çekmeceye** dönüşür (seçim yapınca sağdan kayar). 760 px altında sol adımlar üstte yatay `FactoryStepper` olur. Önizleme her zaman görünür kalır ve en az 150 px genişlikte durur. Taslak 760 px'te çizildi ve okunuyor.

**G13. Seed ve son kare her modelde var mı? Denetçi model değişince ne yapar?**
→ **Karar:** Ayarlar model şemasından üretilir: Wiro'nun `get_model_schema` bilgisi önbelleğe alınır ve yalnız modelin desteklediği alanlar gösterilir. Seed 04'te yok, bu yüzden gizli başlar. Model değişince desteklenmeyen referans kutusu çizgili ve "bu modelde yok" olarak kalır, ama sessizce silinmez.

**G14. Canlı maliyet "tahmin". Kullanıcı rakama güvenip bütçeyi aşarsa?**
→ **Karar:** Sayaçta her zaman "örnek fiyat" ya da "son N işin ortalaması" yazar, kaynak tıklanınca görünür. Wiro ücreti iş bitince kesinleşir (v1 §d). Tavan aşımı yalnız tahminle değil, **kesinleşen + çalışan** toplamla da kontrol edilir. Video fiyatının önceden nasıl okunacağı v1'den beri açık (v1 Açık soru 1).

**G15. Galeride düzenlenen kare Factory'ye nasıl döner? Kalıcı önizleme bunu fark eder mi?**
→ **Karar:** v1'deki "Klasörden seç" yolu geçerli. Seçim yapılınca o kare yeni bir sürüm olur ve önizleme kendini yeniler. Otomatik bağlama yok, çünkü Gallery'ye dokunmak gerekir.

**G16. Altı durumlu düğme fazla mı? Kullanıcı amber ile kırmızıyı ayırt eder mi?**
→ **Karar:** Durumlar renk ve **yazıyla** ayrılır ("Onay bekliyor", "1 klip hata"). Renk körlüğünde de yazı okunur. Hareket yalnız bir durumda var (amber). Bitti parıltısı en fazla 3 kez döner.

---

## 7. Açık sorular (Efe'ye)

1. **CSP:** Kalıcı önizleme için `desktop/server/http.mjs`'e yol bazlı küçük bir CSP ayrımı (yaklaşık 6–10 satır upstream) kabul edilebilir mi? Kabul edilmezse önizleme iframe'siz HTML'e döner ve render ile birebir aynı olmaz.
2. **Varsayılan plan akışı:** Her planda kendiliğinden "Claude taslak → Claude eleştiri → Claude düzeltme" mi çalışsın (3–5 çağrı, 1–2 dk bekleme), yoksa tek çağrı yapılıp eleştiri bir düğmeye mi bırakılsın? Gemini'nin hangi yoldan bağlanacağı (`agy`, AI Studio ya da hiç) ayrı bir soru ve 09 Soru 1'de soruluyor; arayüz iki durumda da aynı.
3. **Ödeme sepeti:** Ücretli işler tek tek onay yerine bir sepette birikip tek onayla gitsin mi? Tek kare ya da tek klip denemesi bir tık daha uzar.
4. **Editör penceresi:** HyperFrames editörünü ayrı bir Banana penceresinde açmak için Swift tarafında ikinci pencere (yaklaşık 60–90 satır) yazılsın mı, yoksa ilk sürümde yalnız bizim hafif zaman çizelgemiz yeterli mi?
5. **Reel'den stil çıkarma:** Başkasının reel'ini (dosya olarak) Gemini'ye yükleyip yalnız tarif çıkarmak senin için kabul edilebilir mi, yoksa yalnız kendi videolarınla mı sınırlı kalsın? İkinci seçenek hem telif hem `agy` koşulları açısından daha temiz.

---

## 8. Doğrulanmayanlar

- 09'un kendi doğrulanmayanları bu tasarımı doğrudan etkiliyor: `agy`'de araç kısıtlamasının çalışması, 12 karenin tek çağrıda okunması, gerçek boyutta bir Seedance klibinin izlenmesi, kota dolunca dönen hata metni (Gemini sayacı ve hata durumu buna göre yazılacak).
- Sağlayıcı ayrıntıları 09'dan alındı, bu belgede yeniden denenmedi.
- 21st bileşenlerinin lisansları (arama sonuçlarında lisans alanı yok; kod indirilmedi).
- Seedance 2.5 720p fiyatı (≈ $0,25/sn, aradan tahmin) ve seed parametresinin varlığı.
- Plandan animatik üretmenin süresi ve hareket çıkarımının kalitesi.
- `Gallery.tsx` keydown dinleyicilerinin Factory açıkken tetiklenip tetiklenmediği; capture aşamasında yutmanın hepsini durdurduğu.
- Swift'te ikinci `WKWebView` penceresi ve sistem bildirimi köprüsü.
- `@property` ile halka animasyonunun Banana'nın WKWebView sürümünde çalışması. Taslak Playwright Chromium'da 760 px genişlikte açıldı; anahtarların maliyeti 3 → 5 video $4,70 → $7,20 ve 0 video $0,95 olarak güncellediği ve sekmelerin çalıştığı kontrol edildi. WKWebView'da açılmadı.
