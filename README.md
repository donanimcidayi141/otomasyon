# Video Otomasyon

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
| GET | `/settings` | `defaultAgent`, `defaultModel`, `scenarioPrompt` |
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
  output/
  versions/
```

`plan.json` şeması `schemas/plan.schema.json` dosyasındadır. Aşama sırası:
`scenario → audio → visuals → matching → animation → editing → render → publish`.

`scenario` aşaması gerçektir: Gemini'den hikâye, bölüm, karakter ve sahne planı
ister, şemaya göre doğrular (en fazla 2 onarım denemesi) ve `plan.json` yazar.
Ardından job **onay bekler**. Planı `GET/PUT /jobs/:id/plan` ile inceleyip
düzenleyebilir, `POST /jobs/:id/approve` ile sonraki aşamaya geçebilirsiniz.

Diğer aşamalar (ses, görsel, eşleştirme, animasyon, kurgu, render, yayın) hâlâ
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
