# Prompt şablonları

Senaryo aşaması ve senaryo önerisi, bu klasördeki Markdown şablonlarını kullanır.
Şablonlar `{{degisken}}` yer tutucuları içerir. Her dosyanın başında bir sürüm
numarası bulunur:

```markdown
<!-- version: 1 -->
```

Sürüm numarası olay kayıtlarında (`scenario_prompt_selected`) görünür.

## Varsayılan şablonlar

| Dosya | Ne zaman kullanılır |
| --- | --- |
| `scenario.default.md` | Kullanıcı bir **fikir** verdiyse: hikâyeleştir, böl, sahnelere ayır |
| `scenario.user-input.md` | Kullanıcı kendi **senaryosunu** verdiyse: hikâyeleştirme atlanır |
| `suggest.default.md` | `POST /scenario/suggest` fikir önerileri için |

Girdi türü job oluşturulurken belirlenir (`inputType: "idea" | "scenario"`) ve
`brief.md` içine `<!-- input-type: ... -->` olarak yazılır. Video türü de aynı
şekilde `<!-- video-type: short|long -->` olarak saklanır.

## Kendi şablonunuzu kullanma

1. `prompts/user/` klasörünü oluşturun.
2. Varsayılan şablonu kopyalayıp düzenleyin, örneğin:
   `prompts/user/scenario.default.md` veya `prompts/user/scenario.user-input.md`.
3. `prompts/user/` içindeki dosya varsa, sistem otomatik olarak varsayılanın
   yerine onu kullanır.

Belirli bir dosyayı seçmek için ayarlardan `scenarioPrompt` değerini verin:

```bash
curl -X PUT http://127.0.0.1:3000/settings \
  -H "Authorization: Bearer $APP_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"scenarioPrompt":"benim-sablonum.md"}'
```

Değer `prompts/user/` veya `prompts/` altındaki bir dosya adı olabilir
(`user/benim-sablonum.md` gibi). Ayar boşsa `prompts/user/<varsayılan ad>` varsa
o, yoksa `prompts/<varsayılan ad>` kullanılır. Aynı `scenarioPrompt` değeri
senaryo önerisi şablonunu da etkiler; öneri için ayrı dosya istiyorsanız
`suggest.default.md` adını kullanın.

## Değişkenler

`scenario.*` şablonları:

- `{{title}}` — job başlığı
- `{{userNote}}` — kullanıcının fikri ya da senaryosu
- `{{language}}` — dil (şimdilik `tr`)
- `{{videoType}}` — `short` veya `long`
- `{{platforms}}` — virgülle ayrılmış platform listesi
- `{{targetDurationSeconds}}` — hedef süre
- `{{inputType}}` — `idea` veya `scenario`

`suggest.default.md` şablonu:

- `{{tur}}`, `{{tema}}`, `{{adet}}`, `{{language}}`

Bilinmeyen yer tutucular boş metne dönüşür. Şablonların JSON şemasına uygun çıktı
istemesi gerekir; şema `src/ai/plan.ts` içindeki `GENERATION_SCHEMA` ile
tanımlıdır.

## Model seçimi

Geçerli Gemini modellerini listelemek için:

```bash
npm run cli -- gemini-models
```

Seçtiğiniz modelin adını `.env` içindeki `GEMINI_MODEL` değerine yazın. Model
adı uydurmayın; liste API'den gelir.
