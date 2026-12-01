# التخزين على NFS / Storage on NFS

«مرئي» يحفظ كل الوسائط في SeaweedFS (تخزين كائنات S3). مكان بيانات SeaweedFS على
القرص يُحدَّد بالمتغير `MARI_STORAGE_PATH`. بنفس طريقة خوادم HARMAN Media Suite، يُركَّب
مجلد NFS من خادم التخزين على خادم «مرئي» ويُكتب الأرشيف فيه.

Mar'i keeps all media in SeaweedFS (S3 object storage). Where SeaweedFS writes on
disk is set by `MARI_STORAGE_PATH`. As with the HARMAN Media Suite servers, an
NFS export from the storage server is mounted on the Mar'i host and the archive
is written there.

```text
   خادم التخزين / storage server (NFS)
   ├── /export/harman   ← HARMAN (كما هو / unchanged)
   └── /export/mari     ← جديد لـ«مرئي» / new, Mar'i only
                │
         (rw) /mnt/mari-storage
                │
   ┌────────────┴───────────────────────┐
   │  خادم «مرئي» / Mar'i host (Docker)  │
   │  seaweedfs → /data                  │
   └─────────────────────────────────────┘
```

## ما يوضع على NFS وما لا يوضع / What goes on NFS

| البيانات / Data | على NFS؟ | السبب / Why |
|---|---|---|
| SeaweedFS (`originals`, `renditions`) | ✅ | ملفات كبيرة تُكتب مرة وتُقرأ كثيرًا / large, write-once files |
| PostgreSQL, Redis, Meilisearch | ❌ قرص محلي / local disk | قواعد بيانات تحتاج أقفالًا وزمن استجابة منخفضًا / databases need locking and low latency |
| `scratch` (ملفات التحويل المؤقتة) | ❌ قرص محلي / local disk | قراءة وكتابة مكثفة أثناء التحويل / heavy I/O while transcoding |

## 1. على خادم التخزين / On the storage server

أنشئ export منفصلًا لـ«مرئي» بجانب export HARMAN.
Create a separate export for Mar'i next to the HARMAN one.

```text
# /etc/exports (Linux NFS server) — replace 10.0.0.50 with the Mar'i host IP
/export/mari   10.0.0.50(rw,sync,no_subtree_check,no_root_squash)
```

حاوية SeaweedFS تكتب كمستخدم root، لذلك يحتاج export «مرئي» إلى `no_root_squash`
مقصورًا على عنوان خادم «مرئي» فقط. في أجهزة NAS التجارية يسمى الإعداد غالبًا
«Map root user / No squash».

The SeaweedFS container writes as root, so the export needs `no_root_squash`,
restricted to the Mar'i host's IP. On a commercial NAS it is usually called
"map root user" / "no squash".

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
`hard` matters: if the storage server drops, I/O waits instead of failing
mid-write.

اجعل Docker يبدأ بعد تركيب المجلد، حتى لا يكتب SeaweedFS على القرص المحلي بالخطأ:
Make Docker wait for the mount so SeaweedFS never writes to the local disk by
mistake:

```bash
sudo systemctl edit docker
# add:
[Unit]
RequiresMountsFor=/mnt/mari-storage
```

## 3. في `.env` / In `.env`

```dotenv
MARI_STORAGE_PATH=/mnt/mari-storage
```

```bash
docker compose up -d
docker compose exec seaweedfs df -h /data    # يجب أن تظهر مساحة NFS / should show the NFS share
```

## نقل بيانات موجودة من الـ volume / Moving existing data off the Docker volume

```bash
docker compose stop seaweedfs tusd
docker run --rm -v mari_seaweed-data:/from -v /mnt/mari-storage:/to alpine sh -c 'cp -a /from/. /to/'
# set MARI_STORAGE_PATH in .env, then:
docker compose up -d
```

## النسخ الاحتياطي / Backups

مجلد `/export/mari` يحتوي الأصول الوحيدة للأرشيف. أضِفه إلى سياسة النسخ الاحتياطي في
خادم التخزين (snapshots + نسخة خارج الموقع).
`/export/mari` holds the archive's only originals. Include it in the storage
server's backup policy (snapshots + an off-site copy).
