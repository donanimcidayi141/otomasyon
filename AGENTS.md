# AGENTS.md

Bu dosya, bu projede çalışan kodlama ajanları için kuralları, kodu ve komutları
tanımlar.

## Proje

Tek PC'de yerel çalışan video üretim otomasyonu. Telefondaki PWA'dan kumanda
edilecek. Her video bir "job"dır. Maliyet hedefi sıfırdır; ücretli servis
kullanılmaz.

Ayrıntılar:

- `docs/ARCHITECTURE.md` — mimari ve aşamalar
- `docs/DECISIONS.md` — alınan kararlar ve gerekçeleri
- `schemas/plan.schema.json` — sahne planı şeması
- `prompts/README.md` — Gemini prompt şablonları ve override yöntemi

## Değişmez kurallar

1. Ücretli servis/API kullanma. Yalnızca yerel ve ücretsiz araçlar.
2. `.env` dosyasını ve sırları asla commit etme, loglama. Yeni anahtarlar için
   `.env.example` içine boş yer tutucu ekle.
3. Kullanıcı notu (`user_note`) şartnamedir; Gemini önerisi yalnızca tavsiyedir.
   Ajan kararları `decision_log.md` dosyasına yazılır.
4. Ajan adaptörüne her zaman aynı paket verilir: job klasörü + `brief.md` +
   `plan.json` + `assets/` + Gemini önerileri. Ajan `output/` altına çıktı ve
   `decision_log.md` bırakır. Sunucu yalnızca başlatır, bekler, çıktıyı kontrol
   eder.
5. Her aşama idempotent olmalıdır; yeniden çalıştırmak aynı sonucu vermeli.
6. Job durumları: `queued`, `running`, `waiting_approval`, `paused_quota`, `done`,
   `failed`, `cancelled`.
7. Aşama sırası: `scenario`, `audio`, `visuals`, `matching`, `animation`,
   `editing`, `render`, `publish`.
8. Aşamalar üç sonuçtan birini döndürür: `done`, `waiting_approval`,
   `paused_quota`. Ajan kotası `AgentQuotaError` ile fırlatılırsa `paused_quota`
   olur.
9. `/health`, `/auth/*` ve statik dosyalar dışındaki tüm HTTP uçları oturum
   çerezi ya da `Authorization: Bearer APP_TOKEN` ister. CLI için Bearer yolu her
   zaman çalışır.
10. Önizleme web tabanlıdır; kurgu sayfası `seekTo(saniye)` gibi zaman çizelgesi
    kontrolü sunmalıdır. Her düzeltme yeni sürüm: `versions/v1`, `v2`, ...
11. Durum değişikliklerini `job_events` tablosuna append-only yaz.
12. Bu adımın kapsamı dışındakiler (Gemini/TTS/render/sosyal medya, gerçek
    OpenCode adaptörü) ancak açıkça istenirse eklenir.
13. Sunucu varsayılan olarak `127.0.0.1` dinler. Varsayılan `APP_TOKEN` veya
    `APP_PASSWORD` ile loopback dışına bağlanma reddedilir. Telefon erişimi
    Tailscale Serve ile yapılır; Funnel (herkese açık internet) kullanılmaz.
14. PWA service worker yalnızca uygulama kabuğunu önbelleğe alır. `/jobs`,
    `/settings`, `/auth` ve `/health` istekleri asla önbelleğe alınmaz.
15. Şifre ve token loglanmaz. Giriş karşılaştırması zamanlama saldırısına
    dayanıklı olmalıdır.
16. Gemini anahtarı yalnızca `.env` üzerinden okunur ve asla loglanmaz. Model adı
    uydurulmaz; `npm run cli -- gemini-models` çıktısından seçilir. Kota (429)
    `AgentQuotaError` ile `paused_quota`'ya, diğer geçici hatalar artan
    beklemeli yeniden denemeye gider.
17. `plan.json` tek doğruluk kaynağıdır ve `schemas/plan.schema.json` ile
    doğrulanır. Gemini çıktısı normalize edilir, geçersizse en fazla 2 onarım
    denemesi yapılır. `PUT /jobs/:id/plan` eski planı `versions/plan.vN.json`
    olarak saklar.
18. Senaryo aşaması önce çalışır, planı üretir ve `waiting_approval` döner.
    Onaydan sonra `StageContext.approved` sayesinde Gemini tekrar çağrılmadan
    `done` döner.
19. Prompt değişiklikleri `prompts/` altında sürümlenir (`<!-- version: N -->`).
    Kullanıcı şablonları `prompts/user/` altına konur; varsayılanların yerine
    otomatik seçilir. Kullanıcı senaryosu verildiğinde hikâyeleştirme atlanır.
20. Testlerde Gemini ağ çağrısı yapılmaz; sahte istemci (`tests/fakeGemini.ts`)
    veya enjekte edilen `fetchImpl` kullanılır.
21. Ses yüklemeleri akışla diske yazılır; dosya adını sunucu üretir, orijinal ad
    yalnızca metadata'dır. İçerik `ffprobe` ile doğrulanır (uzantıya güvenilmez),
    boyut sınırı ve path traversal koruması uygulanır.
22. Tüm ses 48 kHz mono WAV'a normalize edilir, `loudnorm` uygulanır; sessizlik
    kırpma isteğe bağlıdır. `ffmpeg`/`ffprobe` yoksa anlaşılır hata verilir.
23. TTS zinciri `settings.ttsChain` sırasıyla denenir; yalnızca kullanılabilir
    sağlayıcılar. edge varsayılan, Piper yalnızca yapılandırılırsa, Google
    varsayılan kapalı ve aylık karakter sayacı veritabanında tutulur.
24. TTS önbelleği (metin + ses + sağlayıcı) özetiyle çalışır; ses aşaması
    idempotenttir, tamamlanmış sahneleri atlar. Kelime/cümle zamanları
    `scene-N.timings.json` olarak saklanır.
25. Testlerde TTS sağlayıcıları ve ffmpeg çağrıları taklit edilir
    (`tests/fakeAudio.ts`); gerçek ağa çıkılmaz. ffmpeg entegrasyon testi araç
    yoksa atlanır.
26. Görseller `sharp` ile İÇERİĞE göre doğrulanır (uzantıya güvenilmez); SVG
    reddedilir. EXIF yönü uygulanır ve tüm metaveri (GPS dahil) silinir. Saklanan
    üç sürüm de (original/normalized/thumb) sanitize edilir.
27. Görsel piksel sınırı (`MAX_IMAGE_MEGAPIXELS`, varsayılan 100) ve dosya boyutu
    sınırı (`MAX_IMAGE_UPLOAD_MB`, varsayılan 50) uygulanır; path traversal
    reddedilir.
28. `visuals` aşaması görsel ÜRETMEZ: `user` kaynağı doğrular, `auto` ve
    `animation_2_5d` sahneleri `pending_animation=true` yapar. Eksik kullanıcı
    görseli onayla 2.5D'ye düşer. Manifest `assets/visuals.manifest.json`.
29. Kırpma/kenar doldurma kararı verilmez; yalnızca `fit_status`
    (`uyumlu`/`farklı oran`) hesaplanır ve kurgu aşamasına bırakılır.
30. İş bağımsız kütüphane `library/characters/<ad>/` ve `library/backgrounds/`
    altındadır; `library/` commit edilmez.

## Kod stili

- TypeScript, ESM (`"type": "module"`). Göreli importlarda `.js` uzantısı kullan.
- `strict` ve `noUncheckedIndexedAccess` açık; `any` kullanma, gerekirse dar tip
  veya `unknown` tercih et.
- Fastify 5, yerleşik `node:sqlite` (`DatabaseSync`), Ajv (plan doğrulama),
  Vitest.
- Frontend: Vite + Preact, `web/` altında; çıktı `web/dist`, aynı sunucudan
  servis edilir. Ayrı backend sunucusu yok.
- Görseller: `sharp` (native, ön derlenmiş ikili `npm install` ile gelir).
- Fonksiyonlar küçük ve tek sorumluluklu olsun. Veritabanı erişimi `src/db` ve
  `src/jobs/repo.ts`, iş kuralları `src/jobs/service.ts`, orkestrasyon
  `src/worker/worker.ts`, kimlik doğrulama `src/auth/`, Gemini ve plan mantığı
  `src/ai/`, senaryo aşaması `src/stages/scenario.ts`, ses araçları ve TTS
  `src/audio/`, ses aşaması `src/stages/audio.ts`, görsel işleme `src/images/`,
  görsel aşaması `src/stages/visuals.ts` içinde kalsın.
- Kullanıcıya görünen metinler Türkçe; tanımlayıcılar İngilizce.
- **Yorum ekleme.** Kod kendi kendini açıklamalı; açıklama gerekiyorsa dokümana
  yaz.
- Sırları ve token'ları loglama.

## Komutlar

```bash
npm install           # bağımlılıklar (web workspace dahil)
npm run dev           # web'i derler + sunucu (izleme modunda)
npm run dev:web       # sadece Vite geliştirme sunucusu
npm start             # sunucu (tek sefer)
npm run build         # web derle + tip kontrolü
npm run build:web     # web/dist üret
npm test              # web derle + vitest
npm run typecheck     # sunucu + web tip kontrolü
npm run demo          # sahte job + yeniden başlatma demosu
npm run smoke:gemini  # gerçek anahtarla küçük plan üretimi
npm run cli -- list   # CLI
npm run cli -- gemini-models  # kullanılabilir Gemini modelleri
npm run cli -- tts-voices     # kullanılabilir TTS sesleri
npm run cli -- tts-test "Merhaba dünya"  # gerçek ses üretimi
npm run cli -- usage          # aylık TTS kullanımı
npm run cli -- images list <jobId>
npm run cli -- images assign <jobId> <sceneNo> <file>
npm run cli -- images unassign <jobId> <sceneNo>
npm run cli -- library list
node scripts/generate-icons.mjs  # PWA ikonlarını yeniden üret
```

## Bitirmeden önce

- `npm run typecheck` ve `npm test` başarılı olmalı.
- Yeni davranış eklediysen test ekle veya güncelle.
- Kullanıcı açıkça istemedikçe commit atma. Atarken `git status` ve `git diff`
  incele; yalnızca ilgili dosyaları ekle; `.env` ve `data/` commit etme.
- Belirsiz bir yerde en basit seçeneği seç ve nedenini `docs/DECISIONS.md`'ye yaz.
