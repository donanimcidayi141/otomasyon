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
9. `/health` dışındaki tüm HTTP uçları `Authorization: Bearer APP_TOKEN` ister.
10. Önizleme web tabanlıdır; kurgu sayfası `seekTo(saniye)` gibi zaman çizelgesi
    kontrolü sunmalıdır. Her düzeltme yeni sürüm: `versions/v1`, `v2`, ...
11. Durum değişikliklerini `job_events` tablosuna append-only yaz.
12. Bu adımın kapsamı dışındakiler (telefon arayüzü, Gemini/TTS/render/sosyal
    medya, gerçek OpenCode adaptörü) ancak açıkça istenirse eklenir.

## Kod stili

- TypeScript, ESM (`"type": "module"`). Göreli importlarda `.js` uzantısı kullan.
- `strict` ve `noUncheckedIndexedAccess` açık; `any` kullanma, gerekirse dar tip
  veya `unknown` tercih et.
- Fastify 5, yerleşik `node:sqlite` (`DatabaseSync`), Vitest.
- Fonksiyonlar küçük ve tek sorumluluklu olsun. Veritabanı erişimi `src/db` ve
  `src/jobs/repo.ts`, iş kuralları `src/jobs/service.ts`, orkestrasyon
  `src/worker/worker.ts` içinde kalsın.
- Kullanıcıya görünen metinler Türkçe; tanımlayıcılar İngilizce.
- **Yorum ekleme.** Kod kendi kendini açıklamalı; açıklama gerekiyorsa dokümana
  yaz.
- Sırları ve token'ları loglama.

## Komutlar

```bash
npm install          # bağımlılıklar
npm run dev          # geliştirme sunucusu (izleme modunda)
npm start            # sunucu (tek sefer)
npm test             # vitest
npm run typecheck    # tsc --noEmit
npm run demo         # sahte job + yeniden başlatma demosu
npm run cli -- list  # CLI
```

## Bitirmeden önce

- `npm run typecheck` ve `npm test` başarılı olmalı.
- Yeni davranış eklediysen test ekle veya güncelle.
- Kullanıcı açıkça istemedikçe commit atma. Atarken `git status` ve `git diff`
  incele; yalnızca ilgili dosyaları ekle; `.env` ve `data/` commit etme.
- Belirsiz bir yerde en basit seçeneği seç ve nedenini `docs/DECISIONS.md`'ye yaz.
