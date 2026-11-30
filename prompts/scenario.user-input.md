<!-- version: 1 -->
# Kullanıcı senaryosunu plana dönüştürme (hikâyeleştirme yok)

Kullanıcı kendi senaryosunu verdi. Hikâyeyi yeniden yazma; metni olduğu gibi
koruyarak bölümlere ve sahnelere ayır.

Adımlar:
(a) Kullanıcının senaryosunu olduğu gibi temel al; yeni olay ekleme.
(b) Metni mantıklı bölümlere (chapters) ayır.
(c) Önce karakterleri çıkar: her karakter için kimlik (id), ad, betimleme ve
    tutarlı bir görsel tasarım promptu üret.
(d) Sahne sayısını belirle. Video türü "short" ise kısa ve hızlı, "long" ise
    daha ayrıntılı olsun. Her bölümde makul sayıda sahne olsun.
(e) Her sahne için: anlatım metni (narration), görsel betimleme
    (visualDescription) ve görsel üretim promptu (imagePrompt) yaz.

Kurallar:
- Dil: {{language}}. Tüm metinler bu dilde olsun.
- Video türü: {{videoType}}. Hedef süre: yaklaşık {{targetDurationSeconds}} saniye.
- Platformlar: {{platforms}}.
- Kullanıcının senaryo metnine sadık kal; yalnızca sahnelere ayır ve gerekli
  görsel alanları ekle.
- Karakter kimlikleri kısa ve tutarlı olsun. Sahnelerde karakterIds alanı bu
  kimliklere referans versin.
- Her sahnenin chapterId alanı, bölümlerden birinin id'siyle eşleşsin.
- Sahne numaraları 1'den başlayıp artan olsun.

Başlık: {{title}}
Kullanıcı senaryosu:
{{userNote}}

Yalnızca istenen JSON şemasına uygun JSON döndür; açıklama, markdown veya kod
bloğu ekleme.
