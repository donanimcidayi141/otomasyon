# Mimari

Bu proje tek bir PC'de yerel sunucu olarak çalışır. Telefon (PWA) önce aynı ağdan,
sonra Tailscale üzerinden bu sunucuya bağlanır. Maliyet hedefi sıfırdır; ücretli
servis kullanılmaz.

## Bileşenler

- **Fastify sunucusu**: HTTP API ve PWA statik dosyaları. Korumalı uçlar oturum
  çerezi ya da Bearer token ile açılır.
- **SQLite**: `jobs`, `job_events` ve `settings` tabloları. Yerleşik `node:sqlite`
  kullanılır.
- **Worker**: Aşamaları sırayla çalıştıran döngü. Varsayılan olarak tek job'ı
  işler.
- **Job klasörleri**: Her job'ın dosyaları `jobs/<id>/` altında tutulur.
- **Ajan adaptörü**: Ağır işleri (animasyon, kurgu) yapan kodlama ajanıyla konuşan
  arayüz. Bu adımda yalnızca arayüz, kayıt sistemi ve sahte `dummy` adaptör vardır.
- **Gemini istemcisi**: `src/ai/gemini.ts`, düz `fetch` ile Gemini REST API'sini
  kullanır. JSON modu, zaman aşımı, artan beklemeli yeniden deneme, token sayacı
  ve 429/kota durumunda `AgentQuotaError` üretir.
- **Prompt şablonları**: `prompts/` altında sürümlenmiş Markdown dosyaları;
  `prompts/user/` ile kullanıcı kendi şablonunu geçebilir.
- **PWA kabuğu**: `web/` altında Vite + Preact ile derlenen mobil arayüz. Çıktı
  `web/dist` altındadır ve aynı Fastify sunucusundan servis edilir.
- **Kimlik doğrulama**: `POST /auth/login` ile şifre kontrolü ve süreli oturum
  çerezi. CLI için Bearer token yolu korunur.
- **Görsel işleme**: `src/images/`, `sharp` ile içerik doğrulama, EXIF yönü,
  metaveri temizleme, 2560 px'e normalleştirme ve 400 px önizleme üretir.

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
Kök alanlar:

- `version` — plan sürümü,
- `meta` — başlık, video türü (`short`/`long`), en-boy oranı (`9:16`/`16:9`),
  dil, hedef süre, platformlar, toplam anlatım karakteri (`totalNarrationChars`).
  `short` dikey `9:16`, `long` yatay `16:9` olur. Toplam karakter sayısı TTS
  kotası planlaması için saklanır.
- `characters[]` — `id`, ad, betimleme, tasarım promptu; isteğe bağlı `voice`,
  `reference_images[]` ve `library_ref`.
- `chapters[]` — `id`, başlık, sahne id listesi.
- `scenes[]` — `id`, numara, bölüm id, anlatım metni, görsel betimleme, görsel
  promptu, karakter id'leri, isteğe bağlı `speaker`, tahmini süre,
  `audio {source, file, ...}` ve `image {source, file, width, height, fit_status,
  pending_animation}`.

`audio.source` `user` veya `auto`; `image.source` `user`, `auto` veya
`animation_2_5d` olabilir. Varsayılan kaynak `auto`'dur. `image.fit_status`
`uyumlu` ya da `farklı oran`; kırpma/kenar doldurma kararı kurgu aşamasına
bırakılır. `image.pending_animation` true ise sahne 2.5D animasyona bırakılmıştır. Plan dosyası ilk
oluşturulduğunda boş bir iskelet yazılır; gerçek plan senaryo aşamasında üretilir.

## Aşamalar

Sıra sabittir:

1. `scenario` — senaryo ve sahne planı (gerçek, Gemini; sonunda onay bekler)
2. `audio` — seslendirme / ses üretimi (gerçek; karma user+auto)
3. `visuals` — görsel yükleme/doğrulama ve 2.5D işaretleme (gerçek)
4. `matching` — ses, görsel ve sahne eşleştirme
5. `animation` — 2.5D animasyon
6. `editing` — kurgu
7. `render` — önizleme sonrası render (onay ister)
8. `publish` — YouTube, Instagram, Facebook yükleme

`scenario`, `audio` ve `visuals` dışındaki aşamalar bu adımda hâlâ
"henüz uygulanmadı" yazıp başarılı dönen sahtelerdir. Bir aşama üç sonuçtan birini döndürür: `done` (tamam),
`waiting_approval` (onay bekliyor), `paused_quota` (kota doldu). Ajan kotası hata
olarak fırlatılırsa worker bunu da `paused_quota` durumuna çevirir.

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
- `sessions`: oturum çerezlerinin SHA-256 özeti, oluşturulma ve sona erme
  zamanları.

## 6. Telefon PWA kabuğu

Telefon arayüzü ayrı bir sunucu değildir. Vite + Preact ile derlenen statik
dosyalar `web/dist` altına çıkar ve Fastify aynı porttan servis eder. Arayüz
mobil öncelikli, koyu/açık temalı ve büyük dokunma alanlarıyla tasarlanır;
`env(safe-area-inset-*)` ile çentik payı bırakılır.

PWA üç parçadan oluşur:

- `manifest.webmanifest`: ad, ikonlar, `standalone` görünüm, tema rengi.
- Service worker (`sw.js`): yalnızca uygulama kabuğunu önbelleğe alır. `/jobs`,
  `/settings`, `/auth` ve `/health` yolları açıkça ağ-only bırakılır; API ve job
  verisi asla önbelleğe alınmaz.
- İkonlar: `scripts/generate-icons.mjs` ile üretilen PNG'ler.

Sunucuya ulaşılamadığında arayüz "PC'ye ulaşılamıyor" ekranı gösterir. Ana ekran
`/health` uçunu 10 saniyede bir, iş listesini 5 saniyede bir yeniler.

## 7. Kimlik doğrulama ve güvenlik

- Şifre `APP_PASSWORD` ortam değişkeninden gelir. Karşılaştırma, iki değerin
  SHA-256 özeti üzerinden `timingSafeEqual` ile yapılır.
- Başarılı giriş `sessions` tablosuna rastgele bir token yazar; çerez yalnızca
  token'ı taşır (`HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age`). Süre
  `SESSION_TTL_DAYS` (varsayılan 30 gün) ile ayarlanır. HTTPS isteklerinde çerez
  `Secure` olur.
- Başarısız girişler IP başına sayılır; her denemede bekleme süresi katlanarak
  artar (üst sınır 5 dakika) ve limit aşılınca `429` döner.
- `/health`, `/auth/login`, `/auth/me`, `/auth/logout` ve statik dosyalar açıktır;
  `/jobs` ve `/settings` korumalıdır.
- Sunucu varsayılan olarak `127.0.0.1` dinler. `HOST` ile değiştirilebilir ancak
  varsayılan `APP_TOKEN` veya `APP_PASSWORD` kullanılıyorsa loopback dışına
  bağlanma reddedilir.
- Dış erişim `tailscale serve` ile tailnet içinde HTTPS olarak sağlanır; Funnel
  (herkese açık internet) kullanılmaz.
- CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` ve
  `Permissions-Policy` her yanıta eklenir.

## 8. Senaryo aşaması (Gemini)

`scenario` aşaması şu akışı izler:

1. `brief.md` okunur. `<!-- input-type: idea|scenario -->` ve
   `<!-- video-type: short|long -->` yorumları girdi türünü ve videonun yatay mı
   dikey mi olacağını belirler.
2. Daha önce geçerli bir plan yazıldıysa Gemini tekrar çağrılmaz; aşama
   `waiting_approval` döner (idempotent).
3. Girdi türü `idea` ise `scenario.default.md`, `scenario` ise
   `scenario.user-input.md` şablonu kullanılır. İkincisi hikâyeleştirmeyi atlar.
4. Gemini'den yapılandırılmış JSON istenir. Yanıt normalize edilir (eksik
   id'ler, `audio`/`image` varsayılanları, en-boy oranı ve toplam anlatım
   karakteri hesaplanır) ve şemaya göre doğrulanır.
5. Doğrulama başarısızsa hata ve geçersiz yanıt modele geri verilerek en fazla 2
   kez onarım istenir. Hâlâ geçersizse aşama hata fırlatır; worker job'ı `failed`
   yapar ve neden `job_events` içine yazılır.
6. Plan `plan.json` dosyasına yazılır ve aşama `waiting_approval` döner.
   Kullanıcı planı `GET/PUT /jobs/:id/plan` ile inceler/düzenler. `PUT` eski
   planı `versions/plan.vN.json` olarak saklar. Onaydan sonra aşama Gemini'yi
   çağırmadan `done` döner.

Senaryo önerisi `POST /scenario/suggest` ayrı bir hafif istektir; iş oluşturmaz,
yalnızca başlık + özet listesi döndürür.

## 9. Ses (audio) aşaması

Ses aşaması her sahnenin sesini hazırlar ve `plan.json`'ı günceller.

- `audio.source = "user"`: kullanıcının yüklediği dosya. Yükleme
  `POST /jobs/:id/audio/upload` ile multipart akış olarak diske yazılır; sunucu
  dosya adını üretir (orijinal ad yalnızca metadata), boyut sınırı uygulanır
  (`MAX_UPLOAD_MB`, varsayılan 200). Dosya içeriği `ffprobe` ile doğrulanır,
  `ffmpeg` ile 48 kHz mono WAV'a normalleştirilir, `loudnorm` uygulanır ve süre
  ölçülür.
- `audio.source = "auto"`: TTS zinciri ile üretilir.

Kullanıcı sesi kaynağı olup dosyası olmayan sahneler toplanır; aşama
`waiting_approval` döner ve eksik sahne numaralarını mesajda yazar. Kullanıcı
onaylarsa (`stage_approved`) bu sahneler `auto` kabul edilir ve seslendirilir.

TTS sağlayıcıları:

- `edge` (varsayılan): Microsoft Edge sesleri, `edge-tts` üzerinden. Python
  modülü varsa `scripts/edge_tts_helper.py` ile ses + kelime/cümle zamanları
  alınır; yalnızca ikili (binary) varsa zamanlar olmadan çalışır.
- `piper` (yerel): yalnızca `PIPER_BIN` ve `PIPER_MODEL` tanımlıysa.
- `google` (Chirp 3 HD): varsayılan kapalı; anahtar + ayar gerekir. Aylık karakter
  sayacı `provider_usage` tablosunda tutulur, `googleMonthlyCap` sınırında atlanır.

Zincir `settings.ttsChain` ile sıralanır; yalnızca kullanılabilir sağlayıcılar
denenir, biri hata verirse sıradakine geçilir ve seçim olaylara yazılır. Uzun
metinler cümle sınırlarından parçalanır, parçalar birleştirilir. Önbellek anahtarı
(metin + ses + sağlayıcı) özetidir; aynıysa yeniden sentezlenmez. Aşama
idempotenttir: dosyası ve süresi olan sahneler atlanır.

Çıktı: `assets/audio/scene-<no>.wav` ve varsa `scene-<no>.timings.json`.
`plan.json` içine her sahne için `duration_sec`, `provider`, `timings_file` ve
`meta.totalDurationSeconds` yazılır. `short` videoda toplam 60 sn'yi aşarsa olaya
uyarı yazılır (engellenmez).

## 10. Görseller (visuals) aşaması

Her sahnenin görseli iki yoldan biriyle hazırlanır:

- `image.source = "user"`: kullanıcının yüklediği görsel (Google Flow, telefon ya
  da başka kaynak). Dosya doğrulanır ve "hazır" işaretlenir.
- `image.source = "auto"` ya da `"animation_2_5d"`: dosya aranmaz; sahne 8.
  adımdaki 2.5D animasyona bırakılır (`pending_animation = true`).

Bu adımda görsel **üretilmez**; yalnızca yükleme, doğrulama, normalleştirme ve
işaretleme vardır. İki kaynak aynı videoda karışabilir.

### Klasör yapısı

```
jobs/<id>/assets/images/
  original/<file>      EXIF yönü uygulanmış, metaveri silinmiş tam çözünürlük
  normalized/<file>    en uzun kenar 2560 px, sRGB, png (alfa) / webp (alfa yok)
  thumb/<file>         en uzun kenar 400 px liste önizlemesi
  index.json           yüklenenlerin listesi ve ölçüleri
jobs/<id>/assets/characters/<charId>/...   karakter referans görselleri
library/characters/<ad>/...                iş bağımsız kütüphane
library/backgrounds/                       arka plan kütüphanesi (yer tutucu)
```

### Doğrulama ve gizlilik

- İçerik `sharp` ile gerçek biçimine göre doğrulanır (uzantıya güvenilmez).
  Kabul: jpeg, png, webp, heic/heif (sharp decode edebiliyorsa), avif.
- SVG **reddedilir** (içinde betik olabilir); imza içerikten tespit edilir.
- Piksel sınırı (varsayılan 100 MP) aşılırsa decompression bomb olarak reddedilir.
- Dosya boyutu sınırı varsayılan 50 MB (`MAX_IMAGE_UPLOAD_MB`).
- EXIF yönü uygulanır, ardından **tüm metaveri (konum dahil) silinir**. Saklanan
  üç sürüm de sanitize edilmiştir; ham dosya diskte tutulmaz.
- `fit_status` hedef çerçeveye (9:16 veya 16:9) göre `uyumlu` / `farklı oran`
  olarak hesaplanır; kırpma/kenar doldurma kurgu aşamasına bırakılır.

### Aşama ve manifest

`visuals` aşaması kaynak `user` olup dosyası eksik sahneleri toplar; eksik varsa
ve onay yoksa `waiting_approval` döner ve sahne numaralarını mesajda yazar. Onay
gelince bu sahneler `animation_2_5d` kabul edilir ve `pending_animation=true`
yapılır. Kaynak `auto`/`animation_2_5d` olan sahneler doğrudan bekleyen sayılır.

Çıktı `assets/visuals.manifest.json`:

```json
{
  "version": 1,
  "updatedAt": "...",
  "videoType": "short",
  "targetAspect": "9:16",
  "ready": 1,
  "pending": 2,
  "scenes": [
    { "no": 1, "id": "sahne-1", "source": "user", "file": "img-....webp",
      "width": 1080, "height": 1920, "fitStatus": "uyumlu", "status": "ready" },
    { "no": 2, "id": "sahne-2", "source": "animation_2_5d", "file": null,
      "width": null, "height": null, "fitStatus": null, "status": "pending_animation" }
  ]
}
```

Aşama idempotenttir: her çalıştırmada plan ve manifest aynı kurallarla yeniden
hesaplanır. Aynı dosya birden çok sahneye atanabilir.

### API

- `POST /jobs/:id/images/upload` (multipart, çoklu)
- `GET /jobs/:id/images`, `GET /jobs/:id/images/:file`,
  `GET /jobs/:id/images/:file/thumb`, `DELETE /jobs/:id/images/:file`
- `POST /jobs/:id/images/assign {scene_no, file}`,
  `POST /jobs/:id/images/unassign {scene_no}`
- `POST/GET/DELETE /jobs/:id/characters/:charId/images[/:file]`
- `POST /library/characters/:name/images`, `GET /library/characters`
- `GET /jobs/:id/visuals` — manifest

Atama ve kaldırma, mevcut plan sürümleme mantığıyla eski planı
`versions/plan.vN.json` olarak saklar.

## Bu adımda olmayanlar

Gemini/model çağrıları, TTS, görsel/animation/render üretimi, sosyal medya
entegrasyonları ve gerçek OpenCode adaptörü sonraki adımlarda eklenecek. Ayrıntılı
iş başlatma ve kurgu/onay ekranları da kapsam dışıdır; bu adımda yalnızca kabuk ve
temel işlemler vardır.
