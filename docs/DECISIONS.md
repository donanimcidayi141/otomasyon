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

## D14 — Frontend: Vite + Preact

Telefon arayüzü için Vite + Preact seçildi. Preact, React-benzeri geliştirme
deneyimini küçük paket boyutuyla sunar (derlenmiş JS ~25 kB) ve bu ekranlar için
fazlasıyla yeterlidir. Vite hızlı derleme ve hashed statik çıktı verir. Ayrı
sunucu yok: `web/dist` çıktısı Fastify tarafından aynı porttan servis edilir.
`npm run dev` web'i bir kez derleyip sunucuyu izleme modunda başlatır; arayüz
değişikliklerinde yeniden derleme gerekir.

## D15 — Oturum: veritabanında token, çerezde yalnızca token

Oturumlar `sessions` tablosunda tutulur. Çerezde rastgele 32 baytlık token taşınır;
veritabanında token'ın SHA-256 özeti saklanır. Basitlik ve iptal edilebilirlik için
imzalı/JWT çerez yerine sunucu tarafı oturum tercih edildi. Çerez `HttpOnly`,
`SameSite=Strict`, `Path=/`; HTTPS isteklerinde `Secure` olarak işaretlenir.
Süre `SESSION_TTL_DAYS` ile ayarlanır, varsayılan 30 gündür.

## D16 — Giriş hız sınırı: IP başına artan bekleme

Harici bir hız sınırı katmanı kurmak yerine süreç içi bellek tabanlı bir limiter
kullanıldı. Her başarısız denemede bekleme süresi 1 saniyeden başlayıp ikiye
katlanır (üst sınır 5 dakika); süre dolmadan gelen istekler `429` ve `Retry-After`
alır. Başarılı giriş sayacı sıfırlar. Sunucu yeniden başlarsa sayaç sıfırlanır;
bu yerel tek kullanıcılı senaryo için kabul edilebilir basitliktir.

## D17 — Varsayılan kimlik bilgileriyle dışa bağlanma reddedilir

`npm run dev` ek ayarsız çalışsın diye `APP_TOKEN` ve `APP_PASSWORD` için
varsayılan geliştirme değerleri vardır. Bu değerler yalnızca loopback için
güvenlidir. Bu yüzden `HOST` loopback dışına ayarlanmışsa ve varsayılan
token/şifreden biri hâlâ kullanılıyorsa sunucu açılmadan hata verir. Amaç, yanlışlıkla
zayıf bir kimlik bilgisiyle ağa açılmayı engellemektir.

## D18 — Varsayılan bağlanma adresi 127.0.0.1

Sunucu varsayılan olarak yalnızca bu PC'yi dinler. Telefon erişimi Tailscale Serve
ile tailnet içinde HTTPS'e çevrilir. Böylece sunucu doğrudan internete veya yerel
ağa açılmaz.

## D19 — Service worker yalnızca kabuğu önbelleğe alır

`sw.js`, `/jobs`, `/settings`, `/auth` ve `/health` yollarını açıkça ağ-only
bırakır; bu istekler için `respondWith` çağrılmaz ve hiçbir cache'e yazılmaz. Diğer
same-origin GET istekleri (HTML, JS, CSS, ikon) cache-first/network-fallback ile
önbelleğe alınır. Navigasyon isteğinde ağ başarısızsa önbellekteki `/` döner.
Böylece job verisi ve kimlik istekleri asla bayat cache'ten servis edilmez.

## D20 — İkonlar betikle üretilir

Harici bir ikon aracı veya bağımlılık eklememek için `scripts/generate-icons.mjs`
saf Node ile PNG üretir (zlib + PNG chunk'ları). Üretilen dosyalar depoda tutulur ki
build ortamında ekstra adım gerekmesin. Maskable ikon ayrı üretilir.

## D21 — Kimlik doğrulama iki yollu

PWA oturum çerezini kullanır; CLI ve otomasyon mevcut `Authorization: Bearer
APP_TOKEN` yolunu kullanmaya devam eder. Korumalı uçlarda iki yöntemden biri
geçerliyse istek kabul edilir. Böylece önceki adımın CLI davranışı bozulmaz.

## D22 — Tailscale Funnel kullanılmaz

Yayın yalnızca `tailscale serve` ile tailnet içinde yapılır. `tailscale funnel`
herkese açık internet erişimi sağladığı için, tek şifreye dayanan bu yerel sunucuda
istenmeyen bir saldırı yüzeyi oluşturur. README'de bu risk açıkça yazılmıştır.

## D23 — Gemini erişimi düz `fetch` ile

Resmî SDK yerine doğrudan Gemini REST API'si (`generateContent`) kullanıldı.
Nedenleri: ek bağımlılık yok, yanıt şeması ve hata kodları üzerinde tam kontrol
var ve testlerde `fetchImpl` enjekte etmek kolay. Anahtar `x-goog-api-key`
başlığıyla gönderilir; URL'ye veya loglara yazılmaz. Model adı
`GEMINI_MODEL` ortam değişkeninden gelir; geçerli liste
`npm run cli -- gemini-models` ile API'den alınır, ad uydurulmaz.

## D24 — 429 anında `AgentQuotaError`, 5xx'te yeniden deneme

Kota/429 hatası yeniden denenmeden `AgentQuotaError` olarak fırlatılır; worker
bunu `paused_quota` durumuna çevirir. Geçici 5xx ve ağ/zaman aşımı hatalarında
1, 2, 4, ... saniye artan beklemeyle en fazla `maxRetries` kadar yeniden denenir
(varsayılan 3). 4xx (anahtar/model hatası) yeniden denenmez.

## D25 — Plan doğrulama Ajv ile, şema dosyası tek kaynak

`schemas/plan.schema.json` draft 2020-12 Ajv ile derlenir. Gemini yanıtı önce
normalize edilir (eksik alanlar, id'ler, varsayılan kaynaklar), sonra bu şemayla
doğrulanır. Şema böylece hem API `PUT /jobs/:id/plan` hem Gemini onarım döngüsü
için tek doğruluk kaynağıdır. `scenes` ve `chapters` en az bir öğe ister; bu,
"boş plan" yanıtını onarım gerektiren geçersiz çıktı olarak yakalar.

## D26 — Girdi türü ve video türü `brief.md` içinde taşınır

Job tablosuna yeni sütun eklemek yerine girdi türü (`idea`/`scenario`) ve video
türü (`short`/`long`) `brief.md` içindeki HTML yorumlarında
(`<!-- input-type: ... -->`, `<!-- video-type: ... -->`) saklanır. Böylece mevcut
SQLite şeması değişmez, yeniden çalıştırmada aynı bilgi okunur. Varsayılan girdi
türü `idea`, varsayılan video türü `short`'tur; ikisi de API/CLI ile
değiştirilebilir.

## D27 — Senaryo aşaması çalışır, sonra onay bekler

Diğer onay bekleyen aşamalarda worker onayı aşamadan **önce** kontrol eder.
Senaryoda planın üretilmesi gerektiği için aşama önce çalışır ve
`waiting_approval` döner. `StageContext.approved` alanı, `stage_approved` olayı
varsa `true` olur; aşama bu durumda Gemini'yi çağırmadan `done` döner. Bu, onay
sonrası yeniden çalıştırmayı idempotent yapar.

## D28 — Prompt seçimi: `prompts/user/` ve `scenarioPrompt` ayarı

Varsayılan şablonlar `prompts/` altındadır. Aynı adlı dosya `prompts/user/`
altında varsa otomatik olarak o kullanılır. Belirli bir dosyayı zorlamak için
`settings.scenarioPrompt` (PUT /settings) kullanılır. Değer `prompts/user/` veya
`prompts/` içinde aranır ve dizin dışına çıkan yollar reddedilir. Şablonlar
`<!-- version: N -->` yorumuyla sürümlenir; seçilen şablon ve sürümü olaylara
yazılır.

## D29 — Boş başlangıç planı bilinçli olarak "geçersiz"

Job oluşturulunca `plan.json` boş iskeletle yazılır (`scenes: []`). Şema en az
bir sahne istediği için bu iskelet geçerli sayılmaz; senaryo aşaması da
`scenes.length === 0` görünce planı yeniden üretir. Amaç, gerçek plan
üretilmeden onaya sunulmasını engellemektir.

## D30 — Hız sınırı gerçek istemci IP'sini loopback'te XFF'ten alır

Sunucu Tailscale Serve arkasında çalışacağı için tüm bağlantılar `127.0.0.1`'den
gelebilir. `resolveClientIp`, yalnızca **gerçek bağlantı adresi loopback ise**
`X-Forwarded-For`'un ilk değerini kullanır; dışarıdan gelen isteklerde bu başlık
yok sayılır. Fastify `trustProxy` açık olsa da hız sınırı `request.ip` yerine bu
fonksiyonu kullanır; böylece sahte başlıkla limiter atlatılamaz.

## D31 — Oturum çerezi HTTPS'te `Secure`

Çerez, istek HTTPS ise ya da `X-Forwarded-Proto: https` başlığı varsa `Secure`
bayrağıyla verilir. Tailscale Serve TLS'i sonlandırdığı için bu başlık güvenilir
kaynak (yerel proxy) üzerinden gelir. `HttpOnly` ve `SameSite=Strict` her durumda
korunur.

## D32 — X-Forwarded-For'un güvenilir (son) değeri kullanılır

Tailscale Serve, Go'nun `httputil.ReverseProxy` tabanlı ters vekilidir; gelen
`X-Forwarded-For` başlığına gerçek istemci IP'sini **sona ekler**. İstemci kendi
başlığını ekleyip ilk değeri sahteleyebileceği için `resolveClientIp`, yalnızca
gerçek bağlantı loopback ise **son** değeri kullanır. Dışarıdan gelen isteklerde
başlık tamamen yok sayılır. D30'daki "ilk değer" yaklaşımı bu kararla geçersizdir.

## D33 — Gemini modeli: `gemini-4-hydrogen`

`.env`'deki anahtarla `gemini-models` listesi alındı. Ücretsiz katmanda
`gemini-4-hydrogen`, `gemini-3.5-flash`, `gemini-3.5-flash-lite`,
`gemini-flash-lite-latest` çalıştı; `gemini-3.8-flash` sık sık 503 (yüksek talep),
`gemini-3.8-flash-lite` bulunamadı, `gemini-2.5-flash` yeni kullanıcılara kapalı.
Kullanıcı tercihi doğrultusunda `GEMINI_MODEL=gemini-4-hydrogen` seçildi. Bu
model ara sıra 503 döndürür; mevcut artan beklemeli yeniden deneme bunu karşılar.
`smoke:gemini`, serbest kota tükendiğinde `429` → `AgentQuotaError` ile anlaşılır
şekilde durur.

## D34 — edge-tts: Python alt süreci + yardımcı betik

edge-tts resmî olmayan bir yoldur. Node paketi yerine Python `edge-tts` modülü
tercih edildi; ses ve **kelime/cümle zamanlarını** almak için
`scripts/edge_tts_helper.py` alt süreç olarak çağrılır. Bu, saf JS yollarına göre
daha güncel ve zaman bilgisini doğrudan verir. Python yorumlayıcısı
`EDGE_TTS_PYTHON` (varsayılan `python3`) ile seçilir; modül yoksa `EDGE_TTS_BIN`
ikilisi varsa zamanlar olmadan kullanılır. Microsoft bazı seslerde yalnızca
`SentenceBoundary` döndürdüğü için yardımcı betik hem `WordBoundary` hem
`SentenceBoundary` olaylarını zaman olarak kaydeder.

## D35 — Google TTS sayacı veritabanında, sınırda sağlayıcı atlanır

Aylık Google karakter kullanımı `provider_usage(provider, month, chars)`
tablosunda tutulur; yeniden başlatmada sıfırlanmaz. `GOOGLE_TTS_MONTHLY_CAP`
(varsayılan 800.000, ücretsiz 1M'nin altında güvenlik payı) aşıldığında
`isAvailable()` false döner ve zincirdeki sonraki sağlayıcı denenir. Kullanım
%90'a ulaşınca olay yazılır.

## D36 — Piper yalnızca açıkça yapılandırılırsa

Piper ikilisi ve modeli büyük dosyalar olduğundan otomatik indirme yapılmaz.
`PIPER_BIN` ve `PIPER_MODEL` tanımlı değilse sağlayıcı sessizce atlanır; README'de
Türkçe modelin elle nasıl indirileceği anlatılır.

## D37 — Ses normalizasyonu: 48 kHz mono WAV + loudnorm

Tüm kullanıcı sesleri ve TTS çıktıları `ffmpeg` ile 48 kHz mono PCM WAV'a
normalize edilir ve `loudnorm=I=-16:TP=-1.5:LRA=11` uygulanır. Tek biçim, sonraki
eşleştirme/kurgu aşamalarını ve birleştirmeyi basitleştirir. Sessizlik kırpma
(`TRIM_SILENCE`) isteğe bağlıdır, varsayılan kapalıdır.

## D38 — Yükleme güvenliği

Yüklemeler multipart akışla diske yazılır; dosya adını sunucu üretir
(`user-<rastgele>.wav`), orijinal ad yalnızca metadata olarak saklanır. İçerik
`ffprobe` ile doğrulanır (uzantıya güvenilmez). Boyut sınırı
(`MAX_UPLOAD_MB`, varsayılan 200) aşılırsa `413`. Dosya adı çözümlemesi
`^[A-Za-z0-9._-]+\.wav$` ile sınırlanır ve kök dizin dışına çıkan yollar
reddedilir (path traversal koruması).

## D39 — Önbellek dosya tabanlı, anahtar metin+ses+sağlayıcı

TTS önbelleği `assets/audio/cache/<sha256>.wav` olarak tutulur; anahtar
`provider|voice|lang|text` özetidir. Aynı sahne metni ve sesiyle yeniden
çalıştırma sentez yapmaz (kota ve zaman tasarrufu). Ayrıca aşama idempotenttir:
`audio.duration_sec` ve dosyası olan sahneler atlanır.

## D40 — Görsel işleme: `sharp`

Görseller için `sharp` seçildi. Nedenleri: EXIF yönünü tek çağrıyla uygular,
metaveriyi varsayılan olarak siler, jpeg/png/webp/heic-avif decode eder, alfa
tespiti ve yeniden boyutlandırma sağlar ve `limitInputPixels` ile decompression
bomb koruması sunar. ffmpeg görsel üzerinde daha sınırlı ve EXIF/metaveri
kontrolü zahmetlidir. `sharp` native bir bağımlılıktır ama `npm install` ile
platforma uygun ön derlenmiş ikili gelir.

## D41 — "Orijinal" de sanitize edilir

`assets/images/original/` tam çözünürlüğü korur ama EXIF yönü uygulanmış ve
metaveri (konum dahil) silinmiş olarak yazılır. Ham yükleme diske kalıcı olarak
bırakılmaz. Amaç: gizlilik (telefon fotoğraflarındaki GPS) ve tüm saklanan
sürümlerde tutarlılık. `normalized/` en uzun kenarı 2560 px'e indirir, `thumb/`
400 px önizleme üretir. Alfa varsa PNG, yoksa yüksek kaliteli WebP kullanılır.

## D42 — SVG içerikten tespit edilip reddedilir

SVG, içinde betik/XXE barındırabildiği için kabul edilmez. `sharp` bazı SVG'leri
güvenlik nedeniyle çözemeden hata verdiğinden, dosyanın ilk 512 baytı okunup
`<svg` ya da `<?xml ... svg` içeriyorsa doğrudan `svg` hatası döndürülür. Diğer
biçimler `sharp` metadata'sındaki gerçek `format` ile doğrulanır; uzantıya
güvenilmez.

## D43 — Piksel sınırı (decompression bomb)

`sharp`'a `limitInputPixels` olarak `MAX_IMAGE_MEGAPIXELS` (varsayılan 100 MP)
verilir; ayrıca metadata'daki `width*height` bu sınırla karşılaştırılır. Büyük
boyutlu ama küçük dosyalar (decompression bomb) decode edilmeden reddedilir.
Boyut sınırı ayrıca `MAX_IMAGE_UPLOAD_MB` (varsayılan 50) ile uygulanır.

## D44 — `fit_status` yalnızca bilgilendirir

Hedef çerçeve plan.meta.aspectRatio'dan (9:16 veya 16:9) alınır. Görselin oranı
%2 tolerans içindeyse `uyumlu`, değilse `farklı oran` yazılır. Kırpma ya da kenar
doldurma kararı bu adımda verilmez; bilgiyi kurgu aşamasındaki ajan kullanır.

## D45 — Manifest ayrı dosya, plan tek doğruluk kaynağı

Görsel durumu `assets/visuals.manifest.json` içinde özetlenir (sahne no, kaynak,
dosya, ölçü, ready/pending). Asıl kararlar `plan.json`'a da yazılır
(`image.width/height/fit_status/pending_animation`); manifest plan ile her
çalıştırmada yeniden ve tutarlı üretilen türev bir görünümdür. Aşama idempotenttir.

## D46 — İş bağımsız kütüphane

`library/characters/<ad>/` ve `library/backgrounds/` yapısı, job klasöründen
bağımsız yeniden kullanılabilir görsel kütüphanesi sağlar. Plan
`characters[].library_ref` ile kütüphaneye referans verebilir (şemaya isteğe
bağlı, geriye uyumlu). Kütüphane adları `[A-Za-z0-9._-]+` ile sınırlanır ve path
traversal reddedilir. `library/` commit edilmez (`.gitignore`).

## D47 — Yükleme boyutu rotada ayrıca uygulanır

`@fastify/multipart` global `fileSize` sınırı, ses ve görsel limitlerinin
büyüğüne ayarlanır. Her rota kendi bayt sayacıyla gerçek sınırını uygular; görsel
yükleme akış sırasında sayarak sınır aşılınca `413` döner ve temp dosyayı siler.
Böylece tek global limit iki farklı sınırı yanlışlıkla gevşetmez.

## D48 — Eksik kullanıcı görseli onayla 2.5D'ye düşer

Ses aşamasındaki desenle aynı: `image.source = "user"` olup dosyası olmayan
sahneler toplanır ve aşama onay yoksa `waiting_approval` döner (mesajda sahne
numaraları). Kullanıcı onaylarsa bu sahneler `animation_2_5d` kabul edilir ve
`pending_animation = true` yapılır; kullanıcı dosya yükleyip aşamayı yeniden
çalıştırarak vazgeçebilir. `auto` kaynağı zaten doğrudan 2.5D bekleyen sayılır.
