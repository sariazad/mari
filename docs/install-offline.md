# التثبيت دون إنترنت — Windows و Linux

حزمتان كاملتان تُبنيان وتُختبران تلقائياً على GitHub Actions (`.github/workflows/release.yml`)، وكل ما يحتاجه مرئي داخلها. الخادم لا يحتاج اتصالاً بالإنترنت أثناء التثبيت ولا بعده.

| | Windows | Linux |
|---|---|---|
| الملف | `mari-<v>-windows-x64-setup.exe` | `mari-<v>-linux-x64.run` |
| الأنظمة | Windows Server 2019 / 2022 / 2025 (و Windows 10/11 للتجربة) | Ubuntu 22.04 / 24.04 (أو أي توزيعة فيها Docker مسبقاً) |
| ما بداخلها | Node.js 22، كود مرئي ومكتباته، ffmpeg/ffprobe (مع NVENC)، Shaka Packager، WinSW | صورة Docker الجاهزة (Node + ffmpeg + Packager + أدوات NFS)، وحزم Docker Engine كمستودع محلي |
| يعمل كـ | خدمة Windows باسم `mari` (تبدأ مع النظام وتعيد التشغيل عند أي توقف) | حاوية Docker باسم `mari` (`--restart unless-stopped`) |
| قاعدة البيانات | `C:\ProgramData\Mari\data\mari.sqlite` | `/var/lib/mari/data/mari.sqlite` |
| الإعدادات | `C:\ProgramData\Mari\mari.env` | `/etc/mari/mari.env` |
| النسخ الاحتياطي | مهمة مجدولة يومية 02:30 → `backups` (آخر 14) | `/etc/cron.daily/mari-backup` → `data/backups` (آخر 14) |
| HTTPS | ملف `.pfx` في معالج التثبيت | `--cert` و`--key` (PEM) |
| تخزين NFS | يفعّل المثبّت «Client for NFS»، ثم الإعدادات ← التخزين | جاهز داخل الحاوية، ثم الإعدادات ← التخزين |

## الحصول على الحزمتين
- **نسخة رسمية:** وسم `v1.0.0` على GitHub ← تُنشر الحزمتان في صفحة **Releases** مع `SHA256SUMS.txt`.
- **آخر نسخة من main:** Actions ← **release** ← Run workflow ← بعد انتهائه تُنزَّل الحزمتان من «Artifacts».

انقل الملف للخادم (USB أو مشاركة الشبكة) — لا حاجة لأي شيء آخر.

## Windows
شغّل `mari-<v>-windows-x64-setup.exe` كمدير. المعالج يسأل عن:
1. مجلد البرنامج (الافتراضي `C:\Program Files\Mari`).
2. مجلد البيانات — قرص محلي SSD (الافتراضي `C:\ProgramData\Mari`).
3. المنفذ، العنوان العام، وبريد مدير النظام.
4. شهادة HTTPS (اختياري، `.pfx` وكلمة مرورها) — عندها يعمل على 443 ويحوّل 80 تلقائياً.

في النهاية يعرض العنوان وكلمة المرور المؤقتة للمدير (محفوظة أيضاً في `install-summary.txt`).

تثبيت صامت:
```bat
mari-1.0.0-windows-x64-setup.exe /VERYSILENT /SUPPRESSMSGBOXES /DATADIR="D:\Mari" /PORT=80 /PUBLICURL="http://mari.ksu.edu.sa" /ADMIN=admin@ksu.edu.sa
```
مع HTTPS: أضف `/PFX="C:\certs\mari.pfx" /PFXPASS=... /PORT=443`.

أوامر الإدارة (`C:\Program Files\Mari\mari.cmd`):
```bat
mari status | restart | logs
mari reset-password admin@ksu.edu.sa
mari backup D:\backups 30
```

## Linux
```sh
sudo sh mari-1.0.0-linux-x64.run -- --admin admin@ksu.edu.sa
# مع HTTPS وعنوان:
sudo sh mari-1.0.0-linux-x64.run -- --admin admin@ksu.edu.sa --cert mari.crt --key mari.key --public-url https://mari.ksu.edu.sa
```
إن لم يكن Docker مثبتاً يُثبَّت من الحزم المرفقة (Ubuntu 22.04/24.04). خيارات أخرى: `--port`، `--data /srv/mari`، `--gpu` (بطاقة NVIDIA مع NVIDIA Container Toolkit).

أوامر الإدارة: `mari status | logs | restart | admin <email> | reset-password <email> | backup | uninstall`.

## الترقية
شغّل حزمة النسخة الجديدة بنفس الطريقة. تبقى قاعدة البيانات والإعدادات والسر (`APP_SECRET`) وحساب المدير كما هي، ويُحدّث مرئي جداوله تلقائياً عند أول تشغيل.

## إلغاء التثبيت
- Windows: «إضافة/إزالة البرامج» ← Mari. تُزال الخدمة وقاعدة الجدار الناري والمهمة المجدولة، وتبقى البيانات.
- Linux: `sudo mari uninstall`. تبقى `/etc/mari` والبيانات.

## ما يُختبر تلقائياً قبل كل إصدار
- Linux: تثبيت حزم Docker **بلا شبكة** (`--network none`) على Ubuntu 24.04 و22.04، ثم تثبيت مرئي، ومعالجة فيديو حقيقي حتى «جاهز»، ومساعد NFS، ثم الترقية (السر وحساب المدير لا يتغيران)، والنسخ الاحتياطي.
- Windows: كل اختبارات الوحدات والـ API ومعالجة الوسائط على Windows، ثم تثبيت صامت، والخدمة، ومعالجة فيديو حقيقي، والترقية، والنسخ الاحتياطي، وإلغاء التثبيت مع بقاء البيانات.
