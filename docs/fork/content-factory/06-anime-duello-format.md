# İlk test vakası: "Boğaz Düellosu", 30 sn dikey anime düello formatı

Tarih: 2026-10-30. Bu belge yalnız tasarım içeriyor; hiçbir üretim (ücretli ya da ücretsiz) çalıştırılmadı ve video indirilmedi.

İşaretler: **[K]** = kaynakta yazıyor (URL aşağıda), **[Ç]** = çıkarım, tasarım kararı ya da deneyim kuralı.

Amaç: Higgsfield Content Factory'nin mantığını yerelde yeniden kurmak (bkz. `01-higgsfield-arastirma.md`, `02-rea-analizi.md`, yalnız yerel kopya). Akış şu: trend reel → format kartı → konu → sahne planı → üretim → montaj. Hiçbir videoyu, karakteri ya da IP'yi kopyalamıyoruz. İki dövüşçü özgün; mekân gerçek ve tanınır: **İstanbul Boğazı**.

---

## 1. Kısa araştırma: "anime duel / fight edit / who would win" kısa videoları

Kaynak notu: Bu niş hakkında yazılı ve güvenilir kaynak az. Arama sonuçlarının çoğu araç satıcılarının blogları, şablon siteleri ve kopya sayfalar. Bu yüzden aşağıdaki sayılar kural değil, başlangıç değeri.

**Yapı**
- Format iki aileden besleniyor. Birincisi **"who would win" / versus**: iki karakter tanıtılıyor, özellikleri karşılaştırılıyor, dövüş gösteriliyor ve kazanan ilan ediliyor ya da yorumlara bırakılıyor. Bu kalıp Death Battle ve "VS battle board" kültüründen geliyor; tartışmayı yorumlara taşımak büyümenin ana motoru **[K]** (knowyourmeme Death Battle, vocal.media). İkincisi **fight edit / AMV**: müziğin vuruşuna kesilmiş hızlı kesmeler, impact frame, flash ve shake **[K]** (CapCut ve tutorial sayfaları).
- 2026'da AI ile üretilmiş anime dövüş klipleri viral oluyor; Seedance 2.x ile yapılan "Gojo vs Sukuna" yeniden yorumu bunun örneği. Öne çıkan özellikleri hızlı kesmeler, grafik impact pozları, dinamik açılar ve yakın çekimler **[K]** (primetimer). Bu klipler çoğunlukla mevcut IP'yi kullanıyor ve tepki çekiyor; MPA, Seedance'i telif ihlali nedeniyle kınadı **[K]** (Wikipedia Seedance). **Bizim için çıkarım: özgün karakter zorunlu, gerçek ve kamusal bir mekân ise serbest ve ayırt edici** **[Ç]**.

**Çekim süreleri ve tempo**
- Geçişler kısa tutuluyor: Shorts için 0,2–0,4 sn, hareketli müzikte 8–20 kare **[K]** (CapCut epic transitions, Scribd efekt listesi). Gerilim tırmanırken yaklaşık 0,3 sn'lik shake kullanılıyor **[K]** (Scribd).
- **Speed ramp:** Vuruşun hazırlık anı yavaşlatılıyor (yaklaşık %50), temastan hemen önce hızlandırılıyor (yaklaşık %125). Ramp ses tasarımına göre ayarlanıyor **[K]** (filmeditingpro).
- **Beat sync:** Güçlü vuruşlarda zoom, drop'ta flash kullanılıyor; velocity edit hız değişimlerini müziğe kilitliyor **[K]** (CapCut tutorial sayfaları).
- Bizim karar **[Ç]**: Sahneler 1,5–3 sn, ortalaması yaklaşık 2,5 sn. Kesmeler 140 BPM'lik bir vuruş ızgarasına (yaklaşık 0,43 sn) oturuyor. Video kliplerin içinde de 0,5–1 sn'lik mikro kesmeler var.

**Impact frame**
- Vuruş anına eklenen, çoğunlukla 2 renkli (siyah-beyaz ya da negatif) birkaç sert kare. Darbenin gücünü görsel olarak okutuyor **[K]** (ria-compute "Animatic Battle" rehberi, pantherdynamics). Speed line ve Doppler'li "whoosh" sesi birlikte kullanılırsa ara kare çizmeye gerek kalmıyor **[K]** (morphic anime SFX).

**Hook ve altyazı**
- İlk 3 sn belirleyici. Test şu: sessiz izlendiğinde yalnız görüntü ve yazı vaadi anlatabiliyor mu? **[K]** (opus.pro, teleprompter). Altyazı alttaki UI bandından yukarı alınıyor; tuval 1080×1920 ve yazı ile yüzler güvenli alanın içinde kalıyor **[K]** (nemovideo, postplanify safe zone).
- Düello niş'inde yaygın hook kalıpları **[Ç]**: "X vs Y: kim kazanır?", taraf seçtirme ("Avrupa mı Asya mı?"), sonuçtan başlama ("Bu vuruş Boğaz'ı ikiye böldü"), sayaç ya da güç göstergesi.

**Ses**
- Ses katmanları sunucu, müzik ve SFX: kısa ve bağıran sunucu repliği, drop'tan önce sessizlik, drop'ta bas ile beyaz flash, katana "shing", rüzgâr whoosh'u, kaya çatırtısı. Anime SFX kütüphaneleri bu sesleri sınıflandırıyor **[K]** (morphic anime SFX). Müzik telifsiz ya da lisanslı olmalı; popüler bir şarkı kullanılmamalı **[Ç]**.

**AI üretim tarafı**
- Önce durağan görsel üretip sonra hareketlendirmek, doğrudan metinden video üretmekten daha tutarlı sonuç veriyor **[K]** (Luma anime rehberi). Kimliği metinle değil referans görselle sabitlemek gerekiyor; her karakter önce tek başına test edilmeli **[K]** (mootion, snowball's newsletter). Büyük dönüşler ve çok karakterli sahneler kayma riskini artırıyor **[K]** (atlabs 2x2 grid). **Çıkarım: video sahnelerini kısa tutuyoruz, iki karakterin aynı karede olduğu yerleri azaltıyoruz** **[Ç]**.

---

## 2. Format kartı (genişletilmiş stil kaydı)

Higgsfield'in stil kaydındaki alanlar korunuyor: `{id, slug, title, description "a · b · c", tags, thumbnail, previewVideo, sourceUrl, views, likes}`. Biz bunlara `formatCard`, `stylePrompt`, `characterSheetStylePrompt` ve `negativePrompt` ekliyoruz. `sourceUrl`, `views` ve `likes` boş, çünkü bu stil tek bir reel'den değil, türün genel kalıplarından türetildi.

Mekân kararı **[Ç]**: Boğaz'ın simgeleri tek bir "kartpostal kompozisyonda" toplanıyor. Gerçek coğrafyada Rumeli Hisarı FSM Köprüsü'ne, Kız Kulesi ise Üsküdar açığına yakın. Sahnelerde bu mesafeler sıkıştırılıyor. Avrupa yakası (Ortaköy Camii, Rumeli Hisarı) bir dövüşçünün, Asya yakası (Kız Kulesi, Üsküdar) diğerinin tarafı. 15 Temmuz Şehitler Köprüsü ise iki yakayı birleştiren arena. Saat gün batımının son anı: köprünün ışıkları yeni yanmış, gökyüzü magenta-turuncu. Bu, anime aydınlatmasına güçlü bir kontra ışık veriyor.

```json
{
  "id": "local-style-bogaz-duellosu-v1",
  "slug": "bogaz-duellosu",
  "title": "Boğaz Düellosu",
  "description": "Sunset Bosphorus Bridge arena · two-shore anime duel · impact frames over the water",
  "tags": ["Sunset Bosphorus Bridge arena", "two-shore anime duel", "impact frames over the water", "anime", "versus", "istanbul"],
  "thumbnail": null,
  "previewVideo": null,
  "sourceUrl": null,
  "views": null,
  "likes": null,
  "formatCard": {
    "totalSeconds": 30,
    "aspectRatio": "9:16",
    "bpm": 140,
    "beats": [
      { "t_start": 0.0, "t_end": 2.0, "purpose": "hook: iki enerji köprünün ortasında çarpışır, sonuçtan başla", "shotType": "extreme wide → medium", "camera": "low angle from water level looking up at bridge deck", "motion": "video: fast push-in + 0.5s speed ramp into the clash", "textOverlay": "{hookText}", "audioCue": "silence 0.3s → bass hit + white flash on clash" },
      { "t_start": 2.0, "t_end": 4.5, "purpose": "dövüşçü A tanıtımı (Avrupa yakası)", "shotType": "medium full, hero pose", "camera": "3/4 low angle", "motion": "still: ken-burns push-in + wind particles", "textOverlay": "{A.name} · AVRUPA", "audioCue": "announcer names A; wind whoosh" },
      { "t_start": 4.5, "t_end": 7.0, "purpose": "dövüşçü B tanıtımı (Asya yakası)", "shotType": "medium full, hero pose", "camera": "3/4 low angle, mirrored", "motion": "still: ken-burns push-in + ember particles", "textOverlay": "{B.name} · ASYA", "audioCue": "announcer names B; fire crackle" },
      { "t_start": 7.0, "t_end": 9.0, "purpose": "versus kartı: güçlerin karşılaştırması, taraf seçtirme", "shotType": "diagonal split-screen, Bosphorus as the divider", "camera": "static", "motion": "still: zoom-punch on beat + shake", "textOverlay": "{A.power} vs {B.power}", "audioCue": "riser → 'VERSUS' stinger" },
      { "t_start": 9.0, "t_end": 11.5, "purpose": "ilk çarpışma (bridge cables)", "shotType": "wide → close", "camera": "tracking alongside the main cable", "motion": "video: two fighters sprint along cables, clash at mid-span", "audioCue": "beat drop #1 on contact" },
      { "t_start": 11.5, "t_end": 13.0, "purpose": "impact frame #1", "shotType": "close-up silhouette", "camera": "static, dutch angle", "motion": "still: 2-color impact frame, flash + shake 0.3s", "audioCue": "metal clang + bass" },
      { "t_start": 13.0, "t_end": 15.5, "purpose": "darbe sonucu: B geri savrulur", "shotType": "high angle wide", "camera": "top-down", "motion": "still: shake + slow zoom-out", "audioCue": "seagulls scatter, ferry horn" },
      { "t_start": 15.5, "t_end": 18.0, "purpose": "A üstünlük kurar, gerilim (yanlış son)", "shotType": "low angle wide", "camera": "from water surface", "motion": "still: parallax/ken-burns, rising particles", "textOverlay": "BİTTİ Mİ?", "audioCue": "music drops out, heartbeat" },
      { "t_start": 18.0, "t_end": 21.0, "purpose": "dönüş ve final çarpışması (above the water)", "shotType": "wide → extreme close", "camera": "orbit 90° max, then crash zoom", "motion": "video: B rises, both clash mid-air over the water", "audioCue": "beat drop #2, biggest bass" },
      { "t_start": 21.0, "t_end": 23.5, "purpose": "büyük impact frame, arka planda Kız Kulesi", "shotType": "wide silhouette", "camera": "static", "motion": "still: negative-color impact frame, zoom-punch + flash x2", "audioCue": "boom + 0.4s silence" },
      { "t_start": 23.5, "t_end": 26.5, "purpose": "sonrası: iki yakada iki ayakta dövüşçü, belirsizlik", "shotType": "symmetrical wide", "camera": "slow pull-back", "motion": "still: slow ken-burns pull-back + steam", "textOverlay": "KİM KAZANDI?", "audioCue": "ferry horn, low drone" },
      { "t_start": 26.5, "t_end": 30.0, "purpose": "cliffhanger + yorum CTA (seri kancası)", "shotType": "medium, mysterious third figure", "camera": "slow push-in", "motion": "still: ken-burns + light flicker", "textOverlay": "YORUMA YAZ: AVRUPA mı ASYA mı?", "audioCue": "announcer teaser line, music tail" }
    ],
    "hookPattern": "Sonuçtan başla + taraf seçtir: ilk karede iki enerji köprünün ortasında çarpışır; büyük yazı izleyiciye taraf sorar ('Avrupa mı Asya mı?'). İlk 2 sn'de hem mekân (köprü) hem çatışma (iki renk enerji) sessiz izlenince de anlaşılmalı.",
    "pacing": "Ortalama 2,5 sn/sahne, 11–12 sahne. 140 BPM ızgarasında kesme. İki drop (9,0 sn ve 18,0 sn). 15,5–18 arası kasıtlı yavaşlama (yanlış son), sonra en hızlı bölüm. Video kliplerin içinde 0,5–1 sn mikro kesme; hazırlıkta %50, temasta %125 speed ramp.",
    "captionStyle": "Hook ve ara başlıklar: kalın, sıkışık sans-serif (ör. Anton/Bebas benzeri, Türkçe glif destekli: İ ı Ş ş Ğ ğ Ç ç Ö ö Ü ü), beyaz dolgu + 8–10 px siyah kontur + hafif gölge, en fazla 2 satır ve satır başına 3–4 kelime, ekranın üstten %18–35 bandında. Anahtar kelime vurgusu: A'nın rengi turkuaz, B'nin rengi turuncu. Seslendirme altyazısı kelime kelime belirerek altın %22'sinin üstünde. Sağdaki %15 ve alttaki %20 boş (platform UI'ı). Yazı montajda eklenir, görsel modeline yazdırılmaz.",
    "colorGrade": "Gün batımı teal-orange: gökyüzü magenta→turuncu, su koyu lacivert ve altın yansımalı. A turkuaz/beyaz rim light, B turuncu/kırmızı rim light. Siyahlar ezilmiş, kontrast yüksek, hafif film grain. Impact frame'ler 2 renkli (siyah + krem) ya da negatif.",
    "transitions": "Vuruşta sert kesme; drop'ta 2 kare beyaz flash; ölçü başında zoom-punch (yaklaşık 110→100%, 6 kare); impact'te 0,3 sn shake; yalnız 7,0 ve 21,0 sn'de whip-pan blur. Yumuşak geçiş (dissolve) yok.",
    "sfxPalette": ["announcer_short_shout", "bass_hit_808", "white_flash_whoosh", "wind_whoosh_doppler", "fire_crackle_burst", "metal_cable_twang", "sword_clang_shing", "water_splash_big", "seagull_flock_scatter", "vapur_horn_low", "riser_1s", "heartbeat_low", "steam_hiss", "crowd_gasp_short"]
  },
  "stylePrompt": "Modern Japanese anime key visual, cel-shaded with crisp clean lineart, dramatic rim lighting, high contrast, painterly sky, speed lines when in motion, vertical 9:16 composition with subject in the middle third. Setting: Istanbul Bosphorus strait at the last minute of sunset, magenta-orange sky, dark navy water with golden reflections; the 15 Temmuz Şehitler (Bosphorus) Bridge — a long suspension bridge with two tall steel portal towers, sweeping main cables and diagonal zigzag hangers, its colorful LED lights just switched on; Ortaköy Mosque's white neo-baroque dome and two slender minarets at the European foot of the bridge; Rumeli Hisarı stone walls and round towers on the European hillside; Kız Kulesi (Maiden's Tower), a small white tower on a rock islet off the Asian shore; white-and-black Istanbul passenger ferries (vapur) on the water; seagulls; European shore on the left, Asian shore on the right.",
  "characterSheetStylePrompt": "Modern Japanese anime character design sheet, cel-shaded, crisp clean lineart, flat neutral light-grey background, even soft lighting, full body front view, side view and back view plus one close-up face, same outfit in every view, no background scenery.",
  "negativePrompt": "text, letters, captions, watermark, logo, signature, subtitles, existing anime characters, famous franchise costumes, celebrity likeness, photorealistic, 3D render, extra limbs, extra fingers, fused hands, deformed face, cross-eye, blurry, low resolution, jpeg artifacts, duplicate character, wrong bridge (cable-stayed bridge, Golden Gate red towers), generic skyscrapers replacing the historic skyline, flag, gore, blood"
}
```

`description` alanı Higgsfield'deki gibi "·" ile ayrılmış üç görsel anahtar ifadeden oluşuyor, `tags` de bu üç ifadeyle başlıyor. Beats içindeki `{hookText}`, `{A.name}` gibi yer tutucuları montaj adımı plandan dolduruyor **[Ç]**.

---

## 3. Bölüm planı için JSON şeması (Claude CLI `--json-schema`)

Model bağımsız: Wiro slug'ları, süre sınırları ya da çözünürlük şemada yok. Model seçimi orkestratörde yapılacak. `stylePrompt` ve `negativePrompt` sahne prompt'larına orkestratör tarafından ekleniyor; Claude'un bunları tekrar yazmaması gerekiyor. Şema Draft 2020-12 uyumlu ve sade tutuldu: `$ref`, `oneOf` ya da `pattern` kullanılmadı.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "ContentFactoryEpisodePlan",
  "type": "object",
  "additionalProperties": false,
  "required": ["title", "hookText", "language", "totalSeconds", "setting", "characters", "scenes", "nextEpisodeSuggestions"],
  "properties": {
    "title": { "type": "string", "maxLength": 80, "description": "Bölüm başlığı (paylaşım/kapak için)" },
    "hookText": { "type": "string", "maxLength": 40, "description": "İlk 2 sn'de ekranda kalın yazı; en fazla ~6 kelime" },
    "language": { "type": "string", "description": "Ekran yazısı ve seslendirme dili, ör. tr" },
    "totalSeconds": { "type": "number", "minimum": 15, "maximum": 300 },
    "setting": {
      "type": "object",
      "additionalProperties": false,
      "required": ["place", "timeOfDay", "sides"],
      "properties": {
        "place": { "type": "string" },
        "timeOfDay": { "type": "string" },
        "sides": {
          "type": "array",
          "description": "Her taraf bir karaktere bağlı mekân bölgesi",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": ["characterId", "label", "landmarks"],
            "properties": {
              "characterId": { "type": "string" },
              "label": { "type": "string" },
              "landmarks": { "type": "array", "items": { "type": "string" } }
            }
          }
        }
      }
    },
    "characters": {
      "type": "array",
      "minItems": 1,
      "maxItems": 4,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "name", "role", "signatureColor", "power", "identitySheetPrompt", "identityAnchors"],
        "properties": {
          "id": { "type": "string", "description": "kısa ve sabit, ör. char_poyraz" },
          "name": { "type": "string" },
          "role": { "type": "string", "enum": ["fighter_a", "fighter_b", "announcer", "mystery"] },
          "signatureColor": { "type": "string", "description": "hex, enerji ve vurgu yazı rengi" },
          "power": { "type": "string", "maxLength": 20, "description": "versus kartı için tek kelime güç" },
          "identitySheetPrompt": { "type": "string", "description": "characterSheetStylePrompt ile birleşip referans sayfası üretir; sahne/mekân içermez" },
          "identityAnchors": { "type": "array", "minItems": 3, "maxItems": 6, "items": { "type": "string" }, "description": "Her sahne prompt'unda tekrarlanacak kısa ve değişmez görsel ipuçları" }
        }
      }
    },
    "scenes": {
      "type": "array",
      "minItems": 6,
      "maxItems": 16,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "beatIndex", "durationSec", "imagePrompt", "referenceCharacterIds", "location", "needsVideoModel", "videoPrompt", "motionIfStill", "onScreenText", "voiceoverLine", "sfx"],
        "properties": {
          "id": { "type": "string", "description": "s01, s02 …" },
          "beatIndex": { "type": "integer", "minimum": 0, "description": "formatCard.beats içindeki sıra" },
          "durationSec": { "type": "number", "minimum": 0.8, "maximum": 6 },
          "imagePrompt": { "type": "string", "description": "Sahne içeriği (İngilizce). stylePrompt orkestratörce başa eklenir; burada tekrar edilmez. Yazı istenmez." },
          "referenceCharacterIds": { "type": "array", "maxItems": 2, "items": { "type": "string" } },
          "location": {
            "type": "object",
            "additionalProperties": false,
            "required": ["zone", "landmarksInFrame"],
            "properties": {
              "zone": { "type": "string", "enum": ["european_shore", "asian_shore", "bridge", "above_water", "split"] },
              "landmarksInFrame": { "type": "array", "minItems": 1, "items": { "type": "string" } }
            }
          },
          "needsVideoModel": { "type": "boolean" },
          "videoPrompt": { "type": ["string", "null"], "description": "needsVideoModel=true ise zorunlu; ilk kare = bu sahnenin görseli" },
          "motionIfStill": { "type": ["string", "null"], "enum": ["ken-burns-in", "ken-burns-out", "parallax", "shake", "zoom-punch", "impact-flash", "whip-pan", null], "description": "needsVideoModel=false ise zorunlu" },
          "speedRamp": { "type": ["string", "null"], "description": "isteğe bağlı, ör. '50%→125% at 1.2s'" },
          "onScreenText": { "type": ["string", "null"], "maxLength": 40 },
          "voiceoverLine": { "type": ["string", "null"], "maxLength": 90, "description": "Sunucu repliği; sahne süresine sığmalı (~2,5 kelime/sn)" },
          "sfx": { "type": "array", "items": { "type": "string" }, "description": "formatCard.sfxPalette içinden" }
        }
      }
    },
    "nextEpisodeSuggestions": {
      "type": "array",
      "maxItems": 3,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["title", "description"],
        "properties": {
          "title": { "type": "string", "maxLength": 60 },
          "description": { "type": "string", "maxLength": 200 }
        }
      }
    }
  }
}
```

Şemanın yapısal olarak garanti edemediği kurallar orkestratörde ya da Claude'a giden sistem prompt'unda kontrol edilecek **[Ç]**:
- `sum(durationSec)` değeri `totalSeconds` ± 0,5 olmalı.
- `needsVideoModel=true` olan sahne sayısı 3–4 olmalı.
- Video sahnesinde `videoPrompt` dolu, durağan sahnede `motionIfStill` dolu olmalı.
- `referenceCharacterIds` yalnız `characters[].id` değerlerini içermeli.
- Her sahnede en az bir tanınır Boğaz unsuru (`landmarksInFrame`) bulunmalı.

---

## 4. Örnek bölüm: "Boğaz Düellosu #1 — Poyraz vs Lodos"

Karakterler özgün. Adları Boğaz'ın iki rüzgârından geliyor: kuzeyden esen soğuk **Poyraz** ve güneybatıdan esen sıcak **Lodos**. Bu yerel bir motif; hiçbir anime karakterine dayanmıyor.

- Poyraz Avrupa yakasında; rengi turkuaz-beyaz, gücü rüzgâr ve şimşek.
- Lodos Asya yakasında; rengi turuncu-kırmızı, gücü ateş ve köz.
- Video sahneleri 3 tane: s01 hook, s05 kablolarda ilk çarpışma ve s09 su üstünde final.
- Toplam süre 30,0 sn.

```json
{
  "title": "Boğaz Düellosu #1 — Poyraz vs Lodos",
  "hookText": "AVRUPA mı ASYA mı?",
  "language": "tr",
  "totalSeconds": 30,
  "setting": {
    "place": "İstanbul Boğazı, 15 Temmuz Şehitler Köprüsü arena",
    "timeOfDay": "gün batımının son dakikası, köprü ışıkları yeni yanmış",
    "sides": [
      { "characterId": "char_poyraz", "label": "Avrupa yakası", "landmarks": ["Ortaköy Camii", "Rumeli Hisarı", "köprünün Avrupa kulesi"] },
      { "characterId": "char_lodos", "label": "Asya yakası", "landmarks": ["Kız Kulesi", "Üsküdar sahili", "köprünün Asya kulesi"] }
    ]
  },
  "characters": [
    {
      "id": "char_poyraz",
      "name": "POYRAZ",
      "role": "fighter_a",
      "signatureColor": "#2FE6D8",
      "power": "RÜZGÂR",
      "identitySheetPrompt": "Original anime fighter, young man around 20, lean athletic build, silver-white undercut hair swept back by wind, sharp ice-blue eyes, thin scar across left eyebrow; long navy-blue high-collar coat with teal inner lining and torn hem, white wrapped forearm bandages, dark grey cargo trousers, black boots; carries a slim curved glaive with a teal-glowing blade edge; teal-white wind energy swirls around his feet; calm, confident expression.",
      "identityAnchors": ["silver-white swept-back undercut", "ice-blue eyes, scar on left eyebrow", "navy high-collar coat with teal lining", "slim curved glaive with teal glowing edge", "teal-white wind energy"]
    },
    {
      "id": "char_lodos",
      "name": "LODOS",
      "role": "fighter_b",
      "signatureColor": "#FF7A1A",
      "power": "ATEŞ",
      "identitySheetPrompt": "Original anime fighter, young woman around 20, strong athletic build, long crimson-orange hair in a single thick braid with a brass ring at the end, amber eyes, small mole under right eye; black sleeveless combat jacket with gold rope-pattern trim, red sash belt, charcoal wide-leg trousers, wrapped ankles and black sandals-boots; heavy ember-orange gauntlets with glowing cracks on both forearms; orange fire embers float around her; fierce grin.",
      "identityAnchors": ["crimson-orange single thick braid with brass ring", "amber eyes, mole under right eye", "black sleeveless jacket with gold rope trim, red sash", "ember-orange glowing gauntlets on both forearms", "orange fire embers"]
    },
    {
      "id": "char_golge",
      "name": "???",
      "role": "mystery",
      "signatureColor": "#B48CFF",
      "power": "?",
      "identitySheetPrompt": "Original mysterious anime figure in full silhouette, tall, hooded long cloak with violet inner glow, face hidden in shadow except two faint violet eye glints, cloak tail fluttering; no visible weapon.",
      "identityAnchors": ["hooded silhouette", "violet inner glow on cloak", "two faint violet eye glints"]
    }
  ],
  "scenes": [
    {
      "id": "s01", "beatIndex": 0, "durationSec": 2.0,
      "imagePrompt": "Extreme low angle from the water surface looking up at the center span of the Bosphorus Bridge; Poyraz (left, teal-white wind aura) and Lodos (right, orange fire aura) leap at each other from the two main cables, a massive teal-vs-orange energy collision exploding at mid-span; diagonal hangers silhouetted against the magenta sunset; a vapur passing below; seagulls in the foreground.",
      "referenceCharacterIds": ["char_poyraz", "char_lodos"],
      "location": { "zone": "bridge", "landmarksInFrame": ["15 Temmuz Şehitler Köprüsü center span", "main cables", "vapur"] },
      "needsVideoModel": true,
      "videoPrompt": "Camera rushes upward from water level toward the bridge deck; both fighters leap from opposite main cables and collide at mid-span; on contact a shockwave ripples outward, bridge LED lights flicker, seagulls burst away; 0.5s slow-motion just before contact then snap to full speed; keep both characters' outfits and colors stable.",
      "motionIfStill": null,
      "speedRamp": "50% from 0.6s to 1.1s, then 125% into contact at 1.2s",
      "onScreenText": "AVRUPA mı ASYA mı?",
      "voiceoverLine": "Boğaz'da bu akşam sadece biri kalacak!",
      "sfx": ["riser_1s", "bass_hit_808", "white_flash_whoosh", "seagull_flock_scatter"]
    },
    {
      "id": "s02", "beatIndex": 1, "durationSec": 2.5,
      "imagePrompt": "Poyraz stands on top of a round stone tower of Rumeli Hisarı, coat whipping in the wind, glaive resting on his shoulder, teal wind spiralling around him; behind him the Bosphorus at sunset and the bridge's European tower in the distance; low 3/4 hero angle.",
      "referenceCharacterIds": ["char_poyraz"],
      "location": { "zone": "european_shore", "landmarksInFrame": ["Rumeli Hisarı tower and walls", "bridge European tower"] },
      "needsVideoModel": false, "videoPrompt": null, "motionIfStill": "ken-burns-in", "speedRamp": null,
      "onScreenText": "POYRAZ · AVRUPA",
      "voiceoverLine": "Avrupa yakasından… rüzgârın efendisi, Poyraz!",
      "sfx": ["wind_whoosh_doppler"]
    },
    {
      "id": "s03", "beatIndex": 2, "durationSec": 2.5,
      "imagePrompt": "Lodos crouches on the rock islet beside Kız Kulesi (Maiden's Tower), gauntlets glowing, embers rising, braid flicking; the white tower lit warm behind her, Üsküdar shoreline and the bridge's Asian tower in the distance across the water; mirrored low 3/4 hero angle.",
      "referenceCharacterIds": ["char_lodos"],
      "location": { "zone": "asian_shore", "landmarksInFrame": ["Kız Kulesi", "Üsküdar shoreline", "bridge Asian tower"] },
      "needsVideoModel": false, "videoPrompt": null, "motionIfStill": "ken-burns-in", "speedRamp": null,
      "onScreenText": "LODOS · ASYA",
      "voiceoverLine": "Asya yakasından… közün kızı, Lodos!",
      "sfx": ["fire_crackle_burst"]
    },
    {
      "id": "s04", "beatIndex": 3, "durationSec": 2.0,
      "imagePrompt": "Diagonal split composition divided by the Bosphorus water: upper-left Poyraz close-up with teal glow against the European shore and Ortaköy Mosque dome; lower-right Lodos close-up with orange glow against the Asian shore and Kız Kulesi; both glaring at each other; the bridge spans the diagonal as the dividing line.",
      "referenceCharacterIds": ["char_poyraz", "char_lodos"],
      "location": { "zone": "split", "landmarksInFrame": ["Ortaköy Camii", "Kız Kulesi", "Boğaziçi Köprüsü as divider"] },
      "needsVideoModel": false, "videoPrompt": null, "motionIfStill": "zoom-punch", "speedRamp": null,
      "onScreenText": "RÜZGÂR vs ATEŞ",
      "voiceoverLine": "Rüzgâr mı, ateş mi?",
      "sfx": ["riser_1s", "bass_hit_808"]
    },
    {
      "id": "s05", "beatIndex": 4, "durationSec": 2.5,
      "imagePrompt": "Tracking side view along one main cable of the Bosphorus Bridge: Poyraz sprints down the cable from the European tower, Lodos sprints up from the Asian side, sparks and wind trails behind them; the deck with car light trails below, the water and a vapur far beneath; sunset glow.",
      "referenceCharacterIds": ["char_poyraz", "char_lodos"],
      "location": { "zone": "bridge", "landmarksInFrame": ["main cable", "bridge towers", "vapur"] },
      "needsVideoModel": true,
      "videoPrompt": "Camera tracks alongside the main cable as both fighters run toward each other along it; glaive and gauntlet meet at mid-cable, the cable vibrates and the diagonal hangers twang; brief slow-motion at contact then sparks burst; no camera rotation more than 30 degrees.",
      "motionIfStill": null,
      "speedRamp": "100% → 50% at 1.6s → 125% at 1.9s",
      "onScreenText": null,
      "voiceoverLine": "Ve köprünün tam ortasında!",
      "sfx": ["metal_cable_twang", "sword_clang_shing", "bass_hit_808"]
    },
    {
      "id": "s06", "beatIndex": 5, "durationSec": 1.5,
      "imagePrompt": "Two-color impact frame, cream and black only: silhouettes of Poyraz's glaive and Lodos's gauntlet locked at the moment of contact, radial speed lines, shattered sky shards, the bridge tower's outline sharp behind them.",
      "referenceCharacterIds": ["char_poyraz", "char_lodos"],
      "location": { "zone": "bridge", "landmarksInFrame": ["bridge tower outline"] },
      "needsVideoModel": false, "videoPrompt": null, "motionIfStill": "impact-flash", "speedRamp": null,
      "onScreenText": null, "voiceoverLine": null,
      "sfx": ["sword_clang_shing", "white_flash_whoosh"]
    },
    {
      "id": "s07", "beatIndex": 6, "durationSec": 2.5,
      "imagePrompt": "High top-down angle: Lodos blasted backward, crashing onto the upper deck of a white-and-black vapur in the middle of the Bosphorus, splinters and embers spraying, a flock of seagulls exploding upward toward the camera; wake trail curving across golden-reflection water.",
      "referenceCharacterIds": ["char_lodos"],
      "location": { "zone": "above_water", "landmarksInFrame": ["vapur upper deck", "Bosphorus water", "seagulls"] },
      "needsVideoModel": false, "videoPrompt": null, "motionIfStill": "shake", "speedRamp": null,
      "onScreenText": null,
      "voiceoverLine": "Lodos vapura çakıldı!",
      "sfx": ["water_splash_big", "seagull_flock_scatter", "vapur_horn_low"]
    },
    {
      "id": "s08", "beatIndex": 7, "durationSec": 2.5,
      "imagePrompt": "Low angle from the water surface: Poyraz hovers above the strait, glaive raised, a towering teal waterspout spiralling up from the sea beside him; Ortaköy Mosque's dome and minarets and the bridge's European foot glowing behind; spray catching the last sunlight.",
      "referenceCharacterIds": ["char_poyraz"],
      "location": { "zone": "above_water", "landmarksInFrame": ["Ortaköy Camii", "bridge European foot", "Bosphorus water"] },
      "needsVideoModel": false, "videoPrompt": null, "motionIfStill": "parallax", "speedRamp": null,
      "onScreenText": "BİTTİ Mİ?",
      "voiceoverLine": "Bitti mi sanıyorsunuz?",
      "sfx": ["heartbeat_low", "wind_whoosh_doppler"]
    },
    {
      "id": "s09", "beatIndex": 8, "durationSec": 3.0,
      "imagePrompt": "Lodos bursting up off the vapur's deck in a column of orange fire, skimming low over the water toward Poyraz, a trail of steam where her fire touches the sea; Poyraz diving down to meet her with his glaive; mid-Bosphorus between both shores, bridge lights glowing above.",
      "referenceCharacterIds": ["char_poyraz", "char_lodos"],
      "location": { "zone": "above_water", "landmarksInFrame": ["Bosphorus water", "bridge lights", "both shores"] },
      "needsVideoModel": true,
      "videoPrompt": "Lodos launches from the ferry, skims over the water leaving a steam trail; Poyraz dives from above; camera orbits up to 90 degrees around them then crash-zooms into the clash point just above the water surface; water sprays outward in a ring; keep faces and outfits consistent with references.",
      "motionIfStill": null,
      "speedRamp": "100% → 40% at 2.2s → 140% at 2.6s",
      "onScreenText": null,
      "voiceoverLine": "Lodos geri dönüyor!",
      "sfx": ["fire_crackle_burst", "steam_hiss", "bass_hit_808", "water_splash_big"]
    },
    {
      "id": "s10", "beatIndex": 9, "durationSec": 2.5,
      "imagePrompt": "Negative-color impact frame: enormous teal-and-orange explosion dome on the water's surface, both fighters as tiny black silhouettes at its core, a ring wave racing outward; Kız Kulesi clearly silhouetted in the background on its islet; heavy radial speed lines.",
      "referenceCharacterIds": ["char_poyraz", "char_lodos"],
      "location": { "zone": "above_water", "landmarksInFrame": ["Kız Kulesi", "Bosphorus water"] },
      "needsVideoModel": false, "videoPrompt": null, "motionIfStill": "zoom-punch", "speedRamp": null,
      "onScreenText": null, "voiceoverLine": null,
      "sfx": ["bass_hit_808", "white_flash_whoosh", "crowd_gasp_short"]
    },
    {
      "id": "s11", "beatIndex": 10, "durationSec": 3.0,
      "imagePrompt": "Symmetrical wide shot after the clash: steam drifting over calm water, the Bosphorus Bridge spanning the top of the frame with flickering LED lights; Poyraz standing battered on the European quay near Ortaköy Mosque (left), Lodos standing battered on the Asian shore (right), both still on their feet facing each other across the water; deep dusk sky.",
      "referenceCharacterIds": ["char_poyraz", "char_lodos"],
      "location": { "zone": "split", "landmarksInFrame": ["Boğaziçi Köprüsü", "Ortaköy Camii", "Asian shore"] },
      "needsVideoModel": false, "videoPrompt": null, "motionIfStill": "ken-burns-out", "speedRamp": null,
      "onScreenText": "KİM KAZANDI?",
      "voiceoverLine": "İkisi de ayakta…",
      "sfx": ["steam_hiss", "vapur_horn_low"]
    },
    {
      "id": "s12", "beatIndex": 11, "durationSec": 3.5,
      "imagePrompt": "Medium shot from below: on the very top of the bridge's European tower, a hooded figure in a long cloak with violet inner glow watches the two fighters below, cloak fluttering, two faint violet eye glints; city lights of both shores twinkling, first stars in the sky.",
      "referenceCharacterIds": ["char_golge"],
      "location": { "zone": "bridge", "landmarksInFrame": ["bridge European tower top", "city lights of both shores"] },
      "needsVideoModel": false, "videoPrompt": null, "motionIfStill": "ken-burns-in", "speedRamp": null,
      "onScreenText": "YORUMA YAZ: AVRUPA mı ASYA mı?",
      "voiceoverLine": "Ama köprünün tepesinde… biri daha var.",
      "sfx": ["heartbeat_low", "wind_whoosh_doppler"]
    }
  ],
  "nextEpisodeSuggestions": [
    { "title": "Boğaz Düellosu #2 — Köprünün Gölgesi", "description": "Kulenin tepesindeki mor ışıklı figür iner ve iki rakibi FSM Köprüsü'ne çağırır; Poyraz ile Lodos ilk kez aynı tarafta durmak zorunda kalır." },
    { "title": "Rövanş: Kız Kulesi'nde Gece Yarısı", "description": "Lodos kendi sahasında, Kız Kulesi'nin çevresinde rövanş ister. Gece, ay ışığı ve fener ışığı altında su üstünde ikinci düello." },
    { "title": "Rumeli Hisarı Kuşatması", "description": "Poyraz eski surları kalesine çevirir; Lodos vapur filosuyla Avrupa yakasına çıkarma yapar. Tek sahne, tek kazanan." }
  ]
}
```

**Maliyet notu [Ç]:** 12 sahnede 12 görsel (3'ü ilk kare ve video girdisi), 3 kısa video ve 3 karakter sayfası var. Toplam 7,5 sn video gerekiyor. Ancak birçok video modeli en az 4–5 sn'lik klip üretiyor; bu yüzden 3 × 5 sn üretilip montajda kırpılacak. Durağan sahnelerin hareketi (ken-burns, shake, zoom-punch, impact-flash, parallax) montaj motorunda yapılıyor ve model maliyeti yok. Bütçe izin verirse 4. video adayı s11; buharın akışı ve köprü ışıklarının titremesi düşük riskli bir hareket.

---

## 5. Kalite kontrol listesi

**Karakter tutarlılığı**
- [ ] Her karakterin `identityAnchors` maddeleri (saç, göz, kıyafet, silah, enerji rengi) karakterin göründüğü her sahnede mevcut. Bir sahnede 1'den fazla madde kayıksa sahne yeniden üretilir.
- [ ] Poyraz her zaman turkuaz, Lodos her zaman turuncu. Renkler hiçbir sahnede yer değiştirmiyor, özellikle ikisinin birlikte olduğu s01, s04, s05, s09 ve s11'de.
- [ ] Video sahnelerinde ilk kareden son kareye yüz ve kıyafet kaymıyor; 90°'den büyük dönüş yok.
- [ ] Hiçbir karakter bilinen bir anime karakterine ya da kostümüne benzemiyor (kör test: "bu kim?" sorusuna tanıdık bir isim gelmemeli).

**Mekânın tanınırlığı**
- [ ] Köprü asma köprü: iki çelik portal kule ve çapraz (zikzak) askılar var. Kırmızı kuleli ya da eğik askılı bir köprüye dönüşmemiş.
- [ ] Kız Kulesi adacıktaki küçük beyaz kule; s03 ve s10'da tanınıyor.
- [ ] Ortaköy Camii'nin beyaz kubbesi ve iki ince minaresi s04, s08 ve s11'de tanınıyor.
- [ ] Vapur beyaz-siyah İstanbul vapuru; yolcu gemisi ya da yat değil.
- [ ] Avrupa solda, Asya sağda; bu düzen bütün bölüm boyunca bozulmuyor.
- [ ] Hiçbir sahnede uydurma gökdelen silueti tarihi siluetin yerini almamış.

**Hook ve yazı (mobil)**
- [ ] Sessiz izlemede ilk 2 sn köprü + iki renkli çarpışma + "AVRUPA mı ASYA mı?" yazısıyla anlaşılıyor.
- [ ] Hook yazısı telefonda kol boyu mesafeden okunuyor: 1080 px genişlikte yaklaşık 90–110 px yükseklik, kontur var ve en fazla 2 satır.
- [ ] Türkçe karakterler (İ, ı, Ş, Ğ) doğru: font glifleri tam, "mı" küçük harfle yazılmış.
- [ ] Yazılar sağdaki %15'lik ve alttaki %20'lik UI bandına girmiyor; yüzlerin üstüne binmiyor.
- [ ] Görsellerde modelin uydurduğu yazı ya da filigran yok; bütün yazılar montajda ekleniyor.

**Tempo**
- [ ] Toplam 30,0 sn ± 0,5; hiçbir sahne 3,5 sn'yi geçmiyor (s12 hariç).
- [ ] Kesmeler 140 BPM ızgarasına oturuyor; drop'lar 9,0 sn ve 18,0 sn'de.
- [ ] 15,5–18 arasındaki yavaşlama hissediliyor ve sonrasında tempo belirgin şekilde artıyor.
- [ ] Durağan sahneler de canlı görünüyor; arka arkaya iki sahne aynı hareket türünü kullanmıyor.

**Ses senkronu**
- [ ] Bas vuruşu ve beyaz flash temas karesiyle aynı karede (±1 kare); s01, s05, s06, s09 ve s10'da kontrol edilecek.
- [ ] Sunucu replikleri sahne süresine sığıyor (yaklaşık 2,5 kelime/sn) ve bir sonraki kesmeye taşmıyor.
- [ ] Türkçe TTS doğal: aksan ya da yanlış vurgu varsa replik yeniden üretilir.
- [ ] Müzik telifsiz ya da lisanslı; vapur düdüğü ve martı sesi müziği bastırmıyor.
- [ ] Ses seviyeleri: sunucu yaklaşık -14 LUFS (entegre); SFX zirveleri -1 dBTP'yi geçmiyor.

---

## Kaynaklar

- Speed ramp: https://www.filmeditingpro.com/?p=30439
- Impact frame ve dövüş temposu: https://ria-compute.csir.co.za/?p=13007 , https://pantherdynamics.yolasite.com/panther-dynamics-blog/impactframespw
- Anime SFX sınıfları: https://morphic.com/resources/sounds/anime-sound-effects
- Geçiş süreleri ve beat sync: https://www.capcut.com/resource/epic-transitions-template-tutorial , https://www.scribd.com/document/971083505/Effects , https://grandavehousing.calpoly.edu/news/velocity-edit-in-capcut-a
- Hook ve ilk 3 sn: https://www.opus.pro/blog/viral-tiktoks-first-3-seconds-2026 , https://teleprompter.com/blog/tiktok-3-second-rule , https://www.opus.pro/blog/tiktok-hook-formulas
- Altyazı ve güvenli alan: https://www.nemovideo.com/blog/add-text-to-video-hooks-captions , https://postplanify.com/tools/tiktok-safe-zone-checker
- Versus / who-would-win kökeni: https://amp.knowyourmeme.com/memes/subcultures/death-battle , https://vocal.media/geeks/versus-sites-and-battle-boards-rbcz0200
- AI anime dövüş trendi ve telif tartışması: https://www.primetimer.com/features/seedance-2-0-uses-ai-to-reimagine-gojo-and-sukuna-s-epic-fight-dividing-anime-fans , https://en.wikipedia.org/wiki/Seedance , https://www.atlascloud.ai/blog/tips/seedance-2.0-pokemon
- Önce durağan görsel, sonra video ve karakter tutarlılığı: https://lumalabs.ai/news/ai-anime-video-generators-creators , https://mootion.com/ugc/en/use-case/character-first-ai-video-workflow , https://www.atlabs.ai/blog/2x2-grid-method-consistent-ai-video-tutorial , https://snowballs-newsletter.beehiiv.com/p/how-to-make-100-consistent-ai-characters-across-every-scene
