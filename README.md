# Video Otomasyon (İskelet)

PC'de çalışan, telefondaki bir PWA'dan kumanda edilecek video üretim otomasyonunun
ilk iskeleti. Bu adımda yalnızca yerel sunucu, veritabanı, job klasörleri, aşama
worker'ı ve sahte (henüz uygulanmamış) aşamalar vardır.

## Gereksinimler

- Node.js **22.13+** (yerleşik `node:sqlite` flagsiz kullanılabilsin diye). Geliştirme Node 26 / Linux'ta yapıldı.
- Windows, macOS ve Linux'ta çalışır. Kurulum için ekstra C++ derleyicisi gerekmez.

## Kurulum

```bash
npm install
cp .env.example .env
# .env içinde APP_TOKEN değerini uzun ve rastgele bir değerle değiştirin
```

`.env` **asla** commit edilmez. `APP_TOKEN` ayarlanmazsa sunucu, `npm run dev`
çalışsın diye varsayılan `dev-token-change-me` değerini kullanır ve uyarı basar.
Gerçek kullanımda mutlaka değiştirin.

## Komutlar

| Komut | Açıklama |
| --- | --- |
| `npm run dev` | Sunucuyu izleme modunda başlatır (varsayılan port 3000) |
| `npm start` | Sunucuyu tek seferlik başlatır |
| `npm test` | Vitest testlerini çalıştırır |
| `npm run typecheck` | TypeScript tip kontrolü |
| `npm run demo` | Sahte bir job'ı oluşturup aşamalardan geçirir, ortada "sunucuyu kapatıp açar" ve devam ettiğini gösterir |
| `npm run cli -- add "Başlık" --note "..."` | Yeni job ekler |
| `npm run cli -- list` | Job'ları listeler |
| `npm run cli -- status <jobId>` | Bir job'ın durumunu ve son olaylarını gösterir |

Demo verisi `data/demo` altında oluşur ve her çalıştırmada temizlenir.

## HTTP API

`/health` hariç tüm uçlar `Authorization: Bearer <APP_TOKEN>` ister.

| Metot | Yol | Açıklama |
| --- | --- | --- |
| GET | `/health` | Sağlık kontrolü (token istemez) |
| POST | `/jobs` | Job oluşturur (`title`, `userNote`, `agent`, `model`) |
| GET | `/jobs` | Job'ları listeler |
| GET | `/jobs/:id` | Tek job |
| GET | `/jobs/:id/events` | Job olayları |
| POST | `/jobs/:id/approve` | Onay bekleyen job'ı onaylar |
| POST | `/jobs/:id/resume` | Duraklamış job'ı devam ettirir (`agent`, `model` override) |
| POST | `/jobs/:id/cancel` | Job'ı iptal eder |
| GET | `/settings` | `defaultAgent`, `defaultModel` |
| PUT | `/settings` | Ayarları günceller |

Örnek:

```bash
curl -s http://127.0.0.1:3000/health

curl -s -X POST http://127.0.0.1:3000/jobs \
  -H "Authorization: Bearer $APP_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"İlk video","userNote":"Kısa ve sakin olsun"}'
```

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

Bu adımda tüm aşamalar sahtedir: `output/stage-<ad>.md` dosyasına
"Bu aşama henüz uygulanmadı." yazar ve başarılı döner. `render` aşaması, gerçek
akıştaki "önce önizle, sonra render al" kuralını temsil etmek için kullanıcı onayı
ister.

## Dokümanlar

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/DECISIONS.md](docs/DECISIONS.md)
- [AGENTS.md](AGENTS.md)
