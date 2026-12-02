#!/bin/sh
# مرئي — تنصيب داخلي بأمر واحد على خادم Linux فيه Docker:
#   sh install.sh mari.ksu.edu.sa [/mnt/mari-storage]
# ينشئ .env بأسرار عشوائية، ويتحقق من مجلد NFS للوسائط، وشهادة مؤقتة إن لم توجد شهادة الجامعة، ثم يشغّل وينشئ مدير النظام.
set -eu
DOMAIN="${1:-$(hostname -f)}"
MEDIA="${2:-/mnt/mari-storage}"
command -v docker >/dev/null || { echo "Docker غير مثبت"; exit 1; }
if [ ! -d "$MEDIA" ]; then
    echo "مجلد الوسائط $MEDIA غير موجود. ركّب مجلد NFS أولاً (docs/storage.md)"; exit 1
fi
if ! mountpoint -q "$MEDIA" 2>/dev/null; then
    printf '⚠ %s ليس نقطة تركيب — ستُكتب الوسائط على القرص المحلي. متابعة؟ [y/N] ' "$MEDIA"; read ok; [ "$ok" = "y" ] || exit 1
fi
OWNER_UID=$(stat -c %u "$MEDIA"); OWNER_GID=$(stat -c %g "$MEDIA")
if [ ! -f .env ]; then
    printf 'APP_SECRET=%s\nPUBLIC_URL=https://%s\nMEDIA_PATH=%s\nAPP_UID=%s\nAPP_GID=%s\nSEED_DEMO=0\nENCODER=auto\nTRANSCODE_WORKERS=2\n' \
        "$(openssl rand -hex 32)" "$DOMAIN" "$MEDIA" "$OWNER_UID" "$OWNER_GID" > .env
    chmod 600 .env
    echo "✔ أُنشئ .env (احتفظ بنسخة آمنة من APP_SECRET)"
fi
mkdir -p deploy/certs backups
if [ ! -f deploy/certs/mari.crt ]; then
    openssl req -x509 -nodes -newkey rsa:2048 -days 365 -subj "/CN=$DOMAIN" -keyout deploy/certs/mari.key -out deploy/certs/mari.crt 2>/dev/null
    echo "⚠ شهادة مؤقتة ذاتية التوقيع — استبدلها بشهادة الجامعة في deploy/certs/"
fi
COMPOSE="-f docker-compose.yml"
if command -v nvidia-smi >/dev/null 2>&1; then COMPOSE="$COMPOSE -f docker-compose.gpu.yml"; echo "✔ كرت NVIDIA — تفعيل NVENC"; fi
docker compose $COMPOSE up -d --build
echo "بانتظار الخادم…"
for i in $(seq 1 30); do docker compose exec -T app node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" && break; sleep 2; done
printf 'بريد مدير النظام: '; read ADMIN_EMAIL
docker compose exec app node server/cli.js admin "$ADMIN_EMAIL" "مدير النظام"
echo "✔ مرئي يعمل: https://$DOMAIN"
