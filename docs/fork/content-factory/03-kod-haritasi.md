# Content Factory — kod haritası (salt okuma)

Tarih: 2026-10-30. Kaynak: `main` @ d7494d8 (Wiro görsel + Claude CLI metin birleşmiş hâli). Hiçbir kod değiştirilmedi, test ya da Wiro çağrısı yapılmadı. Satır numaraları bu commit'e göre.

## 1. Mimari

- **Kabuk:** Swift/AppKit + `WKWebView` (`desktop/macos/Sources/BananaStudio/App.swift:1-27`), Electron değil. Swift, paketlenmiş Node 24'ü çocuk süreç olarak başlatır (`WorkspaceProcess.swift:21-29`, `workspace/server.mjs`), anahtarları Keychain'den okuyup stdin JSON ile iletir. Sparkle güncelleyici development build'de kapalı.
- **Yerel sunucu:** `desktop/server/main.mjs` → `startLocalServer` (`desktop/server/http.mjs:22`), yalnız `127.0.0.1` + rastgele port, bootstrap cookie, Host/Origin kontrolü. `esbuild` ile tek `server.mjs`'e paketlenir (`scripts/build-desktop.mjs:7`, `sharp` external).
- **UI:** React 19 + Vite + Tailwind (`src/`). Tek ekran: `WorkspaceBar` + `Gallery` + `Controls` + `HistoryPanel` (`src/App.tsx:1713-1792`). Router yok.
- **UI ↔ backend:** `fetch('/api/<route>')`; yönlendirme tablosu `routes` objesi (`desktop/server/main.mjs:45`, eklemeler 50-65). Handler'lar Vercel tarzı `(req,res)`; çoğu `api/*.ts` dosyalarının kendisi (web ile ortak kod). DB erişimi Supabase istemcisi üzerinden; yerel modda bu istemci `/local/query`'ye sorgu planı yollar (`desktop/shared/browserClient.ts:10`, `http.mjs:47-51`).
- **İşler/yoklama:**
  - Görsel: kalıcı kuyruk. `openai-image-enqueue` → `store.mjs` `enqueue` (satır 133-135) → `createJobLoop` (`desktop/server/jobLoop.mjs:7`, 5 sn'lik `wake`, `main.mjs:68`) → `runImageJob` (`api/_lib/imageJobRunner.ts:72`) → `requestImage` (`api/_lib/imageProviders.ts:46`). Dispatch işareti kalıcı; aynı ücretli iş iki kez gönderilmez.
  - Video: kuyruk **yok**, tarayıcıda yönetilir. `App.tsx:829` → `createVideoTask` (`src/services/runwayService.ts:859`) → `pollVideoTask` (`runwayService.ts:1073`); durum `updateVideoStatus` (`storageService.ts:1641`) ile yazılır. Pencere kapanırsa yoklama durur; "Recover" ile sürdürülür.
- **Depolama:** `~/Library/Application Support/Banana Studio/` altında `workspace.sqlite` (tablolar `settings`, `records(collection,id,payload)`, `jobs`, `ledger`; `store.mjs:47`) ve `media/` klasörü (`mediaPath`/`upload`, `store.mjs:55-72`). Koleksiyonlar `TABLES` listesinde (`store.mjs:8`): `generations`, `folders`, `templates`, `reference_images`, `saved_people`, `usage_logs`, `provider_tasks`… Medya `http://127.0.0.1:<port>/storage/v1/object/authenticated/media/...` ile servis edilir (`http.mjs:56-57`).
- **Testler:** `tests/*.test.mjs` (`node --test`), Swift testleri `desktop/macos/Tests/`, UI fixture `tests/ui/`.

## 2. Bugün bağlı sağlayıcılar

Rota tablosu: `MODEL_ROUTES` (`src/lib/providers.ts:22-32`), seçim `resolveProvider` (`providers.ts:37`) ve sunucuda `chooseProvider` (`api/_lib/providerConfiguration.ts:11`).

| Yetenek | Bağlı mı | Nereden |
|---|---|---|
| Görsel üretim/düzenleme (Wiro) | **Evet** | GPT Image 2.5 Sunburst (`openai/gpt-image-2-5-sunburst`, korumalı/özel boyut `-custom`), Nano Banana 2.1, Nano Banana Pro; Auto'da Wiro ilk sırada. Katalogdan eklenen `wiro:<owner>/<model>` görsel modelleri (`src/lib/wiro/catalog.ts:17-20`, `desktop/server/wiroCatalog.mjs`). |
| Video | **Wiro'da yok** | `seedance-2.0/2.5` → EvoLink/fal/OpenRouter, `minimax-h3` → fal (`providers.ts:29-31`). `desktop/server/uploads.mjs` ve `api/seedance-video.ts` içinde Wiro dalı yok. |
| TTS, lipsync, upscale, altyazı | **Yok** | Kodda hiçbir TTS/lipsync/caption izi yok. Video upscale yalnız fal (`api/fal-video-scale.ts`). |
| Metin (Claude CLI) | **Evet** | Yalnız `anthropic/claude-opus-5.5` rotası, `['claude-cli','openrouter']`. İzinli eylemler: `enhance`, `video_enhance`, `brainstorm`, `variation` (`desktop/server/claudeText.mjs:9`). |

**Yeni bir hattın çağıracağı fonksiyonlar:**
- Wiro (sunucu tarafı, imzalı): `wiroPost(path, body)` (`api/_lib/wiro.ts:32`), `wiroRunBody(fields, images, imageField)` (multipart, data URL veya https; `wiro.ts:87`), `parseWiroTask` (`wiro.ts:52`, `pexit`/outputs), `downloadWiroOutput` (yalnız `*.wiro.ai`, ≤50 MB, **yalnız png/jpeg/webp** — `wiro.ts:73`; video için genişletilmesi gerekir), `requestWiroImage` (Run + Task/Detail yoklama + indirme, `wiro.ts:113`), `wiroPolling` (240 sn / 3 sn, `wiro.ts:9`).
- Görsel, kuyruk üzerinden: `requestImage(provider, model, input, db, key, auditId)` (`api/_lib/imageProviders.ts:46`); istemciden `generateMedia` (`src/services/geminiService.ts:875`).
- Claude CLI: `runClaudeCli({cliPath,args,input})` (`desktop/server/claudeCli.mjs:132`), `buildClaudeCliArgs({model,effort,system,schema})` (`claudeCli.mjs:95`, `--json-schema` destekli), `buildClaudeCliInput(parts)` (`claudeCli.mjs:86`), `interpretClaudeCliResult` (`claudeCli.mjs:115`), konum `createClaudeCliLocator` (`main.mjs:49`). İstemci tarafı yol: `geminiClient.ts:176` → `/api/claude-cli-text-generate`.

## 3. Yeniden kullanılabilecek özellikler

- **Şablonlar:** `Template {name, config: GenerationConfig}` (`src/types.ts:642`), `saveTemplate/getTemplates` (`storageService.ts:2228-2270`), Controls'ta seç/kaydet (`App.tsx:1779-1783`). Stil kataloğu değil, tek üretim ayarı kaydı.
- **Prompt hazırlama:** `enhancePrompt` (`geminiService.ts:284`), `enhanceVideoPrompt` (`:393`), `generatePromptVariation` (`:716`), `brainstormIdeas` (`:1024`, kategoriler `src/types.ts:437`: `youtube_thumbnail`, `social_media`…). Sunburst/H3 prompt kılavuzları: `src/lib/images/sunburstPromptGuide.ts`, `src/lib/video/h3MaxPromptGuide.ts`.
- **Toplu üretim:** `createBrainstormBatch` (`src/lib/brainstorm/brainstormGeneration.ts:28`) + `handleBrainstormGenerate` (`App.tsx:1181`): N fikir → N görsel, `brainstormBatchId` ile gruplanır. Gardırop tutarlılığı: `brainstormWardrobe.ts` (`requestsFixedWardrobeAcrossIdeas` `:128`).
- **Tutarlı karakter:** `SavedPerson` (`src/types.ts:667`), `getSavedPerson/savePerson` (`storageService.ts:2473-2486`), taslağa ekleme `addSavedPersonToDraft` ve kimlik sözleşmesi `buildPersonIdentityContract` (`src/lib/references/personReferences.ts:91`, `:188`). Bir seride karakteri sabitlemek için doğrudan kullanılabilir.
- **Proje/koleksiyon:** klasörler (`Folder`, iç içe; `saveFolder/moveImagesToFolder`, `storageService.ts:1906-2189`), favori, `HistoryPanel`. Bir "seri" = bir klasör olarak modellenebilir.
- **Video referansları:** ilk/son kare, referans görsel/video/ses (`referenceVideos`, `referenceAudios`; `GeneratedMedia` `types.ts:564`), video edit/extend (Seedance 2.5, `runwayService.ts:872-880`).
- **Dışa aktarma:** yalnız tekil indirme ve JSZip toplu zip (`src/components/Gallery.tsx:1636-1660`, dosya adları `nanogen-*`).
- **Yok:** video birleştirme/kurgu, metin bindirme, altyazı (SRT/yakılmış), TTS, lipsync, müzik, ffmpeg (paketlenmemiş). Sunucuda yalnız `sharp` var (`api/_lib/rasterCodec.ts:1`) — durağan görsel üzerine metin bindirme için yeterli, video için değil. Görsel tarafta `compositeProtectedEdit` piksel koruması var ama genel kompozit motoru değil.

## 4. Eklemeli "Content Factory" için uzatma noktaları

Önerilen yerleşim (hepsi yeni dosya, upstream'de karşılığı yok):

- **Orkestratör (sunucu):** `desktop/server/contentFactory/` — `pipeline.mjs` (adım makinesi: brief → script → kareler → video → TTS → kompozit → export), `steps/claude.mjs`, `steps/wiro.mjs`. Neden sunucu: Wiro imzası ve Claude CLI zaten burada; secret WebView'a hiç gitmez (`wiroCatalog.mjs` aynı deseni izliyor). Kalıcılık için `workspace.put('content_factory_runs', id, …)` ve medya için `workspace.upload('content-factory/<run>/…')` (`store.mjs:52-66`). Yeniden başlatmaya dayanmak için `jobLoop.mjs` desenini kopyalayan ayrı bir döngü (dispatch edilen Wiro `taskid`'yi önce kaydet, sonra yokla — `record_image_job_task` mantığı).
- **Route kaydı:** `desktop/server/main.mjs`'e 1-2 satır: `routes['content-factory']=createContentFactory({workspace,post:wiroPost,claude})` (`wiro-models` satırı `main.mjs:53` örnek).
- **Claude adımları:** `claudeText.mjs` HTTP handler'ını kullanmak yerine orkestratörden doğrudan `buildClaudeCliArgs` + `runClaudeCli` (yeni eylem için `ACTIONS` listesine dokunmaya gerek kalmaz; `--json-schema` ile hook/script/shot list yapılandırılmış döner). Bu dosyalar zaten fork'a ait.
- **Wiro video/TTS/lipsync:** mevcut video yolunu (`runwayService.ts`, `App.tsx:829-960`) değiştirmek yerine orkestratörde Wiro slug'larını doğrudan çağırmak (`bytedance/seedance-2-0`, `-2-5` vb.; `wiroRunBody` multipart ile yerel kareleri gönderir, loopback URL gerekmez). `downloadWiroOutput`'un MIME izin listesini mp4/mp3/wav için genişleten **ayrı** bir indirme fonksiyonu yazılmalı (görsel yolunu bozmamak için). TTS/lipsync slug'ları Wiro kataloğundan doğrulanmalı (bu raporda doğrulanmadı).
- **Stil kataloğu:** `src/lib/contentFactory/styles/*.json` (hem Vite hem esbuild paketine girer) + şema/doğrulayıcı `src/lib/contentFactory/styleCatalog.ts`. Kullanıcı stilleri için veri klasöründe `content-factory/styles/` veya `workspace.setting('contentFactoryStyles')`.
- **Ekran:** `src/components/contentFactory/ContentFactoryPanel.tsx` (+ alt bileşenler), `src/services/contentFactoryService.ts` (`/api/content-factory` istemcisi).
- **Kompozit/altyazı:** iki seçenek: (a) ffmpeg ikilisini paketlemek (`scripts/package-macos.mjs`, imza/hash işi; en sağlam), (b) WebView'da WebCodecs/Canvas + `MediaRecorder` ile 9:16 render (paket değişmez, ama kalite/codec sınırlı). Karar gerekiyor.
- **Sonuçların galeride görünmesi:** bitmiş klipleri `generations` koleksiyonuna `GeneratedMedia` biçiminde yazmak (`mediaType:'video'`, `folderId` = seri klasörü); böylece Gallery/klasör/zip export bedavaya gelir.

**Dokunulması gereken upstream dosyalar (en az):**
1. `desktop/server/main.mjs` — route kaydı (1-2 satır; dosya zaten fork'ta değişmiş).
2. `src/App.tsx` — paneli açan state + `<ContentFactoryPanel/>` (≈5 satır, `App.tsx:1715` civarı).
3. `src/components/WorkspaceBar.tsx` — "Content Factory" düğmesi (1 satır, satır 22-25 arası), yalnız `isLocalWorkspace()` iken.
4. İsteğe bağlı: `desktop/server/store.mjs:8` `TABLES`'a `content_factory_runs` (yalnız UI `/local/query` ile okuyacaksa; sunucu tarafı `put/get` için gerekmez).
5. Video indirme MIME'ı: `http.mjs:7,14` mp4/mp3/wav'ı zaten servis ediyor; değişiklik yok.

`api/` altına dosya eklemek gerekmez (web/Vercel'e dokunulmaz).

## 5. Hattı engelleyebilecek bilinen hatalar (REVIEW.md)

- **Kapatıldı:** Y1/Y2 masaüstünde (`jobLoop.mjs`, deneme sayacı + `failed`), Y5 (Node 24.22.1).
- **Açık — Y3:** `claim_image_job` emülasyonunda eşzamanlılık sınırı/cooldown yok, lease 60 sn (`store.mjs:139-145`). Bir seride çok sayıda görsel kuyruğa atılırsa önemli; `jobLoop` concurrency=2 kısmen sınırlıyor.
- **Açık — Y4:** `updateVideoStatus` hatayı yutuyor (`storageService.ts:1641-1668`, catch sadece `console.warn`); `task_id` yazımı kontrolsüz (`App.tsx:943`); oturum kontrolü görev oluşturulduktan sonra (`App.tsx:950`). Mevcut video yolunu kullanırsak ücretli görev kaybolabilir → orkestratörü bu yoldan geçirmemek bunun en ucuz çözümü.
- **Açık — O2:** `api/seedance-video.ts:34-43` task ID kaydı başarısız olursa kayıp.
- **Açık — O3:** watchdog `setState` içinde ağ yazıyor; fal `pollImageTask` sınırsız (`App.tsx:347-376`, `falImageService.ts:159`).
- **Açık — O4:** frontend fiilen tipsiz (`@types/react` yok) → yeni panelde tip güvencesi zayıf; yeni modülü `lib/` altında saf TS + test ile yazmak gerekir.
- **WIRO_PLAN riskleri:** 240 sn yoklama penceresi aşılırsa ücretli Wiro görevi kaybolabilir (video için daha olası; görev kimliğini Run'dan hemen sonra kalıcı yazmak şart). `outputs[]` URL alanı/CDN host'u ücretli denemeyle doğrulanmadı.

## 6. Testler (çalıştırılmadı)

- `npm run typecheck` → `tsc --noEmit && tsc --noEmit -p api/tsconfig.json`
- `npm test` → `node --test tests/*.test.mjs` (ör. `wiro-provider`, `claude-cli`, `provider-routing`, `image-job-queue`, `local-workspace`, `desktop-parity`)
- `npm run test:macos` → `swift test --package-path desktop/macos` (yalnız Swift değişirse)
- Diğer: `npm run build`, `npm run build:desktop`, `npm run audit` (yayından önce), `node scripts/test-local-generation.mjs '<app>'`.
- Yeni modül için desen: `tests/wiro-provider.test.mjs` ve `tests/claude-cli.test.mjs` sahte `fetchImpl`/`spawnImpl` enjekte ediyor; orkestratör de `post`, `run` bağımlılıklarını parametre almalı ki Wiro çağrılmadan test edilsin.
