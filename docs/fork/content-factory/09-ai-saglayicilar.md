# Content Factory: AI sağlayıcıları (Claude + Google AI Pro), enhance ve prompt kütüphanesi

Tarih: 2026-10-31. Dal: `efe/studio-upgrades` @ b63b69d. Kod değişmedi, commit yok, Wiro çağrısı yok. Satır numaraları bu commit'e göre.

İşaretler: **[D]** = bu makinede ya da kodda doğrulandı (komut, dosya:satır ya da kaynak verildi). **[K]** = resmî ya da üçüncü taraf kaynakta yazıyor (URL aşağıda). **[Ö]** = öneri / tasarım kararı. **doğrulanmadı** = denenmedi ya da kaynakta yok.

---

## Özet (teknik olmayan)

1. **Bilgisayardaki "Gemini CLI" artık AI Pro aboneliğinle çalışmıyor.** Google, 18 Haziran 2026'da kişisel hesaplar (ücretsiz, AI Pro, Ultra) için Gemini CLI'yi kapattı ve yerine **Antigravity CLI (`agy`)** geldi. Senin makinende `agy` zaten kurulu ve Google hesabınla girişli; Gemini 4 Argon ve Gemini 3.8 Flash modelleri listeleniyor.
2. **`agy`, Claude CLI ile neredeyse aynı şekilde kullanılabiliyor.** Arka planda tek soru sorup yanıtı JSON olarak alma ve yanıtı bir şemaya zorlama özellikleri var. Abonelikle 4 küçük deneme yaptım: "merhaba" + şema, bir görseli okuma ve 2 saniyelik bir videoyu izleme. Hepsi çalıştı ve para ödenmedi, yalnız AI Pro kotandan düştü.
3. **Asıl risk kullanım koşulları.** Google'ın Antigravity koşullarının 6. maddesi, servise "üçüncü taraf yazılımla" erişmeyi yasaklıyor ve hesabı kapatma sebebi sayıyor. Banana Studio'nun `agy`'yi kendi başına çalıştırması bu tanıma girebilir. Forumdaki "yerel, kişisel kullanım sorun değil" yanıtları resmî rozeti olmayan hesaplardan geliyor ve hukuki yorum olmadığını söylüyor. Önerim: Gemini'yi yalnız sen bir düğmeye bastığında, az sayıda ve yalnız video/görsel anlama işlerinde kullanmak. Hesabını riske atmak istemezsen B planı: Google AI Studio API anahtarı (Flash'ın ücretsiz katmanı var, ama o katmanda gönderdiğin içerik Google'ın ürün geliştirmesinde kullanılıyor).
4. **İş bölümü: Claude yazar, Gemini bakar.** Planı, sahne promptlarını, seslendirme metnini ve şemaya uygun JSON'u Claude (abonelik) üretir. Referans reel'den stil kartı çıkarmayı, üretilen kareleri ve klipleri "gözle" kontrol etmeyi Gemini yapar. Planın eleştirisi ("ikinci görüş") için iki sağlayıcı da kullanılabilir.
5. **Enhance özelliği Content Factory'ye bağlanabiliyor, ama mevcut düğme olduğu gibi kullanılamıyor.** Bugünkü Enhance tek bir görsel ya da video promptu yazmak için kurulmuş ve tarayıcıda çalışıyor. Konu metnini iyileştirmek ayrı bir iş. Bu yüzden Content Factory'nin kendi sunucu modülüne "konuyu iyileştir" ve "sahne promptunu iyileştir" adımları ekleniyor. Upstream dosyalarına dokunulmuyor.
6. **Prompt kütüphanesi yerel bir JSON koleksiyonu olur.** Kamera hareketleri, lens, ışık, kurgu kalıpları ve anime efektleri birer kart olarak tutulur. Planlayıcı, konuya uyan 10-20 kartı seçip Claude'a "bunları kullanabilirsin" diye verir. Higgsfield kütüphanesini verdiğinde, bir içe aktarma ekranı onu aynı biçime çevirir. Başlangıç için MIT lisanslı iki açık kaynak var.
7. **Plan kalitesi için dört adım:** taslak → eleştiri → düzeltme, şema kontrolü ve otomatik onarım, istenen sahnelerde 2-3 alternatif, karakter kimliklerinin her sahne promptuna kilitlenmesi. Hepsi Claude aboneliğiyle, ücretsiz.
8. **Sıradaki adım:** `agy`'de araç kısıtlamasının (dosya yazma, web, tarayıcı araçlarını kapatma) çalıştığını doğrulamak ve gerçek boyutta bir Seedance klibiyle video izleme denemesi yapmak. İkisi de kodlamadan önce yapılmalı.

---

## 1. Google AI Pro'yu yerelde kullanma

### 1.1 Bu makinedeki durum [D]

| Kontrol | Sonuç |
|---|---|
| `which gemini` | `~/.nvm/versions/node/v24.14.1/bin/gemini`, sürüm **0.43.0** |
| `~/.gemini/settings.json` → `selectedType` | `oauth-personal` (yalnız bu anahtar okundu) |
| `which agy` | `~/.local/bin/agy`, sürüm **1.4.11** (changelog 1.4.12'yi gösteriyor, güncelleme mevcut) |
| `~/.gemini/antigravity-cli/` | `antigravity-oauth-token` dosyası var (**okunmadı**, yalnız `ls`), `settings.json` (115 bayt; yalnız `model` anahtarı okundu: `"Gemini 3.5 Flash (Medium)"`, eski bir değer) |
| `/Applications` | `Antigravity.app`, `Antigravity IDE.app`, `Gemini.app` |
| `agy models` (çıkarım yapmaz, yalnız liste) | `gemini-4-argon-{low,medium,high}`, `gemini-3.8-flash-{low,medium,high}`, `claude-opus-5-5-*`, `claude-sonnet-5-5-*`, `gpt-oss-120b-medium` |

`agy models`'ın liste döndürmesi, hesabın girişli olduğunu gösteriyor. Giriş, Google Cloud değil kişisel OAuth (abonelik). 1.4.11 changelog'u, Google Cloud ile girişte "abonelik ya da Pay As You Go" seçimi eklendiğini söylüyor. Kişisel girişte bu seçim yok, yani ücretli faturalama riski görünmüyor (Cloud girişi yapılırsa yeniden kontrol edilmeli).

`agy models` listesinde Claude Opus/Sonnet de var (Google kotasından). Bunlar Claude aboneliğinle çakışıyor; Content Factory'de kullanılmaları önerilmez.

### 1.2 Gemini CLI emekli, yerine `agy` [K]

- geminicli.com kota sayfasının üst bandı: *"Gemini CLI was replaced by Antigravity CLI on June 18th, 2026"*, "Unpaid tier and Google One users" için. Aynı sayfa Gemini CLI'nin *"not been optimized for Gemini 4 Argon"* olduğunu yazıyor. https://geminicli.com/docs/resources/quota-and-pricing/
- Üçüncü taraf özet: 18 Haziran'dan itibaren Gemini CLI, ücretsiz, AI Pro ve Ultra kişisel hesaplara hizmet vermiyor ve geçiş süresi yok. https://pasqualepillitteri.it/en/news/3422/antigravity-cli-agy-install-migrate-gemini-cli
- **Sonuç [Ö]:** Bu belgedeki bütün "Gemini (abonelik)" önerileri `agy` demek. Gemini CLI 0.43.0 kurulu kalabilir, ama Content Factory onu kullanmamalı. Eski sayfadaki "AI Pro: 1.500 istek/gün" rakamı emekli CLI'ye ait; `agy` için geçerli değil.

### 1.3 Modeller ve limitler

| Konu | Bilgi | Durum |
|---|---|---|
| Modeller | Gemini 4 Argon (low/medium/high), Gemini 3.8 Flash (low/medium/high) | [D] `agy models` |
| Efor | Model adına gömülü (`gemini-3.8-flash-low`). `--effort` bayrağı da var: yardım metni `low…max`, doküman `low/medium/high` diyor. **[Ö]** Efor model adıyla seçilsin, `--effort` kullanılmasın. | [D] yardım + [K] doküman |
| Kota yenilenmesi | Pro ve Ultra için "quotas that refresh every five hours", "highest, most generous rate limits" (2025-12-05 tarihli Google blogu; CLI'den söz etmiyor) | [K] https://blog.google/feed/new-antigravity-rate-limits-pro-ultra-subsribers/ |
| Mutlak rakam | Google yayımlamıyor. Bir forum kullanıcısı OAuth'lu CLI için "24 saatte 200 istek" bildirmiş. | **doğrulanmadı** (anekdot) https://discuss.ai.google.dev/t/usage-quotas-as-of-last-month-or-so-has-made-gemini-ai-pro-with-cli-and-antigraivity-worthless/144049 |
| Headless kota | Headless çalıştırmalar etkileşimli oturumla aynı AI Pro kotasını kullanıyor (forum yanıtı, rozetsiz) | [K] zayıf, https://discuss.ai.google.dev/t/is-google-ai-pro-antigravity-cli-automation-with-codex-permitted/187241 |
| **Çağrı başına gerçek maliyet** | En basit soru bile **6.989 girdi token'ı** tüketti (agent sistem promptu + 60 araç tanımı), 509 çıktı (481'i düşünme). Görsel/video okuma bir araç turu daha ekliyor. Kota hızlı erir; tek istekte çok iş yaptırmak gerekir. | [D] deneme 1 |

### 1.4 Headless kullanım: `agy` ile `claude` karşılaştırması

| Yetenek | Claude CLI (bugün, `claudeCli.mjs`) | `agy` 1.4.11 | Kaynak |
|---|---|---|---|
| Tek seferlik çalıştırma | `-p` | `-p` / `--print` / `--prompt` | [D] `agy --help` |
| Çıktı | `--output-format stream-json` | `text`, `json`, `stream-json` | [D] |
| Girdi stdin'den | `--input-format stream-json`, metin + **base64 görsel** blokları (`claudeCli.mjs:86-93`) | `--input-format stream-json`, **yalnız metin bloğu**: *"`text` is the only supported block type"*; başka blok türü oturumu hata ile bitirir. stdin modunda `-p` ile verilen prompt yok sayılır. | [K] https://antigravity.google/docs/cli/headless/ |
| Şema | `--json-schema` | `--json-schema` (metin, dosya yolu ya da ilkel tip). Sonuç `structured_output`'ta, `response` aynı içeriğin metni. stream-json'da yalnız son `result` olayına uygulanır. | [D] deneme 1, [K] doküman |
| Görsel/video girdisi | stdin'de base64 | Dosya olarak çalışma klasörüne konur, model `view_file` aracıyla okur (olayda adı `read_file`). PNG ve MP4 okundu. | [D] deneme 3-4 |
| Araçları kapatma | `--tools ''`, `--strict-mcp-config`, `--safe-mode` (`claudeCli.mjs:104`) | **Yok.** 60 araç yüklü: `write_to_file`, `replace_file_content`, `run_command`, `search_web`, `read_url_content`, `open_browser_url` ve diğer tarayıcı araçları, `generate_image`, `send_message`, `schedule`, `run_workflow`, `call_mcp_tool`, `invoke_subagent`… İzinsiz araçlar "soft-deny" ile reddediliyor (çalışma `0` ile biter, stderr'e not düşer). `--settings '{"permissions":{"deny":[...]}}'` bayrağı kabul ediliyor, ama deny kuralının gerçekten uygulandığı **doğrulanmadı** (bkz. 1.5). | [D] deneme 2-3, [K] https://antigravity.google/docs/cli/reference/ |
| Sistem promptu | `--system-prompt` | **Yok** (yalnız `--agent`, doküman sistem promptu bayrağı listelemiyor). Talimat kullanıcı mesajının başına konur. | [D] yardım, doğrulanmadı: özel agent tanımı |
| Zaman aşımı | süreç tarafında 240 sn (`claudeCli.mjs:12`) | `--print-timeout`: yardım `0s` (sınırsız), doküman `5m` diyor → **her zaman açıkça verilmeli**. Sonuçta `finished_reason: print_timeout` alanı (1.4.11 changelog). | [D] yardım, [K] doküman/changelog |
| Sonuç alanları | `result`, `structured_output`, `usage`, `rate_limit_event` | `conversation_id`, `status` (`SUCCESS`/`ERROR`/`CANCELED`/`INTERRUPTED`/`INVALID`/`WAITING`/`RUNNING`), `response`, `error`, `duration_seconds`, `num_turns`, `structured_output`, `json_schema`, `usage{input_tokens,output_tokens,thinking_tokens,cache_read_tokens,total_tokens}` | [D] deneme 1 |
| Çıkış kodları | — | Doküman: `0` başarı, `1` hata (bilinmeyen model, bozuk stdin), `2` kontrol olayı/slash komutu. Changelog: model/agent hatasında `3` + `AGY_ERROR` satırı. **[Ö]** Çıkış koduna değil `result.status`'a bakılsın. | [K] çelişkili |
| Kimlik | Keychain, `USER` gerekli (`claudeCli.mjs:24-31`) | `~/.gemini/antigravity-cli/antigravity-oauth-token`. Girişsiz çalıştırma beklemeden *"authentication required"* hatasıyla çıkar. Minimal ortamla (`PATH`, `HOME`, `USER`, `TMPDIR`, `LANG`) çalıştı. | [D] deneme 1, [K] doküman |
| Kota/limit hata metni | `rate_limit_event` + metin kalıpları (`claudeCli.mjs:108-130`) | Dokümanda yok. | **doğrulanmadı** |

### 1.5 Yapılan denemeler [D]

Dördü de boş bir `mktemp -d` klasöründe, `env -i` ile minimal ortamda, `gemini-3.8-flash-low` modeliyle, `--disable-slash-commands --print-timeout 90s` bayraklarıyla çalıştı. Her deneme sonrası klasör silindi. Para ödenmedi, AI Pro kotasından düştü.

| # | Ne | Sonuç | Süre |
|---|---|---|---|
| 1 | "Merhaba de, modelin adını yaz" + 2 alanlı `--json-schema`, `--output-format json` | `status: SUCCESS`, `structured_output: {"model":"Gemini 3.8 Flash","selam":"Merhaba!"}`, 6.989 girdi token'ı | 12 sn (model 7,4 sn) |
| 2 | Klasördeki 64×64 kırmızı PNG, "baskın renk" | Model `run_command`'ı denedi, izin olmadığı için reddedildi; `structured_output` boş, çıkış `0`. stderr: *"a tool required the "command" permission that headless mode cannot prompt for, so it was auto-denied"* | 6 sn |
| 3 | Aynı PNG, "dosya görüntüleme aracını kullan" + `--settings '{"permissions":{"deny":["command(*)"]}}'` | `read_file` çalıştı, `{"renk":"red"}` | 18 sn |
| 4 | ffmpeg ile üretilmiş 2 sn'lik, 3 KB MP4 (1 sn kırmızı, 1 sn mavi) | `read_file`, `{"izlenebildi":true,"renkler":["red","blue"]}` | 9 sn |

Çıkarımlar:
- Deneme 2: Başarısız araç çağrısı **çıkış kodunu bozmuyor** ve sonuç `SUCCESS` olabiliyor. Sarmalayıcı, `structured_output`'un boş olmasını hata saymalı.
- Deneme 4 yalnız sentetik ve çok küçük bir dosyayla yapıldı. Gerçek bir Seedance klibi (5 sn, birkaç MB, 9:16) ve 30 sn'lik bir referans reel **denenmedi**. Klip düzeyinde kalite kontrolü, bu deneme yapılmadan vaat edilmemeli.
- Deny kuralının etkisi **kanıtlanmadı**, `command(*)` dahil. Deneme 3-4'te hem `command(*)` deny kuralı verildi hem de prompta "kabuk komutu değil, dosya görüntüleme aracını kullan" yazıldı. Modelin `read_file` seçmesinin hangisinden kaynaklandığı belli değil. Deneme 2'deki ret ise varsayılan izin politikasından geldi, bizim kuraldan değil. `write_to_file`, `search_web`, `open_browser_url` gibi komut dışı araçların deny sözdizimi de denenmedi. 1.6'daki güvenlik modeli bu kurallara dayandığı için kodlamadan önce ilk yapılacak iş bu.

### 1.6 `geminiCli.mjs` tasarımı (`agy` sarmalayıcısı) [Ö]

Dosya adı Efe'nin zihnindeki adla `desktop/server/geminiCli.mjs` olsun; içerik `agy`'yi sarar. Desen `claudeCli.mjs` ile aynı, farklar aşağıda. Fork'a ait yeni dosya; upstream'e dokunmaz.

**Dışa açılan parçalar**
- `GEMINI_CLI_MODELS = { 'google/gemini-4-argon': {low,medium,high}, 'google/gemini-3.8-flash': {...} }` → `agy` slug'ları (`gemini-4-argon-medium` gibi). Model adı ve efor birlikte çözülür, `--effort` kullanılmaz.
- `geminiCliEnv(cliPath)`: `claudeCliEnv` ile aynı minimal ortam (`PATH`, `HOME`, `USER`, `TMPDIR`, `LANG`). Bu ortamla çalıştığı doğrulandı. Süreçteki `GEMINI_API_KEY`/`GOOGLE_*` değişkenleri **aktarılmaz**; böylece CLI sessizce API anahtarına geçemez. Changelog'da `ANTIGRAVITY_TOKEN` ve `AGY_ADC_AUTH` adları geçiyor; ikisi de aktarılmaz.
- `geminiCliCandidates()`: `~/.local/bin/agy`, `/opt/homebrew/bin/agy`, `/usr/local/bin/agy`. Ayarlı yol varsa o geçerli (`claudeCliCandidates`'teki kural, `claudeCli.mjs:33-46`). `validateGeminiCliPath`: basename `agy` olmalı.
- `createGeminiCliLocator()`: `agy --version` çıktısı `^\d+\.\d+\.\d+$` (bugün `1.4.11`). Girişi `agy models` ile yoklamak mümkün ama ağ çağrısı yapıyor; yalnız ayarlar ekranındaki "Bağlantıyı test et" düğmesinde kullanılsın.
- `buildGeminiCliArgs({ model, schema, timeoutSec })`:
  ```
  ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json',
   '--model', slug, '--disable-slash-commands', '--print-timeout', `${timeoutSec}s`,
   '--settings', JSON.stringify({ permissions: { deny: DENY_ALL_BUT_VIEW } }),
   ...(schema ? ['--json-schema', JSON.stringify(schema)] : [])]
  ```
  `--dangerously-skip-permissions` ve `--sandbox` **yok**. `DENY_ALL_BUT_VIEW`: `command(*)` ve `write_to_file`, `replace_file_content`, `multi_replace_file_content`, `sed_file`, `notebook_*`, `search_web`, `read_url_content`, `open_browser_url` ve bütün `browser_*`, `generate_image`, `send_message`, `schedule`, `run_workflow`, `call_mcp_tool`, `invoke_subagent`, `define_subagent`, `manage_*`, `delete_knowledge`. Yalnız `view_file`/`list_dir`/`find_by_name`/`grep_search` açık kalır (hepsi geçici klasörle sınırlı). Sözdizimi doğrulanmadı (bkz. 1.5).
  - `stream-json` girdi ile `--json-schema` birlikte **denenmedi** (denemeler `-p` argümanıyla yapıldı). Prompt argv'de görünmesin diye stdin tercih edilir; çalışmazsa prompt `-p` argümanına konur (yerel makinede `ps` görünürlüğü dışında risk yok).
- `buildGeminiCliInput({ text, files })`: `{"event":"user","message":{"content":[{"type":"text","text":...}]}}` + `\n`. Talimat (sistem promptu yerine) metnin başına konur ve dosyaların göreli adları listelenir: "Use your file viewing tool to open ./media/s05.mp4. Do not run commands."
- `runGeminiCli({ cliPath, args, input, files, timeoutMs, signal })`: `runClaudeCli`'nin kopyası (`claudeCli.mjs:132-189`):
  1. `mkdtemp('banana-gemini-')`, `files`'ı (kare/klip/reel) bu klasöre **kopyalar** (sembolik link değil). Medya `workspace.mediaPath` altından gelir; WebView'dan gelen yol kabul edilmez.
  2. `spawn(cliPath, args, { cwd, env, stdio })`, stdin'e `input` yazılır ve **kapatılır** (kapatmazsa oturum açık kalır).
  3. Süreç tarafında zaman aşımı `--print-timeout` + 15 sn. SIGTERM ve ardından SIGKILL, çıktı üst sınırı ve `AbortSignal` aynı.
  4. stdout satırları: `init` (araç listesini kaydet; deny listesinde olmayan yeni bir yazma/ağ aracı görürse **uyarı logla**), `step_update` (`tool_name`'i izle; deny listesindeki bir araç `DONE` olursa işlemi durdur), `result`.
  5. `finally` içinde klasör silinir.
- `interpretGeminiCliResult(result, stderr)`:
  - `status === 'SUCCESS'` ve (şema varsa) `structured_output` dolu → `{ text, structured, usage, durationSec, conversationId }`.
  - `SUCCESS` ama `structured_output` boş, stderr'de `auto-denied` → `GeminiCliError('tool_denied', 'Gemini dosyayı açamadı; yeniden dene.')`.
  - `finished_reason === 'print_timeout'` → `timeout`.
  - stderr/`error` içinde `authentication required` → `not_logged_in`: "Terminalde `agy` çalıştırıp Google hesabınla giriş yap."
  - `429|quota|rate limit|exhausted` → `usage_limit`: "Google AI Pro kotası doldu; yaklaşık 5 saat içinde yenilenir." (Metin kalıpları doğrulanmadı; ilk gerçek hatada güncellenmeli.)
  - Bilinmeyen model → `failed`. Çıkış kodu yalnız `result` hiç gelmediyse kullanılır.
- **Token CLI dışına çıkmaz:** Modül `~/.gemini` altındaki hiçbir dosyayı okumaz, kopyalamaz, ortam değişkeni olarak aktarmaz; yalnız resmî ikiliyi başlatır. `claudeCli.mjs:1-4`'teki taahhüdün aynısı dosya başına yazılır ve bir test (`spawnImpl` sahte) ortamda `GEMINI_API_KEY` olmadığını doğrular.
- **Kayıt:** `main.mjs`'e Claude satırlarının (`main.mjs:52-55`) yanına bir locator + `gemini-cli-status` route'u. Bu satırlar zaten fork'ta. Content Factory orkestratörü `runGeminiCli`'yi doğrudan çağırır; genel bir "gemini-cli-text-generate" HTTP route'u **gerekmez** (Controls'teki metin özellikleri Claude'da kalır).

**Ne zaman çağrılır:** Yalnız Efe bir düğmeye bastığında (aşağıdaki kullanım koşulları gerekçesi). Arka plan döngüsü, zamanlayıcı ve kendiliğinden yeniden deneme yok. Eşzamanlılık 1.

### 1.7 Kullanım koşulları

**Ne yazıyor [K]:**
- Antigravity koşulları, Madde 6: *"Using third party software, tools, or services to access the Service (e.g. using OpenClaw with Antigravity OAuth)"* sözleşme ihlali sayılıyor ve *"may be grounds for suspension or termination of your Antigravity and/or Gemini CLI accounts"*. Sayfada CLI ya da betik kullanımına ayrılmış bir bölüm yok; güncelleme tarihi görünmüyor. https://antigravity.google/terms
- Madde 4: "AI Agents" tanımı ve agent'ın veri/sistem erişimini yetkilendirme sorumluluğu kullanıcıda.
- Headless doküman: headless mod "your own local scripts and CI" için tanımlı. https://antigravity.google/docs/cli/headless/
- Forum (rozet görünmüyor, 2026-10-08): `agy` headless modu *"for your own local scripts and CI pipelines"*; *"we do not support using third-party coding agents … under a consumer login"*; *"we cannot provide formal legal interpretations of the Terms of Service"*. https://discuss.ai.google.dev/t/is-google-ai-pro-antigravity-cli-automation-with-codex-permitted/187241
- Aynı sorunun "yerel, tek kullanıcılı orkestratör" hâli (2026-08-20) yanıtsız kalmış. https://discuss.ai.google.dev/t/is-a-local-single-user-orchestrator-allowed-to-invoke-the-official-agy-p-cli/179013
- Forumda "ToS ihlali" gerekçesiyle kapatılan hesap şikâyetleri var; birinde kişisel cron + `agy --print` anılıyor. Bunlar bireysel bildirimler, doğrulanmadı. https://discuss.ai.google.dev/t/antigravity-account-disabled-violation-of-terms-of-service-requesting-support/123014

**Değerlendirme [Ö]:** Banana Studio'nun `agy`'yi başlatması, Madde 6'daki "üçüncü taraf yazılım" tanımına harfiyen girebilir. Öte yandan resmî ikiliyi değiştirmeden çalıştırıyor, token'a dokunmuyor, yerelde ve tek kullanıcıyla çalışıyor; bu da "kendi yerel betiğin" tarifine yakın. Kesin cevap yok. Bu gri bir alan ve riskin bedeli Google hesabının Antigravity/Gemini erişiminin kapanması. (Bu bilgilendirmedir, hukuki görüş değildir. Yabancı sözleşme olduğu için Soorgla kapsamı dışında.)

**Riski düşüren kurallar (önerilen varsayılan):**
1. Her `agy` çağrısı bir **kullanıcı tıklamasıyla** başlar: "Reel'den stil çıkar", "Kareleri kontrol et", "Gemini'ye eleştirt". Zamanlayıcı yok, kendiliğinden yeniden deneme yok.
2. Düşük hacim: adım başına tek çağrı, bölüm başına en fazla ~10 çağrı. Kareler tek çağrıda toplu gönderilir.
3. Ağa açık değil: yalnız `127.0.0.1` sunucusundan, yalnız Efe'nin oturumuyla (mevcut `requireUser`, `desktop/server/auth.mjs`, `claudeText.mjs:4`'te import ediliyor; ve `req[LOCAL_AUTH]` kontrolü, `guard.mjs:6`).
4. Token okunmaz, kopyalanmaz; `--dangerously-skip-permissions` kullanılmaz.
5. Ayarlarda "Gemini (Google AI Pro, yerel `agy`)" anahtarı **varsayılan kapalı**, açarken kısa bir uyarı metni gösterilir.

**B planı: Google AI Studio API anahtarı [K]:** Uygulamada zaten bir Gemini API yolu var (`gemini-generate` route'u, `main.mjs:49`; istemci `geminiClient.ts:56,176`; metin modeli `gemini-3.8-flash`, `types.ts:102-104,116`). Google da ağır otomasyon için API anahtarını öneriyor. https://ai.google.dev/gemini-api/docs/pricing:
- Gemini 3.8 Flash: ücretsiz katman **var**, ama *"content used to improve products: Yes"*. Ücretli: 1M token başına girdi $0,75 / çıktı $3,75 (31.12.2026'ya kadar), sonra $1,50 / $7,50.
- Gemini 4 Argon: ücretsiz katman **yok**. Girdi $2 / çıktı $10 (30.11.2026'ya kadar), sonra $4 / $20.
- Mevcut `gemini-generate` yolu `fileData` ile YouTube videosu okuyabiliyor (`geminiClient.ts:168-173`). Yerel bir klibin `inlineData` ile gönderilmesi bu yolda **doğrulanmadı**.

**Karar Efe'de:** (a) `agy` + yukarıdaki kurallar (ücretsiz, hesap riski var), (b) AI Studio ücretsiz katman (ücretsiz, içerik Google'a eğitim verisi olabilir; anahtar Keychain'de), (c) AI Studio ücretli (küçük ücret, risk yok), (d) Gemini'siz: görsel QA da Claude'da. Claude, görselleri bugünkü yolla okuyabiliyor (`claudeCli.mjs:86-93`) ama video okuyamıyor.

---

## 2. Hangi işte hangi AI [Ö]

Genel ilke:
- **Claude (Opus 5.5, abonelik, `claudeCli.mjs`):** uzun ve kurallı metin, şemaya sıkı uyan JSON, Türkçe seslendirme metni, sahne promptları. Görsel okur, **video okumaz**. Şema desteği ve araçsız çalışma bugün kodda kanıtlı (`claudeCli.mjs:95-105`).
- **Gemini (4 Argon / 3.8 Flash, `agy`):** **video ve görsel anlama**. Referans reel izleme, üretilen kareleri ve klipleri izleyip kontrol listesine göre puanlama. Ayrıca bağımsız bir "ikinci göz".
- Ücretli olan tek şey Wiro üretimleri. Aşağıdaki bütün metin/anlama adımları abonelik kotasından ücretsiz.

| Adım | Birincil | İkincil / alternatif | Neden | Ücret |
|---|---|---|---|---|
| **Referans reel → stil kartı** (gelecek "Reel'den stil çıkar") | **Gemini 4 Argon** (`agy`, mp4 dosyası) | Claude: Gemini'nin gözlem notlarını format kartı şemasına çevirir | Video yalnız Gemini'de okunuyor. Çıktı iki aşamalı: Gemini "kanıt" listesi (sahne süreleri, kesme sayısı, hook yapısı, kamera dili, zaman damgasıyla), Claude bundan `formatCard` JSON'u. Böylece `YOUTUBE_ANALYSIS_FORMAT`'taki "uydurma" yasağı korunur (`claudeText.mjs:63-65`). | ücretsiz (kota) |
| **Konu iyileştirme** | **Claude** (medium) | — | Kısa metin, hızlı; seri/karakter bağlamı Claude'da. | ücretsiz |
| **Bölüm planı** (sahneler, süre, video/durağan seçimi) | **Claude** (high) + `--json-schema` (06 §3) | — | Uzun, kurallı, şemalı JSON; Opus'un en güçlü olduğu iş. | ücretsiz |
| **Plan eleştirisi (ikinci görüş)** | **Gemini 3.8 Flash** (`agy`, şemalı "bulgu listesi") | Claude (ayrı çağrı, "eleştirmen" rolü) | Farklı model ailesi, aynı hataları daha az paylaşır. Gemini kapalıysa Claude kendi eleştirisini yapar. | ücretsiz |
| **Plan düzeltme** | **Claude** | — | Bulguları uygular, şemayı korur. | ücretsiz |
| **Sahne görsel promptu** | **Claude** (planın parçası) + kütüphane parçaları | Tek sahne "Enhance": Claude | Görsel modelinin kılavuzu (`SUNBURST_PROMPT_GUIDE`, `sunburstPromptGuide.ts:9`) sistem promptuna eklenir. | ücretsiz |
| **Video promptu** (Seedance, ilk kare = onaylı kare) | **Claude**: onaylı kare görsel olarak + sahne bağlamı | Gemini: kareye bakıp hareketin fiziksel olarak mümkün olup olmadığını söyler (isteğe bağlı) | Claude kareyi görebiliyor. Seedance'in "ilk kare" talimat kalıbı mevcut kodda var (`geminiService.ts:583-597`) ve yeniden kullanılabilir. | ücretsiz |
| **Seslendirme metni** | **Claude** | — | Türkçe doğallık, süreye sığdırma (~2,5 kelime/sn, 06 §3). Kontrol saf kodda: kelime sayısı / süre. | ücretsiz |
| **Karakter sayfası QA** | **Gemini 3.8 Flash** | Claude (görsel okuyabiliyor) | `identityAnchors` listesine göre her madde için evet/hayır + gerekçe (şemalı). | ücretsiz |
| **Kare QA** (12 kare + karakter sayfaları) | **Gemini 3.8 Flash**, tek çağrıda bütün kareler | Claude | 06 §5 listesinin görsel maddeleri: anchor, renk, landmark, sahte yazı/filigran. Çıktı yalnız "öneri"; yeniden üretim kararı Efe'de (ücretli). | ücretsiz |
| **Klip QA** (3-4 Seedance klibi) | **Gemini 4 Argon** | — | Yüz/kıyafet kayması, 90°'den büyük dönüş, ilk kareye sadakat. Gerçek klip boyutunda **doğrulanmadı** (1.5). | ücretsiz |
| **Montaj önerisi** (kesme noktaları, efekt zamanları) | **Claude** (plan + BPM ızgarası + klip süreleri) | Gemini: render edilen taslak MP4'ü izleyip "tempo düşüyor, s07 uzun" gibi notlar | Montaj verisi deterministik JSON (HyperFrames), Claude yazar. Taslağı izlemek Gemini'nin işi. | ücretsiz |
| **Sonraki bölüm önerileri** | **Claude** (planın parçası) | — | Zaten şemada (`nextEpisodeSuggestions`). | ücretsiz |

Kota bütçesi (tahmini, ölçülmedi): bir bölümde Gemini çağrıları = reel analizi 1 + plan eleştirisi 1 + karakter QA 1 + kare QA 1-2 + klip QA 1 + taslak izleme 1 ≈ **6-7 çağrı**. Çağrı başına en az ~7k girdi token'ı ek yük var (1.3).

---

## 3. Enhance'i Content Factory'ye bağlama

### 3.1 Bugünkü enhance nasıl çalışıyor [D]

- **Prompt mühendisliği tarayıcıda.** `enhancePrompt` (`src/services/geminiService.ts:288`) ve `enhanceVideoPrompt` (`:397`) sistem promptunu, referans/kimlik kurallarını (`buildPersonIdentityContract`, `:312`), YouTube/gardırop kurallarını ve hedef modelin kılavuzunu istemcide birleştiriyor. Ardından `generateTextContent` (`:191-215`) ile `routeTextContent`'e (`geminiClient.ts:165-177`) gönderiyor. Sağlayıcı `claude-cli` ise istek `/api/claude-cli-text-generate`'e gidiyor.
- **Sunucu yalnız taşıyıcı.** `claudeText.mjs`, `ACTIONS = ['enhance','video_enhance','brainstorm','variation']` (`:9`) listesini doğruluyor, kısa ve genel bir sistem promptu kullanıyor ("Complete the requested prompt-writing task…", `:63-65`) ve gelen `parts`'ı Claude'a veriyor.
- **UI'dan çağrı:** Controls'teki Enhance düğmesi (`Controls.tsx:861-873`), seçili ayarlarla (`config.videoModel`, `referenceImages`, H3 modu) çalışıyor. Galeri düzenleyicisi de aynı fonksiyonu kullanıyor (`GalleryImageEditor.tsx:176`).
- **Uyum sorunları:** `enhancePrompt` çıktısı **tek bir görsel promptu** ("Return ONLY the enhanced prompt", Nano Banana/Sunburst odaklı). Konu metni ise bir hikâye brifi; ona uygulanırsa brif tek bir sahne tarifine dönüşür. `enhanceVideoPrompt`'un Seedance metni "via EvoLink API" diyor (`:600`) ve Controls ayarlarına bağlı.

### 3.2 Öneri [Ö]: mevcut `ACTIONS`'a dokunmadan, Content Factory modülünde

Upstream'e en az dokunuş için enhance, Content Factory'nin kendi sunucu modülünde yaşar. `03-kod-haritasi.md` §4'teki kararla aynı:

- `desktop/server/contentFactory/steps/claude.mjs` doğrudan `buildClaudeCliArgs` + `runClaudeCli` çağırır (`claudeCli.mjs:95,132`). `claudeText.mjs` ve `ACTIONS` değişmez. Faturalama/izleme için `startOpenAIRequest(req,res,user,'text')` (`guard.mjs:5`) ve `usage_logs` kaydı (`claudeText.mjs:83-90` deseni) aynen kopyalanır.
- `/api/content-factory` route'unda üç yeni iş:
  1. **`topic.enhance`**: Girdi konu metni + format kartı + (varsa) seri karakterleri. Çıktı şemalı: `{ improvedTopic, angle, hookOptions[3], risks[] }`. Örnek risk: "gerçek kişi adı", "telifli karakter adı". Konu alanının yanında "✨ İyileştir" düğmesi; sonuç fark (diff) olarak gösterilir, Efe kabul eder ya da reddeder.
  2. **`scene.enhanceImage`**: Bir sahnenin `imagePrompt`'u. Sistem promptu = Content Factory kuralları + hedef görsel modelin kılavuzu (`SUNBURST_PROMPT_GUIDE`, `sunburstPromptGuide.ts:9`; Nano Banana için `enhancePrompt`'taki "narrative paragraph" ilkeleri, `geminiService.ts:327-374`, metin olarak paylaşılabilir bir modüle taşınmadan **kopyalanır**) + karakter `identityAnchors` + kütüphaneden seçilen parçalar (§4). `stylePrompt`/`negativePrompt` tekrar yazdırılmaz (06 §3).
  3. **`scene.enhanceVideo`**: Onaylı kare görsel olarak (`buildClaudeCliInput` inlineData, `claudeCli.mjs:86-93`) + sahne bağlamı + Seedance ilk kare kalıbı (`geminiService.ts:583-597` metni, "EvoLink" ifadesi çıkarılarak) + kamera/hareket kütüphanesi parçaları.
- `esbuild` sunucu paketi TS içe aktarabiliyor (`claudeText.mjs:6`, `api/_lib/textOutputFormats.ts` örneği). Bu yüzden `src/lib/images/sunburstPromptGuide.ts` ve `src/lib/video/h3MaxPromptGuide.ts` sabitleri doğrudan import edilebilir. Kopya yerine import tercih edilir ki upstream kılavuzu güncellediğinde Factory de güncellensin.
- `PRODUCTION_PROMPT_LANGUAGE` (`geminiService.ts:50`, İngilizce üretim promptu kuralı) Factory'de de eklenir: promptlar İngilizce, ekran yazısı/seslendirme `language` alanında (tr).

**Alternatif (önerilmez):** `ACTIONS`'a `cf_topic` gibi eylemler eklemek. `claudeText.mjs` fork dosyası, ama `usageContext.action` tipi istemcide (`geminiClient.ts:46`) ve OpenRouter/OpenAI route'larında da doğrulanıyor. Değişiklik yayılır, upstream birleşmesi zorlaşır.

**Tek sahnede tarayıcı enhance'i (isteğe bağlı, sıfır sunucu kodu):** Plan inceleme ekranında bir sahnenin `imagePrompt`'u için mevcut `enhancePrompt(prompt, refs, settings, options)` doğrudan çağrılabilir; bütün Sunburst/kimlik kuralları bedavaya gelir. Ama `settings` Controls'ün `GenerationConfig`'i gibi kurulmalı ve çıktı Factory kurallarını (stylePrompt tekrarı yok, landmark zorunlu) bilmez. İlk sürümde sunucu yolu yeterli.

---

## 4. Prompt kütüphanesi

### 4.1 Veri modeli [Ö]

Yer: yerleşik kartlar `src/lib/contentFactory/library/*.json` (Vite ve esbuild paketine girer). Efe'nin kartları veri klasöründe `content-factory/library/<kaynak>.json` dosyalarında, ya da `workspace.put('content_factory_library', id, …)` ile saklanır (`store.mjs:52-66`). Görseller `workspace.upload('content-factory/library/…')`.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "PromptLibraryEntry",
  "type": "object",
  "additionalProperties": false,
  "required": ["id", "version", "category", "title", "fragment", "tags", "source"],
  "properties": {
    "id": { "type": "string", "description": "kaynak önekli, sabit: 'oside:crash-zoom-in', 'efe-hf:bullet-time'" },
    "version": { "type": "integer", "minimum": 1 },
    "category": { "type": "string", "enum": ["camera_move", "shot_size", "angle", "lens", "lighting", "color_grade", "composition", "transition", "edit_pattern", "vfx_anime", "motion_still", "sfx", "hook", "text_overlay"] },
    "title": { "type": "string", "maxLength": 60 },
    "fragment": { "type": "string", "maxLength": 400, "description": "Prompta eklenecek İngilizce parça; {subject} gibi yer tutucular olabilir" },
    "videoFragment": { "type": ["string", "null"], "description": "Video modeli için ayrı ifade (hareket, hız, başlangıç/bitiş kadrajı)" },
    "negative": { "type": ["string", "null"] },
    "tags": { "type": "array", "items": { "type": "string" }, "description": "serbest etiketler: 'impact', 'reveal', 'anime', 'night', 'duel'" },
    "beats": { "type": "array", "items": { "type": "string", "enum": ["hook", "intro", "build", "clash", "drop", "slowmo", "climax", "outro", "cta"] }, "description": "formatCard.beats ile eşleşme" },
    "intensity": { "type": "integer", "minimum": 1, "maximum": 5 },
    "durationSec": { "type": ["object", "null"], "properties": { "min": { "type": "number" }, "max": { "type": "number" } } },
    "mediaKind": { "type": "string", "enum": ["image", "video", "both", "edit"], "description": "edit = montajda (HyperFrames) uygulanır, modele gitmez" },
    "models": {
      "type": "array",
      "description": "hangi modelde denendi",
      "items": {
        "type": "object", "additionalProperties": false, "required": ["model", "rating"],
        "properties": {
          "model": { "type": "string", "description": "'wiro:bytedance/seedance-2-5', 'gpt-image-2.5-sunburst', 'nano-banana-2.1'" },
          "rating": { "type": "string", "enum": ["works", "mixed", "fails", "untested"] },
          "note": { "type": ["string", "null"] }
        }
      }
    },
    "conflictsWith": { "type": "array", "items": { "type": "string" }, "description": "aynı sahnede birlikte kullanılmaz (ör. 'static-tripod')" },
    "examples": { "type": "array", "items": { "type": "object", "properties": { "mediaPath": { "type": "string" }, "generationId": { "type": ["string", "null"] }, "caption": { "type": "string" } } } },
    "source": {
      "type": "object", "additionalProperties": false, "required": ["name", "license"],
      "properties": { "name": { "type": "string" }, "url": { "type": ["string", "null"] }, "license": { "type": "string", "description": "'MIT', 'own', 'private-use-only'" }, "importedAt": { "type": "string" } }
    },
    "enabled": { "type": "boolean" }
  }
}
```

Notlar:
- `models[].rating` zamanla dolar: Efe bir kareyi/klibi onayladığında, o sahnede kullanılan kartlar o model için `works` sayacına yazılır. Reddettiğinde `mixed`. Bu ücretsiz bir öğrenme döngüsü.
- `mediaKind: "edit"` kartları (whip-pan geçişi, impact-flash, shake) modele gitmez; montaj JSON'una (HyperFrames) dönüşür. 06 §3'teki `motionIfStill` enum değerleri bu kartlarla eşlenir.

### 4.2 Planlayıcı kütüphaneyi nasıl kullanır [Ö]

Vektör veritabanı gerekmez. Kart sayısı yüzlerle sınırlı; saf JS ile puanlama yeterli ve test edilebilir (`src/lib/contentFactory/libraryRetrieval.ts`).

1. **Ön filtre (kod):** `enabled`, hedef model için `rating !== 'fails'`, format kartındaki etiketler (`anime`, `versus`) ve beat listesi.
2. **Puanlama (kod):** etiket kesişimi + beat eşleşmesi + `works` sayısı + çeşitlilik cezası (aynı kategoriden en fazla 3). Kategori başına en iyi 3-5, toplam **~20-30 kart**.
3. **Enjeksiyon (plan promptu):** Kartlar kısa bir blok olarak gider: `id | category | title | fragment | beats`. Talimat: "Use library entries by id where they fit; you may write your own when none fits." Şemaya sahne başına `libraryRefs: string[]` alanı eklenir (06 §3 şemasına ek, `additionalProperties:false` olduğu için şema güncellenir).
4. **Birleştirme (kod):** Orkestratör, `libraryRefs`'teki kartların `fragment`/`videoFragment`'ını sahne promptuna ekler ve `negative` alanlarını `negativePrompt`'a katar. Claude parçaları yeniden yazmaz; böylece "denenmiş ifade" bozulmadan modele gider.
5. **Doğrulama (kod):** `libraryRefs` gerçek id'ler mi, `conflictsWith` çakışması var mı, arka arkaya aynı hareket var mı (06 §5 "arka arkaya iki sahne aynı hareket türünü kullanmıyor").
6. **Plan inceleme ekranında:** Sahne satırında kart çipleri (`📷 crash-zoom-in`, `⚡ impact-flash`); çipe tıklayınca kütüphane çekmecesinden başka bir kart seçilir.

### 4.3 Efe'nin vereceği (Higgsfield) kütüphanenin içe aktarılması [Ö]

Biçim bilinmiyor (CSV, JSON, Notion dışa aktarımı, düz metin, ekran görüntüsü olabilir). İçe aktarma iki aşamalı:

1. **Yapısal biçim (JSON/CSV):** Saf kodla alan eşleme sihirbazı ("bu sütun = title, bu = prompt"). Her satıra `source: { name: 'higgsfield-efe', license: 'private-use-only' }`.
2. **Yapısız biçim (metin/markdown/PDF):** Claude'a `--json-schema` ile `PromptLibraryEntry[]` çıkarttırılır. Kategori/etiketleri Claude önerir. Sonuç bir **önizleme tablosunda** gösterilir; Efe onaylamadan kaydedilmez.
3. **Ekran görüntüsü/örnek video varsa:** Gemini (`agy`) görsellerden "bu preset ne yapıyor" açıklaması çıkarır (isteğe bağlı, tıklamayla).
4. Tekrar kontrolü: aynı `fragment` (normalize edilmiş) varsa birleştir, `id`'yi koru.
5. Lisans: Higgsfield içeriği Efe'nin kendi aboneliğinden geliyorsa yalnız yerel ve kişisel kullanım. Repoya (public fork) **commit edilmez**; veri klasöründe kalır. `.gitignore` gerekmez çünkü dosyalar zaten `~/Library/Application Support/Banana Studio/` altında.

### 4.4 Başlangıç kütüphanesi için açık kaynaklar

| Kaynak | İçerik | Lisans | Durum |
|---|---|---|---|
| `OSideMedia/higgsfield-ai-prompt-skill` | Higgsfield kamera/hareket kelime dağarcığı (`vocab.md`, `.claude/rules/cinematic-vocab.md`, `skills/higgsfield-camera`, `skills/higgsfield-motion`, `templates/seedance/anime-animation.md`), Seedance notları. 829★, son push 2026-10-25. | **MIT** (GitHub SPDX) | [D] `gh api`; içerik kalitesi okunmadı |
| `SamurAIGPT/Generative-Media-Skills` (muapi cinema director) | Dolly, orbit, crane, rack focus, anamorphic gibi sinematik direktifler; Veo/Kling/Luma odaklı. 29★. | **MIT** (GitHub SPDX) | [D] `gh api` |
| `fal-ai-community/skills` (cinematography) | Çekim dili, kamera hareketi, ışık, lens, renk, film dokusu; sabit prompt sırası öneriyor. 258★. | README'de "MIT", ama GitHub **LICENSE dosyası bulmuyor** (SPDX boş) | [D] `gh api`; kullanmadan önce lisans dosyası teyit edilmeli |
| Higgsfield blogu (WAN kamera kontrolü) | "20+ preset": bullet time, dolly in, crash zoom, FPV drone… | Telifli blog yazısı; **yalnız kavram adları** kullanılabilir, metin kopyalanmaz | [K] https://higgsfield.ai/blog/WAN-AI-Camera-Control-Your-Guide-to-Cinematic-Motion |
| 06 belgesindeki araştırma | speed ramp %50→%125, impact frame, whip-pan, 0,2-0,4 sn geçiş, beat sync | Kendi notlarımız | [D] `06-anime-duello-format.md` §1 |

**Öneri [Ö]:** İlk sürümde ~60 kartlık yerleşik bir set (kamera 15, çekim ölçeği/açı 10, lens 6, ışık 8, anime efekti 10, kurgu/geçiş 8, hook/yazı 5). Kartlar yukarıdaki MIT kaynaklardaki **kavramlardan** ve 06 §1'den, kendi cümlelerimizle yazılır. MIT metni birebir alınırsa lisans notu `source` alanına yazılır. Higgsfield preset adları ürün terimi; kütüphane içeriği kopyalanmaz, Efe kendi kütüphanesini verir.

---

## 5. Plan kalitesini artıran desenler [Ö]

Hepsi Claude aboneliğiyle, ücretsiz. Wiro'ya hiçbir şey gitmez. Süre tahminleri ölçülmedi.

### 5.1 Çok aşamalı planlama

```
brief (konu + format kartı + karakterler + kütüphane kartları)
  → [Claude high] TASLAK plan (--json-schema)
  → [kod] deterministik kontroller (5.2)
  → [Gemini 3.8 Flash veya Claude medium] ELEŞTİRİ: şemalı bulgu listesi
        { findings: [{ sceneId|null, severity: blocker|major|minor, rule, problem, suggestion }] }
  → [Claude high] DÜZELTME: taslak + kod hataları + bulgular → yeni plan (aynı şema)
  → [kod] kontroller tekrar → Plan inceleme ekranı
```

- Eleştirmenin kontrol listesi 06 §5 maddeleri, ayrıca hook ilk 2 sn'de anlaşılıyor mu, telifli karakter benzerliği var mı, tempo eğrisi doğru mu.
- Eleştiri ile düzeltme **en fazla 1 tur** yapılır; ikinci tur yalnız `blocker` kalırsa. Böylece bir planın maliyeti 3, en fazla 5 CLI çağrısı olur.
- Eleştirmen bağlamı: Plan JSON'u + format kartı. Brifin "neden"i verilmez ki eleştirmen yazarın gerekçesine kapılmasın.
- Plan sürümleri saklanır (`08-ui-tasarim.md` §3b "Önceki plan ▾"). Eleştiri bulguları inceleme ekranında sahne satırına rozet olarak düşer.

### 5.2 Şema doğrulama ve otomatik onarım

- Claude CLI `--json-schema` yapısal uyumu zaten zorluyor; uymazsa `error_max_structured_output_retries` → `format` hatası dönüyor (`claudeCli.mjs:126`).
- Şemanın garanti edemediği kurallar (06 §3 sonu) saf kodda kontrol edilir: `src/lib/contentFactory/planChecks.ts` (08 §4'te önerilen dosya). Kurallar: süre toplamı ±0,5, video sahne sayısı 3-4, `videoPrompt`/`motionIfStill` koşulu, `referenceCharacterIds ⊂ characters[].id`, landmark, replik uzunluğu ≤ süre×2,5 kelime, `libraryRefs` geçerliliği.
- **Onarım sırası:**
  1. Kodla düzeltilebilenler kodla düzeltilir ve kullanıcıya gösterilir: süre toplamı küçük sapmada orantılı ölçeklenir ve 0,1 sn'ye yuvarlanır; boş `motionIfStill` için varsayılan atanır.
  2. Kalanlar Claude'a **hedefli onarım** isteğiyle gider: "Yalnız şu hataları düzelt: […]; diğer alanları aynen koru." Aynı şemayla bir çağrı.
  3. Hâlâ hatalıysa doğrulama bandı kırmızı kalır ve "Onayla" kapalıdır (08 §3b). Sonsuz döngü yok.
- Bu desen `claudeText.mjs:70-81`'deki "doğrula, değilse 502" yaklaşımının genişletilmiş hâli.

### 5.3 Sahne başına alternatif üretme

- Plan inceleme ekranındaki "Bu sahneyi yeniden yaz" (08 §3b) **3 alternatif** döndürür: şema `{ alternatives: Scene[3] }`, `minItems/maxItems 3`. Komşu sahneler (önceki/sonraki) bağlam olarak verilir ki süre ve hareket çakışmasın.
- Alternatifler farklı eksenlerde istenir: "biri kamera hareketiyle, biri kompozisyonla, biri duygu/tempo ile farklılaşsın". Her alternatif farklı kütüphane kartları kullanır.
- Kullanıcı seçer; seçilmeyenler sahne geçmişinde kalır. Toplu "bütün hook'lara alternatif" gibi bir işlem yok; ayrı ayrı yapılır.
- Ücretli adımda (kare üretimi) alternatifler **otomatik üretilmez**; varsayılan sahne başına 1 kare, "Yeniden üret" Efe'nin onayıyla (08 §3d).

### 5.4 Karakter kimlik sözleşmesi ve tutarlılık

- **Plan aşaması:** Şemadaki `characters[].identityAnchors` (3-6 kısa ifade, 06 §3) kimliğin metin sözleşmesi. Orkestratör her sahne promptuna, o sahnedeki karakterlerin anchor'larını **kodla** ekler; Claude'un hatırlamasına bırakılmaz.
- **Görsel aşaması:** Onaylı karakter sayfası `SavedPerson` olarak saklanır (`types.ts:667`, `storageService.ts:2473-2486`). Kare isteğinde `addSavedPersonToDraft` (`personReferences.ts:91`) referansları ekler, `buildPersonIdentityContract` (`personReferences.ts:188-196`) mevcut görsel yolundaki kimlik metnini üretir. `PERSON_PROMPT_BINDING_RULE` (`:178`) "her kişinin etiketi ilk geçişte foto numaralarıyla birlikte" kuralını getirir. Factory bunları kendi promptunda yeniden yazmaz, **çağırır**.
- **Etiket eşleme:** Plandaki `char_poyraz` → kare isteğinde `@MAIN_PERSON`, `char_lodos` → `@SECOND_PERSON` (`getPersonTag`, `personReferences.ts:13`). Eşleme bölüm boyunca sabit kalır; her iki karakterin göründüğü sahnede aynı sıra korunur. Böylece `IDENTITY SEPARATION` metni (`:185`) iki kimliği karıştırmaz.
- **QA aşaması:** Gemini kare QA'sı, anchor listesini madde madde kontrol eder (§2). Bir maddeden fazlası kaymışsa "yeniden üret" önerisi çıkar (06 §5 kuralı). Karar ve ücret onayı Efe'de.
- **Renk sözleşmesi:** `signatureColor` (Poyraz turkuaz, Lodos turuncu) hem prompta hem montaj yazı rengine aynı kaynaktan gider; QA'da "renkler yer değiştirmedi" maddesi.

---

## 6. Doğrulanmayanlar ve sıradaki denemeler

Kodlamadan önce, hepsi abonelik kotasıyla ve ücretsiz:

1. **`agy` deny kuralları:** Test şöyle: deny kuralı açık, prompta araçlarla ilgili **hiçbir** talimat yok, prompt kabuk komutuna yöneltiyor (ör. "dosyanın boyutunu bul"); `step_update` olaylarında `run_command` denemesi görünmemeli. Aynı test komut dışı araçlar için de yapılmalı: `--settings` ile `write_to_file`, `search_web`, `open_browser_url`, `generate_image` gibi araçların gerçekten engellenip engellenmediği. Engellenmiyorsa ne olur? Soft-deny var, ama prompt enjeksiyonu riski büyür. O durumda girdi yalnız Efe'nin kendi medyası olmalı ve referans reel metni (açıklama/yorum) prompta konmamalı.
2. **`--input-format stream-json` + `--json-schema` birlikte** çalışıyor mu?
3. **Gerçek boyutta video:** 5 sn'lik bir Seedance klibi (birkaç MB) ve 30 sn'lik bir referans reel. Süre, token, doğruluk ölçülmeli.
4. **Kota hata metni:** limit dolduğunda `agy`'nin döndürdüğü `status`/`error`/stderr metni.
5. **Çoklu dosya:** 12 kare tek çağrıda okunabiliyor mu, kaç araç turu sürüyor?
6. `agy`'nin `--agent` ile özel, araçsız bir agent tanımı yapıp yapamadığı (sistem promptu ve araç listesi için daha temiz bir yol olabilir).
7. Mevcut `gemini-generate` (API anahtarı) yolunda yerel bir MP4'ün `inlineData` ile gönderilip gönderilemediği (B planı için).

## 7. Efe'ye sorular

1. **Gemini yolu:** (a) `agy` + "yalnız tıklamayla, düşük hacim" kuralları, (b) AI Studio ücretsiz katman (içerik Google'da eğitimde kullanılabilir), (c) AI Studio ücretli, (d) şimdilik Gemini yok, QA Claude'da. Hangisi?
2. `agy`'yi 1.4.12'ye güncelleyelim mi (`agy update`)? Sarmalayıcı sürüm kontrolü buna göre yazılır.
3. Higgsfield kütüphanesi hangi biçimde gelecek (CSV/JSON/metin/ekran görüntüsü)? İçe aktarma sihirbazı buna göre önceliklendirilir.
4. Başlangıç kütüphanesini (~60 kart) MIT kaynaklardan kavram alarak kendi cümlelerimizle yazmamız uygun mu?

---

## Kaynaklar

- Gemini CLI kota sayfası ve "replaced by Antigravity CLI" bandı: https://geminicli.com/docs/resources/quota-and-pricing/
- Gemini CLI headless (eski): https://geminicli.com/docs/cli/headless/
- Antigravity CLI headless: https://antigravity.google/docs/cli/headless/
- Antigravity CLI komut başvurusu: https://antigravity.google/docs/cli/reference/
- Antigravity CLI changelog: https://antigravity.google/changelog?tab=cli (ayrıca yerel `agy changelog`)
- Antigravity koşulları (Madde 4, 6): https://antigravity.google/terms
- Google blogu, Pro/Ultra limitleri (2025-12-05): https://blog.google/feed/new-antigravity-rate-limits-pro-ultra-subsribers/
- Gemini API fiyatları: https://ai.google.dev/gemini-api/docs/pricing
- Forum, headless + kişisel AI Pro (2026-10-08): https://discuss.ai.google.dev/t/is-google-ai-pro-antigravity-cli-automation-with-codex-permitted/187241
- Forum, yerel tek kullanıcılı orkestratör (yanıtsız, 2026-08-20): https://discuss.ai.google.dev/t/is-a-local-single-user-orchestrator-allowed-to-invoke-the-official-agy-p-cli/179013
- Forum, kota şikâyeti (anekdot): https://discuss.ai.google.dev/t/usage-quotas-as-of-last-month-or-so-has-made-gemini-ai-pro-with-cli-and-antigraivity-worthless/144049
- Forum, hesap kapatma bildirimi: https://discuss.ai.google.dev/t/antigravity-account-disabled-violation-of-terms-of-service-requesting-support/123014
- Göç rehberi (üçüncü taraf): https://pasqualepillitteri.it/en/news/3422/antigravity-cli-agy-install-migrate-gemini-cli
- OSideMedia higgsfield-ai-prompt-skill (MIT): https://github.com/OSideMedia/higgsfield-ai-prompt-skill
- SamurAIGPT Generative-Media-Skills (MIT): https://github.com/SamurAIGPT/Generative-Media-Skills
- fal-ai-community skills (README: MIT, LICENSE dosyası yok): https://github.com/fal-ai-community/skills
- Higgsfield WAN kamera kontrolü blogu: https://higgsfield.ai/blog/WAN-AI-Camera-Control-Your-Guide-to-Cinematic-Motion
