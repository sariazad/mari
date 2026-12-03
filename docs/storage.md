# التخزين على NFS — Storage on NFS

«مرئي» يتبع أسلوب خوادم HARMAN Media Suite: مجلد NFS من خادم التخزين يُركَّب على خادم «مرئي»، وتُكتب فيه الوسائط مباشرة كملفات عادية. لا خدمة تخزين كائنات (S3) في المنتصف.

Mar'i follows the HARMAN Media Suite approach. An NFS export from the storage server is mounted on the Mar'i host, and media is written to it as plain files.

```text
   خادم التخزين / storage server (NFS)
   ├── /export/harman   ← HARMAN (كما هو / unchanged)
   └── /export/mari     ← جديد لـ«مرئي» / new, Mar'i only
                │
         (rw) /mnt/mari-storage        ← MEDIA_DIR (أو MEDIA_PATH مع Docker)
                │
   ┌────────────┴──────────────────────────────┐
   │  خادم «مرئي» / Mar'i host                  │
   │  /var/lib/mari  (DATA_DIR, قرص محلي)       │  mari.sqlite
   │  scratch        (SCRATCH_DIR, قرص محلي)    │  ملفات التحويل المؤقتة
   └────────────────────────────────────────────┘
```

## الطريقة الأسهل: من لوحة التحكم (مثل HARMAN) / The easy way: from Settings

**الإعدادات ← التخزين والمعالجة** تعمل مثل صفحة *Device Settings → Media Storage* في HARMAN:

| الحقل | مثال |
|---|---|
| سياسة تخزين الوسائط | التخزين المحلي فقط · **التخزين الشبكي فقط (NFS)** |
| عنوان خادم NFS | `10.190.32.69` |
| مجلد التخزين على NFS | `/mari-media` |
| **اختبار** | خمس خطوات مرئية: الوصول للخادم (المنفذ 2049) ← التركيب ← الكتابة والقراءة ← المساحة ← محتوى المجلد. كل خطوة فاشلة تعرض السبب وطريقة الإصلاح |
| مزامنة الأرشيف عند تغيير التخزين | تنسخ `originals/` و`renditions/` للمكان الجديد (ما ينقص فقط) ثم يتحول مرئي إليه |
| تنبيه المساحة (10–500 GB) | بريد لمن يدير الإعدادات + رسالة نصية لأرقام التنبيه + حدث Webhook `storage.low`، مرة كل 24 ساعة كحد أقصى |

ما يحدث خلف الكواليس:
- مرئي يركّب المجلد بنفسه داخل الحاوية على `/mnt/mari-nfs` عبر مساعد صغير `mari-nfs` (`deploy/mari-nfs.sh`) يعمل بصلاحية root بـ sudo، ولا يقبل إلا عنواناً ومساراً مُتحققاً منهما ونقطتي تركيب ثابتتين. الخيارات: `rw,soft,timeo=150,retrans=3,nolock,noatime` (NFSv4 أو v3 تلقائياً).
- الحاوية تحتاج `--cap-add SYS_ADMIN` — `run.sh` و`docker-compose.yml` يضيفانها. لا حاجة لتعديل `.env` أو `MEDIA_PATH`.
- عند كل تشغيل يُعاد التركيب قبل أن يكتب أي عامل. وكل 5 دقائق يُفحص الاتصال (ملف `.mari-storage` في جذر المجلد) والمساحة.
- إن انقطع التخزين: يتوقف الرفع والمعالجة مؤقتاً (الرفع يعيد 503)، ويصل تنبيه `storage.down`، ويُعاد التركيب تلقائياً عند عودة الخادم. لا يكتب مرئي أبداً في نقطة التركيب الفارغة.
- أثناء التحويل أو المزامنة: تكتمل المهام الجارية أولاً، ويتوقف الرفع والمعالجة حتى ينتهي النسخ، والتقدم يظهر لحظياً. المشاهدة تستمر من المكان القديم حتى لحظة التحويل.

على خادم التخزين يكفي تصدير المجلد لعنوان خادم مرئي بصلاحية كتابة للمستخدم UID 1000 (أو `all_squash,anonuid=1000,anongid=1000`):

```text
/export/mari  10.190.32.80(rw,sync,no_subtree_check,all_squash,anonuid=1000,anongid=1000)
```

الطريقة اليدوية أدناه (تركيب على المضيف + `MEDIA_PATH`) ما زالت تعمل مع سياسة «التخزين المحلي فقط».

## ما يوضع على NFS وما لا يوضع / What goes on NFS

| البيانات / Data | على NFS؟ | السبب / Why |
|---|---|---|
| `originals/` (الملفات الأصلية) | ✅ | ملفات كبيرة تُكتب مرة واحدة / large, write-once |
| `renditions/` (CMAF، الأغلفة، الصور المصغرة) | ✅ | تُقرأ كثيراً، وNginx يخزّنها مؤقتاً / read-heavy, cached by Nginx |
| `uploads/*.part` (رفع جارٍ) | ✅ | يُنقل إلى `originals` بإعادة تسمية دون نسخ / renamed into place |
| `mari.sqlite` | ❌ قرص محلي / local disk | SQLite يحتاج أقفالاً موثوقة، وNFS لا يضمنها / SQLite locking is unsafe on NFS |
| `scratch/` | ❌ قرص محلي سريع / fast local disk | قراءة وكتابة مكثفة أثناء التحويل / heavy I/O while transcoding |

كل ملف يُعالَج في `scratch` أولاً، ثم يُنسخ إلى NFS: المقاطع أولاً، ثم القوائم بإعادة تسمية ذرّية. انقطاع NFS أثناء المعالجة لا يترك قائمة تشير إلى مقاطع ناقصة.

## 1. على خادم التخزين / On the storage server

أنشئ export منفصلاً لـ«مرئي» بجانب export HARMAN، مقصوراً على عنوان خادم «مرئي».
Create a separate export for Mar'i next to the HARMAN one, restricted to the Mar'i host.

```text
# /etc/exports — replace 10.0.0.50 with the Mar'i host IP
/export/mari   10.0.0.50(rw,sync,no_subtree_check,root_squash)
```

العملية تعمل بمستخدم عادي، لا root. يكفي أن يملك هذا المستخدم المجلد:
The app runs as an unprivileged user, so the export only needs to be owned by that user:

```bash
# على خادم التخزين / on the storage server
chown 1000:1000 /export/mari      # أو UID/GID الذي تختاره / or the UID/GID you choose
```

`install.sh` يقرأ مالك المجلد المركّب ويبني الحاوية بنفس UID/GID. إن لم يكن ذلك ممكناً (بعض أجهزة NAS)، فعّل «Map all users» إلى مستخدم واحد.
`install.sh` reads the mounted folder's owner and builds the container with the same UID/GID. Where that is not possible on a NAS, map all users to a single account.

## 2. على خادم «مرئي» / On the Mar'i host

```bash
sudo apt-get install -y nfs-common
sudo mkdir -p /mnt/mari-storage

# /etc/fstab — replace 10.0.0.20 with the storage server
10.0.0.20:/export/mari  /mnt/mari-storage  nfs4  rw,hard,noatime,nfsvers=4.1,rsize=1048576,wsize=1048576,_netdev  0 0

sudo mount -a
df -h /mnt/mari-storage
```

`hard` مهم: إذا انقطع خادم التخزين تنتظر العمليات عودته بدل أن تفشل في منتصف الكتابة.
`hard` matters: if the storage server drops, I/O waits instead of failing mid-write.

اجعل Docker يبدأ بعد تركيب المجلد، حتى لا تُكتب الوسائط على القرص المحلي بالخطأ:
Make Docker wait for the mount so media never lands on the local disk by mistake:

```bash
sudo systemctl edit docker
# add:
[Unit]
RequiresMountsFor=/mnt/mari-storage
```

## 3. التشغيل / Run

```bash
sh install.sh mari.ksu.edu.sa /mnt/mari-storage
# أو يدوياً / or manually: MEDIA_PATH=/mnt/mari-storage في .env، ثم
docker compose up -d --build
docker compose exec app df -h /media     # يجب أن تظهر مساحة NFS / should show the NFS share
```

دون Docker (systemd):
Without Docker (systemd):

```dotenv
DATA_DIR=/var/lib/mari
MEDIA_DIR=/mnt/mari-storage
SCRATCH_DIR=/var/lib/mari/scratch
```

إعدادات **التخزين والمعالجة** في لوحة التحكم تعرض المسارات الفعلية والمرمّز وعدد العمّال.
The dashboard's **Settings → Storage & processing** tab shows the effective paths, encoder and worker count.

## إدخال تصديرات HARMAN / Importing HARMAN exports

إذا كان خادم «مرئي» يرى مجلد HARMAN (للقراءة فقط)، يمكن إدخال الملفات منه مباشرة دون رفع عبر المتصفح:
If the Mar'i host can see the HARMAN share (read-only), files can be ingested directly without a browser upload:

```bash
docker compose exec app node server/cli.js ingest /harman/exports/lecture-0412.mp4 <item id> "الجزء 1"
```

يُنسخ الملف (لا يُنقل) إلى `originals`، ويبقى الأصل في HARMAN كما هو.
The file is copied, not moved, into `originals`; the original stays in HARMAN untouched.

## النسخ الاحتياطي / Backups

| ماذا / What | كيف / How |
|---|---|
| `/export/mari` | سياسة خادم التخزين: snapshots + نسخة خارج الموقع / storage server policy: snapshots + off-site copy |
| `mari.sqlite` | خدمة `backup` في compose تنسخ القاعدة يومياً إلى `./backups` وتحتفظ بآخر 14 نسخة. انسخ المجلد خارج الخادم / the compose `backup` service writes a consistent copy daily and keeps 14; ship `./backups` off the host |

الاستعادة: أوقف التطبيق، وضع نسخة القاعدة مكان `/data/mari.sqlite`، ثم شغّله. الوسائط على NFS لا تحتاج استعادة منفصلة إلا إذا فُقد خادم التخزين.
Restore: stop the app, put the backup in place of `/data/mari.sqlite`, and start it again. Media on NFS needs no separate restore unless the storage server itself is lost.
