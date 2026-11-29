# Mimari

Bu proje tek bir PC'de yerel sunucu olarak çalışır. Telefon (PWA) önce aynı ağdan,
sonra Tailscale üzerinden bu sunucuya bağlanır. Maliyet hedefi sıfırdır; ücretli
servis kullanılmaz.

## Bileşenler

- **Fastify sunucusu**: HTTP API. `/health` dışındaki tüm uçlar Bearer token ister.
- **SQLite**: `jobs`, `job_events` ve `settings` tabloları. Yerleşik `node:sqlite`
  kullanılır.
- **Worker**: Aşamaları sırayla çalıştıran döngü. Varsayılan olarak tek job'ı
  işler.
- **Job klasörleri**: Her job'ın dosyaları `jobs/<id>/` altında tutulur.
- **Ajan adaptörü**: Ağır işleri (animasyon, kurgu) yapan kodlama ajanıyla konuşan
  arayüz. Bu adımda yalnızca arayüz, kayıt sistemi ve sahte `dummy` adaptör vardır.

## 1. Ajan adaptörü

Animasyon ve kurgu gibi ağır işler bir kodlama ajanına devredilir. Varsayılan ajan
OpenCode olacak; ayarlardan ajan ve model değiştirilebilecek. Sunucu ajana her
zaman aynı paketi verir:

- job klasörü
- `brief.md`
- `plan.json`
- `assets/` (ses ve görseller)
- Gemini'nin önerileri

Ajan işi bitirince `output/` altına final videoyu ve `decision_log.md` dosyasını
bırakır. Sunucunun ajanla ilişkisi "başlat, bekle, çıktıyı kontrol et" düzeyindedir.
Ajan, model ve kota durumu job üzerinde saklanır; böylece kullanıcı ajanı/modeli
değiştirip işe devam edebilir.

## 2. Üç parçalı düzen: kullanıcı notu, Gemini önerisi, ajan kararı

Animasyon, kurgu ve düzeltme adımlarında önce Gemini bir **öneri** üretir. Ajan her
öneri için karar verir:

- aynen al,
- geliştirerek al,
- reddet ve kendi çözümünü uygula.

Kararlar `decision_log.md` dosyasına yazılır. **Kullanıcı notu şartnamedir**; Gemini
önerisi yalnızca tavsiyedir. Bu nedenle her job için üç girdi ayrı saklanır:
`user_note`, `gemini_suggestion`, `agent_decisions`. Bu adımda job tablosunda
`user_note` tutulur; diğer ikisi sonraki adımlarda aynı job klasörü ve veritabanı
üzerinde eklenecek.

## 3. Önizleme ve render

Ajan web tabanlı (HTML/JS) bir kurgu sayfası üretir. Bu sayfa zaman çizelgesini
kontrol edebilmeli; örneğin `seekTo(saniye)` fonksiyonu sunulmalıdır. Sunucu daha
sonra tarayıcıyı arka planda açıp kare yakalayarak `ffmpeg` ile mp4 üretir.

Kullanıcı önce önizler, sonra "Render al" der. Bu yüzden bu iskelette `render`
aşaması onay ister. Her düzeltme yeni bir sürüm oluşturur: `versions/v1`, `v2`,
`v3`. Job klasöründe `versions/` dizini bunun için hazırdır.

## 4. Kesintiye dayanıklılık

PC kapanıp açılınca işler kaldığı yerden devam etmelidir. Bunun için:

- Her job'ın **sıradaki aşama indeksi** veritabanında tutulur. Worker yeniden
  başladığında tamamlanmış aşamaları tekrar çalıştırmaz.
- Aşamalar **idempotent** yazılmalıdır; aynı aşama tekrar çalışsa bile aynı sonucu
  üretmelidir. Job klasörü oluşturma bu prensiple çalışır: var olan dosyalar
  korunur.
- Ajan kotası dolarsa job `paused_quota` durumuna geçer. Kullanıcı ajanı/modeli
  değiştirip `resume` çağrısıyla devam ettirir.
- Onaylar ve tüm durum değişiklikleri `job_events` tablosuna append-only olarak
  yazılır; bu sayede hangi aşamanın onaylandığı yeniden başlatmada da bilinir.

## 5. Ortak dil: plan.json

Sahne planı `plan.json` dosyasıdır. Şema `schemas/plan.schema.json` içindedir.
Her sahne şunları taşır:

- sahne numarası (`scene`),
- metin (`text`),
- ses dosyası (`audio`),
- görsel dosyası (`image`) veya otomatik üretim işareti (`autoGenerateImage`),
- isteğe bağlı süre ve notlar.

Dosyanın kökünde bir `version` alanı ve `scenes` dizisi bulunur.

## Aşamalar

Sıra sabittir:

1. `scenario` — senaryo ve sahne planı
2. `audio` — seslendirme / ses üretimi
3. `visuals` — görsel üretimi
4. `matching` — ses, görsel ve sahne eşleştirme
5. `animation` — 2.5D animasyon
6. `editing` — kurgu
7. `render` — önizleme sonrası render (onay ister)
8. `publish` — YouTube, Instagram, Facebook yükleme

Bu adımda hepsi "henüz uygulanmadı" yazıp başarılı dönen sahte aşamalardır. Bir
aşama üç sonuçtan birini döndürür: `done` (tamam), `waiting_approval` (onay
bekliyor), `paused_quota` (kota doldu). Ajan kotası hata olarak fırlatılırsa worker
bunu da `paused_quota` durumuna çevirir.

## Durumlar

`queued`, `running`, `waiting_approval`, `paused_quota`, `done`, `failed`,
`cancelled`.

Akış:

- `queued` → worker alır → `running`
- Aşamalar biter → `done`
- Onay gereken aşamada → `waiting_approval`; `approve` → `running`
- Kota → `paused_quota`; `resume` (ajan/model override) → `running`
- Hata → `failed`; `resume` ile tekrar denenebilir
- `cancel` → `cancelled`

## Veritabanı

- `jobs`: job kimliği, başlık, kullanıcı notu, durum, sıradaki aşama indeksi,
  ajan, model, hata, zaman damgaları.
- `job_events`: append-only olay kaydı (`job_created`, `stage_started`,
  `stage_done`, `waiting_approval`, `stage_approved`, `paused_quota`,
  `job_resumed`, `job_done`, `job_failed`, `job_cancelled`).
- `settings`: anahtar/değer. `defaultAgent` ve `defaultModel`.

## Bu adımda olmayanlar

Telefon arayüzü, Gemini/model çağrıları, TTS, animasyon, render, sosyal medya
entegrasyonları ve gerçek OpenCode adaptörü sonraki adımlarda eklenecek. Bu adım
yalnızca iskelet ve sahte aşamalardır.
