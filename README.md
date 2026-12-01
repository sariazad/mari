# «مرئي» Mar'i

**منصة الوسائط والأرشيف المرئي لجامعة الملك سعود**
**King Saud University's media & archive platform**

بوابة فيديو + نظام أرشفة احترافي + طبقة ذكاء اصطناعي (في المراحل القادمة) تجعل كل كلمة منطوقة قابلة للبحث.
A video portal, a professional film archive and (in later phases) an AI layer that makes every spoken word searchable.

> **الحالة / Status:** المرحلة الأولى (Phase 1): الرفع → المعالجة → التحزيم CMAF → التشغيل في بوابة عربية RTL، مع لوحة إدارة Filament وسياسات الوصول.

---

## المحتويات / Contents

1. [تشغيل سريع / Quick start](#quick-start)
2. [المعمارية / Architecture](#architecture)
3. [هيكل المجلدات / Folder tree](#folder-tree)
4. [مخطط البيانات / ERD](#erd)
5. [الطوابير والمهام / Queue & job map](#queues)
6. [آلة حالات الملف / Asset state machine](#state-machine)
7. [القرارات الافتراضية (بانتظار التأكيد) / Defaults pending confirmation](#decisions)
8. [دليل التشغيل / Runbook](#runbook)
9. [ما بعد المرحلة الأولى / Beyond phase 1](#roadmap)

---

<a id="quick-start"></a>
## 1. تشغيل سريع / Quick start

المتطلبات: Docker 24+ مع Compose v2، و`make` و`openssl`.
Requirements: Docker 24+ with Compose v2, `make`, `openssl`.

```bash
make setup     # .env + أسرار عشوائية، بناء، تشغيل، ترحيل، بيانات أولية + حساب مدير
make demo      # يولّد فيديو تجريبيًا ويمرره في كامل مسار المعالجة
```

| | |
|---|---|
| البوابة / Portal | `http://localhost:8080` |
| لوحة الإدارة / Admin | `http://localhost:8080/admin` (بيانات الدخول تُطبع في نهاية `make setup`) |
| Horizon | `http://localhost:8080/horizon` (من لوحة الإدارة) |

```bash
make test      # اختبارات الوحدة والتكامل + اختبار شامل حقيقي بـ ffmpeg/Shaka
make logs      # متابعة السجلات
```

النشر على Windows Server دون إنترنت: انظر [`deploy/windows/README-windows.md`](deploy/windows/README-windows.md).
Offline Windows Server deployment: see [`deploy/windows/README-windows.md`](deploy/windows/README-windows.md).

---

<a id="architecture"></a>
## 2. المعمارية / Architecture

```mermaid
flowchart LR
    subgraph Client["المتصفح / Browser"]
        Portal["Portal (Livewire + Video.js, RTL)"]
        Admin["Filament admin + Uppy"]
    end

    subgraph Edge["nginx"]
        NX["/ → PHP-FPM<br/>/files/ → tusd<br/>/media/{token}/… → secure_link + cache → S3"]
        NXI[":8081 internal only<br/>/internal/tus-hooks"]
    end

    subgraph App["Laravel 12"]
        FPM["app (PHP-FPM)"]
        HZ["horizon<br/>ingest · ai · default"]
        TC["transcoder ×N<br/>transcode"]
        SCH["scheduler"]
    end

    TUS["tusd"]
    S3[("SeaweedFS (S3)<br/>uploads · originals · renditions")]
    PG[("PostgreSQL 16 + pgvector")]
    RD[("Redis")]
    MS[("Meilisearch")]

    Portal --> NX
    Admin --> NX
    NX --> FPM
    NX --> TUS
    NX -- "GET segments" --> S3
    TUS -- "multipart upload" --> S3
    TUS -- "pre-create / post-finish hooks" --> NXI --> FPM
    FPM --> PG & RD & MS
    HZ & TC --> RD
    HZ & TC -- "pull → scratch → push" --> S3
    HZ & TC --> PG
    SCH --> RD
```

**مبادئ أساسية / Key principles**

- **لا وسائط على قرص خادم الويب.** كل الملفات في تخزين كائنات S3 (SeaweedFS افتراضيًا؛ MinIO/Ceph بتغيير المتغيرات فقط).
  *No media on the web server's disk.* Everything lives in S3-compatible storage.
- **نسخة واحدة من المقاطع.** Shaka Packager يُنتج مجموعة CMAF واحدة (fMP4) يشير إليها HLS وDASH معًا. ملفات MP4 الوسيطة تُحذف بعد التحزيم.
  *One set of segments* serves both HLS and DASH; intermediate MP4s are deleted.
- **العمّال قابلون للتوسع أفقيًا.** كل عامل يسحب من التخزين إلى قرص مؤقت ويدفع النتيجة؛ إضافة خادم تحويل = تشغيل حاوية `transcoder` أخرى بنفس الإعدادات.
  *Workers scale horizontally* with zero config changes.
- **روابط موقّعة قصيرة العمر.** Laravel يتحقق من الصلاحية (ItemPolicy) ثم يصدر رابطًا `/media/{token}/{expires}/{asset}/…`؛ Nginx يتحقق بـ `secure_link` ويخدم المقاطع من الكاش. التوكن يغطي مسار الملف كاملًا فتعمل الروابط النسبية داخل المانيفست.
  *Short-lived signed URLs* validated by Nginx `secure_link`; one token per asset prefix keeps relative manifest URIs working and segments cacheable.
- **مفاتيح التخزين من ULID فقط**، ولا تُشتق أبدًا من أسماء الملفات أو مدخلات المستخدم (`App\Media\StorageKeys`).
  *Storage keys are ULID-based only.*

| المسار / Path | المحتوى / Contents |
|---|---|
| `originals/{ulid}/source.{ext}` | الأصل كما رُفع (للأرشفة؛ يمكن تفعيل Object Lock) |
| `uploads/tus/{ulid}` | رفع tus مؤقت |
| `uploads/work/{ulid}/{h}.mp4` | جودات وسيطة مؤقتة |
| `renditions/{ulid}/cmaf/…` | `master.m3u8`, `manifest.mpd`, `v{h}/…`, `audio/…` |
| `renditions/{ulid}/thumbs/…` | صور الغلاف، `sprite.jpg` + `sprite.vtt` |

---

<a id="folder-tree"></a>
## 3. هيكل المجلدات / Folder tree

```text
app/
├── Access/ShareGrants.php            روابط المشاركة في الجلسة
├── Actions/Uploads/                  تذاكر الرفع، خطافات tusd، الإدخال من ملف محلي
├── Console/Commands/                 mari:storage:init, mari:ingest, mari:demo-video, …
├── Domain/Assets/AssetStateMachine   الكاتب الوحيد لحالة الملف
├── Enums/                            AssetState, AccessLevel, WorkflowState, …
├── Events/ · Listeners/              AssetStateChanged → تحديث فهرس البحث
├── Filament/                         Collections (منشئ الحقول), Items, Assets (حالة حية), Users
├── Http/                             TusHookController, ShareLink, Locale, InternalOnly
├── Jobs/                             ProbeAsset, TranscodeRendition, PackageCmaf, EnrichAsset
├── Livewire/Portal/                  Home, CollectionPage, ItemPage, SearchPage, Login
├── Media/                            S3ObjectStore, FfmpegTranscoder, CmafPackager, MediaUrlSigner, …
├── Models/                           Collection, Item, Asset, Rendition, Thumbnail, Sprite, …
├── Pipeline/PipelineDispatcher.php   بناء سلسلة المعالجة
├── Policies/                         ItemPolicy (الوصول), AssetPolicy, …
└── Support/                          ArabicNormalizer, CustomFieldSchema, DualDate
config/mari.php                       كل إعدادات المنصة
database/migrations/                  المخطط الكامل
deploy/offline · deploy/windows       الحزمة غير المتصلة + Hyper-V
docker/                               nginx, php, postgres, seaweedfs
lang/ar · lang/en                     كل نصوص الواجهة
resources/js/                         app.js (المشغل), admin.js (Uppy), player/thumbnails.js
resources/views/                      layouts, item-card, livewire/portal/*, filament/uploader
tests/Unit · tests/Feature            الوحدة، السياسات، آلة الحالات، الخطافات، المسار الشامل
```

---

<a id="erd"></a>
## 4. مخطط البيانات / ERD

```mermaid
erDiagram
    collections ||--o{ items : contains
    items ||--o{ assets : "has files"
    items ||--o{ share_links : "shared via"
    items }o--o{ users : "item_user (people access)"
    users ||--o{ course_memberships : enrolled
    assets ||--o{ renditions : produces
    assets ||--o{ thumbnails : has
    assets ||--o| sprites : has
    assets ||--o{ asset_state_transitions : history
    items ||--o{ upload_tickets : "upload permission"

    collections {
        bigint id PK
        string slug UK
        string name_ar
        string name_en
        jsonb field_schema "custom-field definitions"
        string default_access_level
        bool is_listed
    }
    items {
        ulid id PK
        bigint collection_id FK
        string catalog_number "unique per collection"
        string title_ar
        string title_en
        jsonb custom_fields "GIN indexed"
        string rights_status
        string access_level "public|members|course|people|link"
        string course_code
        string workflow_state "draft|in_review|approved|published"
        timestamp published_at
        timestamp expires_at
    }
    assets {
        ulid id PK
        ulid item_id FK
        string label "Tape A / Tape B"
        string state "uploaded→…→ready|failed"
        text failure_reason
        string source_key
        char sha256
        jsonb probe
        decimal duration_seconds
        int width
        int height
        bool is_interlaced
        string hls_manifest
        string dash_manifest
        string poster_path
        timestamp playable_at
        timestamp ready_at
    }
    renditions {
        bigint id PK
        ulid asset_id FK
        smallint height
        smallint width
        int video_kbps
        string encoder "h264_nvenc|libx264"
        string state
        tinyint progress
    }
    asset_state_transitions {
        bigint id PK
        ulid asset_id FK
        string from_state
        string to_state
        text reason
    }
    share_links {
        bigint id PK
        ulid item_id FK
        string token_hash UK
        timestamp expires_at
        timestamp revoked_at
    }
    upload_tickets {
        bigint id PK
        string token_hash UK
        ulid asset_id "pre-allocated"
        ulid item_id FK
        timestamp expires_at
        timestamp consumed_at
    }
```

جداول المراحل القادمة: `transcripts`, `transcript_segments` (pgvector), `chapters`, `subtitles`, `tags`, `playlists`, `view_sessions` (مقسّمة شهريًا).

---

<a id="queues"></a>
## 5. الطوابير والمهام / Queue & job map

```mermaid
flowchart TD
    U["tusd post-finish<br/>or mari:ingest"] --> P["ProbeAsset<br/><i>ingest</i>"]
    P -->|"ffprobe + sha256 + ladder"| B1["batch: 240p, 360p<br/><i>transcode</i>"]
    B1 --> PP["PackageCmaf(preview)<br/><i>transcode</i><br/>▶ playable"]
    PP --> B2["batch: 480p, 720p, 1080p<br/><i>transcode</i>"]
    B2 --> PF["PackageCmaf(final)<br/><i>transcode</i>"]
    PF --> E["EnrichAsset<br/><i>ai</i><br/>poster + sprite"]
    E --> R(("ready"))
    P & B1 & PP & B2 & PF & E -. "failure after retries" .-> F(("failed + reason<br/>retry action"))
```

| الطابور / Queue | الاتصال / Connection | العامل / Worker | المهام / Jobs | المهلة / Timeout |
|---|---|---|---|---|
| `ingest` | `redis-long` | horizon | ProbeAsset | 2h |
| `transcode` | `redis-long` | transcoder ×N | TranscodeRendition, PackageCmaf | ~6h |
| `ai` | `redis-long` | horizon | EnrichAsset (+ تفريغ صوتي في المرحلة 3) | 2h |
| `default` | `redis` | horizon | Scout indexing, webhooks | 5m |

`redis-long.retry_after` (22000s) أطول من أطول مهمة، فلا تُسلَّم مهمة تحويل قيد التشغيل مرتين.
Every job has `tries`, `backoff`, `timeout`, `failOnTimeout`, and a `failed()` hook that records the reason on the asset.

---

<a id="state-machine"></a>
## 6. آلة حالات الملف / Asset state machine

```mermaid
stateDiagram-v2
    [*] --> uploaded
    uploaded --> probing
    probing --> transcoding
    transcoding --> packaging
    packaging --> enriching
    enriching --> ready
    uploaded --> failed
    probing --> failed
    transcoding --> failed
    packaging --> failed
    enriching --> failed
    failed --> uploaded : retry
    ready --> [*]
```

- الكاتب الوحيد هو `AssetStateMachine` (لا منطق مخفي في `save()`؛ `state` غير قابل للتعبئة الجماعية).
- كل انتقال يُسجَّل في `asset_state_transitions` ويطلق الحدث `AssetStateChanged` بعد الالتزام (after commit).
- الحالة حية في Filament (تحديث كل 5 ثوانٍ) مع زر «إعادة المحاولة».

---

<a id="decisions"></a>
## 7. القرارات الافتراضية (بانتظار التأكيد) / Defaults pending confirmation

هذه قرارات يصعب التراجع عنها؛ اختيرت قيم افتراضية معقولة ليعمل النظام، ويجب تأكيدها قبل الإنتاج:

| القرار / Decision | الافتراضي / Default | ملاحظات / Notes |
|---|---|---|
| تخزين الحقول المخصصة | `items.custom_fields` JSONB + GIN، والتعريفات في `collections.field_schema` | تحقق خادمي في كل حفظ (`CustomFieldSchema`). يمكن لاحقًا رفع حقول التصفية الكثيرة إلى أعمدة مولّدة. |
| الهوية / Auth | حسابات محلية | `users.external_id` جاهز لـ SAML/OIDC في المرحلة 4. ما هو مزوّد الهوية في الجامعة؟ |
| تخزين الكائنات | SeaweedFS | MinIO أوقف نشر الصور الجاهزة لنسخته المجانية (أكتوبر 2025). البديل بتغيير `MARI_S3_*` فقط. |
| Object Lock للأصول | معطّل | `MARI_ORIGINALS_OBJECT_LOCK`، والوضع (GOVERNANCE/COMPLIANCE) والمدة قرار حوكمة؛ يُفعَّل عند إنشاء الـ bucket فقط. |
| الترميز | `auto`: NVENC إن وُجدت GPU وإلا libx264 | `docker-compose.gpu.yml` لتمرير الـ GPU. |
| المشغّل | Video.js 8 | Vidstack أُعلن إيقاف تطويره (إصلاحات أمنية فقط)، والمواصفة تسمح بـ Video.js 8. |
| التشفير AES-128 | غير مفعّل | لا يمنع التحميل دون DRM، ولا يعمل لـ HLS وDASH معًا من نفس الملفات؛ الحماية من التوكن والسياسات. |
| الهوية البصرية | `#0b4a7d` / `#1f8a70` | قيم مؤقتة؛ تُضبط من `MARI_BRAND_*` وفق دليل الهوية الرسمي. |
| حقول المكتبة الفلمية | قالب أولي (التصنيف، نوع الشريط، سنة الإنتاج، …) | عدّلها من لوحة الإدارة لتطابق الفهرس الفعلي قبل الاستيراد (المرحلة 2). |

---

<a id="runbook"></a>
## 8. دليل التشغيل / Runbook

**ملف عالق أو فاشل / Stuck or failed asset**
- لوحة الإدارة ← الملفات ← تبويب «فشل»: السبب ظاهر، وزر «إعادة المحاولة» يعيد المعالجة من البداية.
- Horizon (`/horizon`) يعرض المهام الفاشلة وتفاصيل الاستثناء.

**إضافة خوادم تحويل / Add transcode capacity**
```bash
docker compose up -d --scale transcoder=3                 # same host
# another host: same image + .env, run only:
docker compose run -d --name mari-transcoder-2 transcoder # pointing at the same Redis/DB/S3
```

**GPU**
```bash
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d
docker compose logs transcoder | grep NVENC
```

**إدخال ملفات من خادم / Server-side ingest (e.g. HARMAN exports)**
```bash
docker compose exec app php artisan mari:ingest /path/in/container/file.mp4 --item=<ULID> --label="Tape A"
```

**إعادة بناء فهرس البحث / Rebuild the search index**
```bash
docker compose exec app php artisan scout:sync-index-settings
docker compose exec app php artisan scout:import "App\Models\Item"
```

**النسخ الاحتياطي / Backups**
- PostgreSQL: `docker compose exec postgres pg_dump -U mari -Fc mari > mari-$(date +%F).dump`
- تخزين الكائنات: نسخ الـ bucket `originals` أولًا (لا يمكن إعادة توليده)؛ `renditions` يمكن إعادة توليدها من الأصول.
- `.env`: يحوي مفاتيح التوقيع والتشفير — احفظه في مكان آمن.

**تدوير الأسرار / Rotating secrets**
- `MARI_MEDIA_SECRET`: يبطل كل روابط الوسائط الحالية فورًا (يعيد المستخدمون تحميل الصفحة).
- `MARI_INTERNAL_TOKEN`: أعد تشغيل `nginx` و`app` معًا.

**التخزين على NFS / NFS storage**
- `MARI_STORAGE_PATH` يحدد مكان الأرشيف (مثل مجلد NFS على خادم التخزين). التفاصيل في [`docs/storage.md`](docs/storage.md).

**الصحة / Health**
- `GET /up` (Laravel)، `make ps`، `make horizon-status`.

---

<a id="roadmap"></a>
## 9. ما بعد المرحلة الأولى / Beyond phase 1

| المرحلة / Phase | المحتوى / Scope |
|---|---|
| 2 | استيراد Excel بواجهة ربط الأعمدة (3,195 سجلًا)، لوحة تقدم الرقمنة حسب التصنيف/نوع الشريط، تصدير Dublin Core وPBCore، فحص السلامة الدوري (fixity) |
| 3 | تفريغ عربي بـ faster-whisper (large-v3/turbo) كعامل مستقل، لوحة نص متزامنة مع التحرير، بحث داخل الكلام يقفز للثانية، بحث دلالي (pgvector)، ملخصات واقتراحات فصول ووسوم بانتظار اعتماد المحرر |
| 4 | SAML/OIDC، LTI 1.3 لـ Blackboard (Deep Linking + AGS)، Zoom `recording.completed`، محوّل HARMAN، تحليلات المشاهدة (منحنى الانسحاب)، webhooks صادرة، REST API، oEmbed، وضع الشاشات (Kiosk) |

---

<details>
<summary><b>English summary</b></summary>

Mar'i is a Laravel 12 / Filament 4 / Livewire 3 platform that separates the
**archival record** (`items`, with per-collection custom fields in JSONB) from
the **files** (`assets`). Uploads go browser → tusd → S3 (resumable, ticketed,
ULID keys). An explicit, event-driven state machine moves each asset through
probe → transcode (H.264 ladder, never upscaled, low renditions first so it is
playable within minutes) → CMAF packaging (one set of fMP4 segments for both
HLS and DASH) → enrichment (poster + seek sprite) → ready. Workers pull from
object storage to local scratch and push back, so transcode capacity scales by
adding containers. Media is delivered through Nginx `secure_link` tokens issued
only after `ItemPolicy` allows access (public / members / course / people /
share link; drafts, scheduled and expired items hidden). The public portal is
natively RTL with Arabic-normalized search (Meilisearch) and Hijri + Gregorian
dates. Everything runs with `make setup`; an offline bundle targets Windows
Server via a Hyper-V Ubuntu VM.

</details>
