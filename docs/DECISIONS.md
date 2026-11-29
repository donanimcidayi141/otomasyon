# Kararlar

Bu dosya, iskelet kurulurken belirsiz kalan yerlerde seçilen en basit seçenekleri ve
gerekçelerini kaydeder.

## D1 — SQLite sürücüsü: `node:sqlite`

Proje Node.js 22.5+ gerektirir ve yerleşik `node:sqlite` (`DatabaseSync`) kullanır.
`better-sqlite3` yerine bunun seçilmesinin nedeni: native derleme gerektirmemesi,
Windows/macOS/Linux'ta kurulumun sorunsuz olması ve ekstra bağımlılık eklememesi.
Geliştirme Node 26 / Linux üzerinde yapıldı.

## D2 — Çalışma zamanı: `tsx`, tip kontrolü: `tsc --noEmit`

Sunucu ve araçlar doğrudan TypeScript ile `tsx` üzerinden çalışır. Ayrı bir derleme
adımı ve `dist/` yoktur; `npm run build` sadece tip kontrolü yapar. Amaç bu yerel
araçta kurulumu ve geliştirmeyi basit tutmaktır. İleride paketleme gerekirse
`tsc` ile derleme eklenebilir.

## D3 — Varsayılan `APP_TOKEN`

`APP_TOKEN` boşsa sunucu `dev-token-change-me` değerini kullanır ve konsola uyarı
basar. Böylece `npm run dev` ek ayar yapmadan çalışır. Gerçek kullanımda `.env`
içinde uzun rastgele bir token ayarlanmalıdır. Token hiçbir yerde loglanmaz;
Fastify'ın istek loglarında `authorization` başlığı redakte edilir.

## D4 — Varsayılan ajan/model: `dummy` / `none`

`settings` tablosuna başlangıçta `defaultAgent=dummy`, `defaultModel=none` yazılır.
Gerçek OpenCode adaptörü sonraki adımda ekleneceği için şimdilik yalnızca kayıtlı
adaptör olan `dummy` varsayılan yapıldı. OpenCode eklenince varsayılan bu değere
çevrilecek.

## D5 — Onayı `render` aşaması ister

Gerçek akışta kullanıcı önce önizler, sonra "Render al" der. Bu kuralı iskelette
temsil etmek için `render` aşaması `requiresApproval` olarak işaretlendi. Diğer
aşamalar otomatik ilerler.

## D6 — Onay, append-only olay olarak saklanır

Onaylar `jobs` tablosunda ayrı bir sütun yerine `job_events` tablosunda
`stage_approved` olayı olarak tutulur. Böylece onay geçmişi kaybolmaz ve sunucu
yeniden başladığında aynı aşamanın onaylı olup olmadığı okunabilir. Worker onay
kontrolünü her çalıştırmada bu olay üzerinden yapar; bu da aşamayı idempotent kılar.

## D7 — İlerleme `stage_index` ile tutulur

Job'ın sıradaki aşaması veritabanındaki `stage_index` alanında tutulur. Yeniden
başlatmada worker bu indeksten devam eder; tamamlanmış aşamalar tekrar çalışmaz.
Aşamaların kendisi de idempotent yazılmalıdır (örneğin job klasörü oluşturma var
olan dosyalara dokunmaz).

## D8 — Worker tek job'ı sırayla işler

Basitlik için worker aynı anda tek job'ı ilerletir ve varsayılan 1 saniyede bir
veritabanını yoklar. Paralellik, kota ve kaynak yönetimi ihtiyacı doğduğunda
artırılabilir.

## D9 — Olay tablosu append-only

Durum değişiklikleri ve aşama hareketleri `job_events` tablosuna yalnızca eklenir.
Güncelleme/silme yapılmaz. Bu, hata ayıklamayı ve kullanıcıya "ne oldu?" sorusunun
cevabını kolaylaştırır.

## D10 — Demo verisi ayrı klasörde

`npm run demo`, `DATA_DIR/demo` altında çalışır ve her seferinde bu klasörü
temizler. Böylece gerçek `data/` içeriğine dokunmaz ve tekrar çalıştırılabilir.

## D11 — Ayarlar anahtar/değer tablosu

`settings` tablosu ileride yeni ayarlar eklendiğinde şema değişikliği
gerektirmemesi için anahtar/değer olarak tasarlandı. `defaultAgent` ve
`defaultModel` bu tabloda tutulur.

## D12 — Plan şeması sürümlenir

`plan.json` kökünde `version` alanı bulunur. Şema dosyası
`schemas/plan.schema.json` altındadır. Görsel için `image` ya da
`autoGenerateImage` işaretinden biri kullanılır.

## D13 — Dil

Kod tanımlayıcıları İngilizce, kullanıcıya görünen metinler, dokümanlar ve commit
mesajları Türkçedir. Telefon arayüzü ileride Türkçe olacaktır.
