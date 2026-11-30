# Video Otomasyon

[English](README.md) · **Türkçe**

PC'de çalışan, telefondaki bir PWA'dan kumanda edilecek video üretim otomasyonu.
Şu an yerel sunucu, SQLite, job klasörleri, sahte aşamalar ve mobil PWA kabuğu
vardır. Gemini, ses/görsel üretimi, render ve yayın entegrasyonları sonraki
adımlarda gelecek.

## Gereksinimler

- Node.js **22.13+** (yerleşik `node:sqlite` flagsiz kullanılabilsin diye).
  Geliştirme Node 26 / Linux'ta yapıldı.
- Windows, macOS ve Linux'ta çalışır. Kurulum için ekstra C++ derleyicisi gerekmez.

## Kurulum

```bash
npm install
cp .env.example .env
# .env içinde APP_TOKEN ve APP_PASSWORD değerlerini uzun ve rastgele yapın
```

`.env` **asla** commit edilmez. `APP_TOKEN` ya da `APP_PASSWORD` ayarlanmazsa
sunucu geliştirme için varsayılan değerleri kullanır ve uyarı basar. Bu varsayılan
değerlerle sunucu yalnızca `127.0.0.1` üzerinde çalışabilir; dış adrese bağlanmak
reddedilir.

## Komutlar

| Komut | Açıklama |
| --- | --- |
| `npm run dev` | Web arayüzünü derler ve sunucuyu izleme modunda başlatır |
| `npm start` | Sunucuyu tek seferlik başlatır (önce `npm run build:web`) |
| `npm run build` | Web arayüzünü derler ve TypeScript tip kontrolü yapar |
| `npm run build:web` | Yalnızca `web/dist` çıktısını üretir |
| `npm run dev:web` | Vite geliştirme sunucusu (ayrı port, sadece tasarım için) |
| `npm test` | Web'i derler ve Vitest testlerini çalıştırır |
| `npm run typecheck` | Sunucu ve web TypeScript tip kontrolü |
| `npm run demo` | Sahte bir job'ı aşamalardan geçirir, yeniden başlatmada devam ettiğini gösterir |
| `npm run smoke:gemini` | Gerçek Gemini anahtarıyla küçük bir plan.json üretir (anahtarı göstermez) |
| `npm run cli -- add "Başlık" --note "..."` | Yeni job ekler (`--scenario`, `--video-type short|long`) |
| `npm run cli -- gemini-models` | Gemini API'den kullanılabilir modelleri listeler |
| `npm run cli -- suggest --tur short --tema "..." --adet 3` | Gemini'den video fikri önerileri alır |
| `npm run cli -- tts-voices [--provider edge] [--lang tr]` | Kullanılabilir TTS seslerini listeler |
| `npm run cli -- tts-test "Metin" [--voice ...]` | Gerçek bir ses dosyası üretir |
| `npm run cli -- usage` | Sağlayıcı bazında aylık karakter kullanımını gösterir |
| `npm run cli -- images list <jobId>` | Job görsellerini listeler |
| `npm run cli -- images assign <jobId> <sceneNo> <file>` | Görseli sahneye atar ve planı sürümler |
| `npm run cli -- images unassign <jobId> <sceneNo>` | Sahneyi 2.5D'ye bırakır |
| `npm run cli -- library list` | Kütüphane karakterlerini listeler |
| `npm run cli -- list` | Job'ları listeler |
| `npm run cli -- status <jobId>` | Bir job'ın durumunu gösterir |

`npm run dev` tek komutla API'yi ve arayüzü aynı portta (varsayılan 3000) açar.
Arayüz `web/dist` altından servis edilir; ayrı bir sunucu yoktur. Frontend
değişikliklerinde `npm run dev` yeniden başlatılmalı veya `npm run build:web`
çalıştırılmalıdır.

## Telefon arayüzü (PWA)

- Tarayıcıdan `http://127.0.0.1:3000` (masaüstü) veya Tailscale adresinden açılır.
- İlk açılışta `APP_PASSWORD` ile giriş yapılır. Oturum, `HttpOnly` ve
  `SameSite=Strict` çerezle 30 gün (ayarlanabilir) sürer.
- Manifest, service worker ve ikonlar sayesinde "Ana ekrana ekle" ile
  standalone uygulama olarak çalışır.
- Service worker yalnızca uygulama kabuğunu önbelleğe alır. API ve job verisi
  asla önbelleğe alınmaz.
- PC'ye ulaşılamazsa "PC'ye ulaşılamıyor" ekranı gösterilir.

## HTTP API

`/health`, `/auth/login`, `/auth/me` ve `/auth/logout` dışındaki tüm uçlar
kimlik doğrulama ister. İki yöntem geçerlidir:

- PWA için `POST /auth/login` sonrası verilen oturum çerezi.
- CLI/otomasyon için `Authorization: Bearer <APP_TOKEN>`.

| Metot | Yol | Açıklama |
| --- | --- | --- |
| GET | `/health` | Sağlık kontrolü (kimlik istemez) |
| POST | `/auth/login` | Şifre ile giriş, oturum çerezi verir |
| POST | `/auth/logout` | Oturumu sonlandırır |
| GET | `/auth/me` | Oturum durumunu döndürür |
| POST | `/jobs` | Job oluşturur (`title`, `userNote`, `agent`, `model`) |
| GET | `/jobs` | Job'ları listeler |
| GET | `/jobs/:id` | Tek job |
| GET | `/jobs/:id/events` | Job olayları |
| POST | `/jobs/:id/approve` | Onay bekleyen job'ı onaylar |
| POST | `/jobs/:id/resume` | Duraklamış job'ı devam ettirir (`agent`, `model` override) |
| POST | `/jobs/:id/cancel` | Job'ı iptal eder |
| GET | `/jobs/:id/plan` | `plan.json` içeriğini döndürür |
| PUT | `/jobs/:id/plan` | Planı doğrular, eski sürümü `versions/` altına saklayıp kaydeder |
| POST | `/scenario/suggest` | Gemini'den kısa video fikri önerileri (`tur`, `tema`, `adet`) |
| POST | `/jobs/:id/audio/upload` | Çoklu ses yükler (multipart, varsayılan 200 MB) |
| GET | `/jobs/:id/audio` | Yüklenen sesleri listeler |
| GET | `/jobs/:id/audio/:file` | Ses dosyasını oynatma için akışla verir |
| DELETE | `/jobs/:id/audio/:file` | Ses dosyasını siler |
| POST | `/jobs/:id/audio/assign` | `{scene_no, file}` ile sahneye ses atar |
| POST | `/jobs/:id/audio/preview` | `{text, voice, provider?}` ile kısa örnek üretir (base64) |
| POST | `/jobs/:id/images/upload` | Çoklu görsel yükler (multipart, varsayılan 50 MB) |
| GET | `/jobs/:id/images` | Yüklenen görselleri (ölçü/oran/uyum) listeler |
| GET | `/jobs/:id/images/:file` | Normalleştirilmiş görseli akışla verir |
| GET | `/jobs/:id/images/:file/thumb` | Liste önizlemesini verir |
| DELETE | `/jobs/:id/images/:file` | Görseli siler |
| POST | `/jobs/:id/images/assign` | `{scene_no, file}` görseli sahneye atar |
| POST | `/jobs/:id/images/unassign` | `{scene_no}` sahneyi 2.5D'ye bırakır |
| GET | `/jobs/:id/visuals` | Görsel manifestini döndürür |
| POST | `/jobs/:id/characters/:charId/images` | Karakter referans görseli yükler |
| GET | `/jobs/:id/characters/:charId/images` | Karakter görsellerini listeler |
| DELETE | `/jobs/:id/characters/:charId/images/:file` | Karakter görselini siler |
| POST | `/library/characters/:name/images` | Kütüphaneye karakter görseli ekler |
| GET | `/library/characters` | Kütüphane karakterlerini listeler |
| GET | `/usage` | Sağlayıcı bazında aylık kullanım/limit/kalan |
| GET | `/settings` | `defaultAgent`, `defaultModel`, `scenarioPrompt`, `ttsChain`, `defaultVoice`, `googleTtsEnabled`, `googleMonthlyCap` |
| PUT | `/settings` | Ayarları günceller |

Örnek:

```bash
curl -s http://127.0.0.1:3000/health

curl -s -X POST http://127.0.0.1:3000/jobs \
  -H "Authorization: Bearer $APP_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"İlk video","userNote":"Kısa ve sakin olsun"}'
```

Başarısız giriş denemeleri IP başına artan beklemeyle sınırlandırılır; limit
aşılırsa `429` ve `Retry-After` döner.

## Gemini ile senaryo

`scenario` aşaması kullanıcının fikrini ya da senaryosunu Gemini ile işleyip
`plan.json` üretir. Gereksinimler:

1. `GEMINI_API_KEY` değerini `.env` içine ekleyin.
2. Kullanılabilir modelleri listeleyin ve birini seçin:

   ```bash
   npm run cli -- gemini-models
   ```

3. Seçtiğiniz model adını `.env` içindeki `GEMINI_MODEL` değerine yazın. Model
   adı uydurmayın; liste doğrudan API'den gelir.
4. Gerçek anahtarla küçük bir deneme yapın:

   ```bash
   npm run smoke:gemini
   ```

   Betik `data/smoke/plan.json` üretir, kullanılan token sayısını yazar ve
   anahtarı hiçbir zaman göstermez.

Anahtar yoksa sunucu çalışmaya devam eder; senaryo aşaması anlaşılır bir hata
verip job'ı `failed` yapar, diğer uçlar kullanılabilir.

Prompt şablonları `prompts/` altındadır. Kendi şablonunuzu `prompts/user/`
içine koyabilir ya da `PUT /settings` ile `scenarioPrompt` seçebilirsiniz.
Ayrıntı: [prompts/README.md](prompts/README.md).

Gemini kotası dolarsa (HTTP 429) job `paused_quota` olur; ajan/model değiştirip
`POST /jobs/:id/resume` ile devam ettirebilirsiniz. İstemci geçici 5xx ve ağ
hatalarında artan beklemeyle yeniden dener, isteklerde zaman aşımı uygular ve
token kullanımını olaylara yazar.

## Ses (audio aşaması)

Ses aşaması her sahnenin sesini hazırlar. İki kaynak karışabilir:

- `audio.source = "user"`: yüklenen ses kullanılır. Yükleme akışla diske yazılır,
  sunucu dosya adını üretir, boyut sınırı uygulanır ve içerik `ffprobe` ile
  doğrulanır (uzantıya güvenilmez).
- `audio.source = "auto"`: TTS zinciriyle seslendirilir.

Gereksinimler:

1. `ffmpeg` ve `ffprobe` PATH'te olmalı. Değilse anlaşılır hata ve kurulum notu
   verilir (Arch: `sudo pacman -S ffmpeg`, Debian/Ubuntu: `sudo apt install ffmpeg`).
2. edge-tts (varsayılan sağlayıcı). Resmî olmayan bir yoldur:

   ```bash
   python3 -m pip install --user edge-tts   # ya da: pipx install edge-tts
   # ya da izole venv:
   python3 -m venv ~/.venvs/edge-tts
   ~/.venvs/edge-tts/bin/pip install edge-tts
   # .env: EDGE_TTS_PYTHON=~/.venvs/edge-tts/bin/python3
   ```

   Sesleri canlı listelemek için `npm run cli -- tts-voices --provider edge --lang tr`.
   Varsayılan Türkçe sesler `tr-TR-EmelNeural` ve `tr-TR-AhmetNeural`'dir; adlar
   sabit varsayılmaz, listeden doğrulanır. Kelime/cümle zamanları
   `assets/audio/scene-N.timings.json` olarak saklanır.

3. Google Cloud TTS (Chirp 3 HD) **varsayılan kapalıdır**. Yalnızca
   `GOOGLE_TTS_API_KEY` ve `GOOGLE_TTS_ENABLED=true` (ya da ayarlarda
   `googleTtsEnabled`) ise denenir. Aylık karakter sayacı veritabanında tutulur,
   `GOOGLE_TTS_MONTHLY_CAP` (varsayılan 800.000) sınırına gelince atlanır; %90'da
   olay yazılır.

4. Piper (yerel) yalnızca `PIPER_BIN` ve `PIPER_MODEL` tanımlıysa devreye girer.
   Türkçe modeli elle indirin (ör. Piper releases'teki `tr_TR-*` ses), sonra:

   ```bash
   PIPER_BIN=/usr/local/bin/piper
   PIPER_MODEL=/path/to/tr_TR-model.onnx
   ```

Zincir sırası `settings.ttsChain` ile değişir (varsayılan
`["edge","piper","google"]`); yalnızca kullanılabilir sağlayıcılar denenir, biri
hata verirse sıradakine geçilir ve hangisinin kullanıldığı olaylara yazılır.

Ses aşaması bitince `plan.json` güncellenir: her sahnede `audio.{source, file,
duration_sec, provider, timings_file}`, `meta.totalDurationSeconds`. `short`
videoda toplam 60 sn'yi aşarsa olaya uyarı yazılır (engellenmez).

## Görseller (visuals aşaması)

Görsel aşaması her sahnenin görselini hazırlar; görsel **üretmez**. `sharp`
kullanılır (native bağımlılık olarak `npm install` ile gelir; sistemde ek araç
gerekmez).

Kaynaklar:

- `image.source = "user"`: kullanıcının yüklediği görsel doğrulanır ve hazır
  işaretlenir.
- `image.source = "auto"` ya da `"animation_2_5d"`: dosya aranmaz; sahne 2.5D
  animasyona bırakılır (`pending_animation = true`).

Yükleme ve gizlilik:

- İçerik uzantıya göre değil, gerçek biçimine göre doğrulanır (jpeg/png/webp/
  heic-heif/avif; SVG reddedilir).
- EXIF yönü uygulanır; **tüm metaveri (GPS dahil) silinir**. Saklanan üç sürüm de
  sanitize edilmiştir.
- Piksel sınırı varsayılan 100 MP, dosya boyutu 50 MB'dir
  (`MAX_IMAGE_MEGAPIXELS`, `MAX_IMAGE_UPLOAD_MB`).
- Her görsel için `original/` (tam çözünürlük), `normalized/` (en uzun kenar
  2560 px) ve `thumb/` (400 px) üretilir. Alfa korunur (PNG), yoksa yüksek
  kaliteli WebP kullanılır.

Klasörler:

```
jobs/<id>/assets/images/{original,normalized,thumb}/ + index.json
jobs/<id>/assets/characters/<charId>/...
jobs/<id>/assets/visuals.manifest.json
library/characters/<ad>/...
library/backgrounds/
```

Karma kullanım desteklenir: bir sahnede yüklenmiş görsel, diğerlerinde 2.5D.
Kaynak `user` olup dosyası eksik sahneler onaya sunulur; onaylanırsa o sahneler
`animation_2_5d` olur. Manifest sahne no, kaynak, dosya, ölçü ve durum
(`ready` / `pending_animation`) taşır.

## Telefondan güvenli bağlantı (Tailscale)

Sunucu varsayılan olarak **yalnızca `127.0.0.1`** adresini dinler ve internete
açılmaz. Telefon erişimi, aynı Tailscale ağındaki cihazlar için HTTPS sağlayan
`tailscale serve` ile yapılır. Funnel (herkese açık internet) **kullanılmaz**.

### Linux'ta kurulum

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```

`tailscale up` çıktısındaki bağlantıyla hesabınıza giriş yapın. Telefonunuza da
Tailscale kurup aynı hesapla oturum açın. MagicDNS ve HTTPS özelliklerinin tailnet
ayarlarında açık olması gerekir (`tailscale serve` otomatik sertifika için bunlara
ihtiyaç duyar).

### Sunucuyu yayınlama

Sunucuyu başlatın ve ayrı bir terminalde:

```bash
npm run dev
tailscale serve --bg localhost:3000
tailscale serve status
```

`tailscale serve` varsayılan olarak HTTPS (443) sunar; telefonunuzdan
`https://<makine-adı>.<tailnet>.ts.net` adresini açın. `--bg` bayrağı serve
yapılandırmasını arka planda kalıcı tutar.

Yayını kaldırmak için:

```bash
tailscale serve reset
```

Komut sözdizimi Tailscale'in resmi `tailscale serve` belgelerine göredir
(`tailscale serve [flags] <target>`, hedef `localhost:3000` gibi bir yerel port
olabilir). Sürümünüze göre ayrıntı için `tailscale serve --help` çalıştırın.

### Neden Funnel değil?

`tailscale funnel` servisi **herkese açık internete** yayınlar. Bu projede
kimlik doğrulama tek bir şifreye dayanır ve sunucu, video/pipeline dosyalarına
erişim gibi hassas yetkiler taşır. Herkese açık bir uç, şifre denemelerine ve
bilinmeyen tarayıcılara maruz kalır. Bu yüzden yalnızca tailnet içinde kalan
`serve` kullanılır.

## Job klasörü

Her job oluşturulunca şu yapı otomatik açılır:

```
jobs/<id>/
  brief.md
  plan.json
  decision_log.md
  assets/
    audio/
    images/
      original/   normalized/   thumb/
      index.json
    characters/<charId>/
    visuals.manifest.json
  output/
  versions/
library/
  characters/<ad>/
  backgrounds/
```

`plan.json` şeması `schemas/plan.schema.json` dosyasındadır. Aşama sırası:
`scenario → audio → visuals → matching → animation → editing → render → publish`.

`scenario` aşaması gerçektir: Gemini'den hikâye, bölüm, karakter ve sahne planı
ister, şemaya göre doğrular (en fazla 2 onarım denemesi) ve `plan.json` yazar.
Ardından job **onay bekler**. Planı `GET/PUT /jobs/:id/plan` ile inceleyip
düzenleyebilir, `POST /jobs/:id/approve` ile sonraki aşamaya geçebilirsiniz.

Ses (`audio`) ve görsel (`visuals`) aşamaları da gerçektir (yukarıdaki bölümler).
Diğer aşamalar (eşleştirme, animasyon, kurgu, render, yayın) hâlâ
sahtedir: `output/stage-<ad>.md` dosyasına "Bu aşama henüz uygulanmadı." yazar ve
başarılı döner. `render` aşaması ayrıca kullanıcı onayı ister.

## Güvenlik notları

- `HOST` varsayılan `127.0.0.1`'dir. Varsayılan token/şifre ile dış adrese bağlanma
  reddedilir.
- Şifre karşılaştırması zamanlama saldırısına dayanıklıdır; token ve şifre
  loglanmaz.
- Güvenlik başlıkları (CSP, `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy`) her yanıta eklenir.

## Dokümanlar

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [prompts/README.md](prompts/README.md) — Gemini prompt şablonları
- [docs/DECISIONS.md](docs/DECISIONS.md)
- [AGENTS.md](AGENTS.md)
