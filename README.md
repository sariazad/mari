# مرئي — منصة الوسائط والأرشيف المرئي لجامعة الملك سعود

منصة واحدة تجمع ثلاثة أشياء:
- **أرشيف مفهرس.** أول مجموعاته المكتبة الفلمية (نحو 3,195 سجلاً). كل مجموعة لها حقولها الخاصة.
- **معالجة فيديو تلقائية.** الملف المرفوع يتحول إلى بث متكيّف (HLS وDASH) بجودات حتى 1080p.
- **بوابة مشاهدة.** بحث عربي يتجاهل الهمزات والتشكيل، وصلاحيات دقيقة: عام، منسوبو الجامعة، طلاب مقرر، أشخاص محددون، أو رابط مشاركة مؤقت.

البنية والتصميم وأسلوب العمل مأخوذة من «تنظيم»: عملية Node واحدة، وSQLite، وواجهة عربية/إنجليزية بلا إطار عمل، وصلاحيات بأدوار ونطاق، وتحديث لحظي، وسجل تدقيق غير قابل للتعديل.

> نسخة Laravel السابقة (المرحلة الأولى) محفوظة في الفرع `laravel-phase1`.

## الواجهات

| الواجهة | الرابط | لمن |
|---|---|---|
| البوابة | `/` · `/c/<قناة>` · `/v/<معرّف>` · `/search` | الجميع. المحتوى حسب مستوى الوصول، وكل قناة بتصميمها |
| لوحة التحكم | `/app` | الفريق: الفيديوهات، القنوات (ومصمم صفحة كل قناة)، مسار المعالجة، المستخدمون، التدقيق، الإعدادات (الهوية، المصطلحات، نصوص الواجهة، تصميم الرئيسية) |
| الدخول | `/login` | حساب محلي + تحقق ثنائي (TOTP) |
| التكاملات | `/app/integrations` | SSO، وActive Directory، والبريد، والرسائل النصية، وWebhooks، والذكاء الاصطناعي، والتقويم، ومفاتيح API |
| توثيق الـ API | `/docs` · `/api/openapi.json` | OpenAPI 3.1 |

## التشغيل محلياً

يتطلب Node 22.13+ و`ffmpeg` و[Shaka Packager](https://github.com/shaka-project/shaka-packager/releases) في `PATH`.

```sh
npm install
npm run build
SEED_DEMO=1 npm start                          # http://localhost:3000
node server/cli.js admin you@ksu.edu.sa "الاسم"   # يطبع كلمة مرور مؤقتة
node server/cli.js demo-video 20               # فيديو تجريبي يمر بكل مراحل المعالجة
```

للتطوير مع إعادة التحميل: `npm run dev` للخادم، و`npx vite` للواجهة على المنفذ 5173. Vite يحوّل طلبات `/api` و`/media` و`/ws` إلى الخادم.

## التشغيل بأمر واحد (Codespaces أو أي جهاز فيه Docker)

```sh
sh run.sh you@ksu.edu.sa
```

آمن للتكرار: يحدّث الكود، ويبني الصورة، ويعيد التشغيل. البيانات وحساب المدير وكلمة مروره تبقى كما هي. كلمة المرور المؤقتة تُطبع في أول تشغيل فقط.

## التنصيب على خادم

```sh
sh install.sh mari.ksu.edu.sa /mnt/mari-storage
```

الأمر يتولى ما يلي:
- ينشئ `.env` بسر عشوائي.
- يتحقق من مجلد NFS للوسائط.
- يفعّل NVENC إذا وُجد كرت NVIDIA.
- يشغّل `docker compose`، وفيه التطبيق وNginx ونسخ احتياطي يومي للقاعدة.
- ينشئ مدير النظام.

تفاصيل ربط التخزين في [docs/storage.md](docs/storage.md).

## الأوامر

| الأمر | الوظيفة |
|---|---|
| `node server/cli.js admin <email> [name]` | إنشاء مدير النظام إن لم يوجد فقط (آمن للتكرار، لا يغيّر كلمة مرور قائمة) |
| `node server/cli.js reset-password <email>` | كلمة مرور مؤقتة جديدة لحساب قائم (عند نسيانها) |
| `node server/cli.js ingest <file> <item id> [label]` | إدخال ملف من القرص، مثل تصديرات HARMAN Media Suite |
| `node server/cli.js process` | تشغيل المعالجة حتى يفرغ الطابور (بدون خادم) |
| `node server/cli.js backup <dir> [keep]` | نسخة متسقة من القاعدة |
| `node server/cli.js reindex` | إعادة بناء فهرس البحث |
| `node server/cli.js verify-audit` | التحقق من سلسلة التدقيق |

## الاختبارات

```sh
node tests/lint.mjs     # كل نص في الواجهة مترجم، والقاموسان متطابقان
npx vitest run          # الوحدات + الـ API + التكاملات (خوادم وهمية) + معالجة حقيقية بـ ffmpeg و Shaka
```

اختبار المعالجة الطرفي يُتخطّى تلقائياً إذا لم تتوفر `ffmpeg` و`packager`.

## الوثائق

- [docs/architecture.md](docs/architecture.md): المكوّنات، ومسار المعالجة، والتسليم الموقّع، والصلاحيات.
- [docs/workflows.md](docs/workflows.md): رقمنة شريط من المكتبة الفلمية حتى نشره، وسير العمل والأدوار.
- [docs/storage.md](docs/storage.md): الوسائط على NFS بنفس أسلوب HARMAN.
- [docs/install-offline.md](docs/install-offline.md): حزمتا التثبيت دون إنترنت — مثبّت Windows ‎(.exe)‎ وحزمة Linux ‎(.run)‎.
- [docs/customization.md](docs/customization.md): المصطلحات (قناة/فيديو أو ما يختاره المشرف)، تعديل كل نص في الواجهة، ومصمم صفحة كل قناة والصفحة الرئيسية.
- [docs/integrations.md](docs/integrations.md): التكاملات، وأحداث Webhooks، والرفع الآلي بمفتاح API، والذكاء الاصطناعي داخل الشبكة.
- [docs/decisions.md](docs/decisions.md): لماذا Node وSQLite ونظام الملفات، وما الذي تغيّر عن نسخة Laravel.

---

**Mar'i** is King Saud University's media and visual archive platform. It covers:
- cataloguing with per-collection custom fields;
- resumable uploads (tus);
- automatic transcoding with ffmpeg (NVENC or x264), packaged once as CMAF for both HLS and DASH;
- a public portal with Arabic-aware full-text search and fine-grained access (public, university members, course, specific people, expiring share links).

It is a single Node 22 process with SQLite, and media lives on an NFS mount. The Laravel phase-1 code is kept on the `laravel-phase1` branch.
