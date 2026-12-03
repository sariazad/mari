#!/bin/sh
# مرئي — مثبّت Linux دون إنترنت (يُشغَّل من داخل حزمة .run):
#   sudo sh mari-<version>-linux-x64.run -- [خيارات]
# الخيارات:
#   --admin <email>          بريد مدير النظام (يُنشأ مرة واحدة فقط)
#   --port <n>               المنفذ على الخادم (الافتراضي 80، أو 443 مع الشهادة)
#   --public-url <url>       العنوان العام (الافتراضي http://<IP الخادم>)
#   --cert <pem> --key <pem> تشغيل HTTPS مباشرة بشهادة الجامعة (ويُحوَّل 80 → 443)
#   --data <dir>             مجلد البيانات (الافتراضي /var/lib/mari)
#   --gpu                    تمرير بطاقة NVIDIA للتحويل (يتطلب NVIDIA Container Toolkit)
# الترقية: شغّل حزمة النسخة الجديدة بنفس الطريقة — البيانات والإعدادات تبقى كما هي.
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
VERSION="$(cat "$HERE/VERSION")"
CONF_DIR=/etc/mari
ENV_FILE=$CONF_DIR/mari.env
say() { printf '\033[1;34m[mari]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[mari] %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "شغّل المثبّت بصلاحية root: sudo sh $(basename "$0")"

ADMIN=''; PORT=''; PUBLIC_URL=''; CERT=''; KEY=''; DATA=''; GPU=0
while [ $# -gt 0 ]; do
    case "$1" in
        --admin) ADMIN="$2"; shift 2 ;;
        --port) PORT="$2"; shift 2 ;;
        --public-url) PUBLIC_URL="$2"; shift 2 ;;
        --cert) CERT="$2"; shift 2 ;;
        --key) KEY="$2"; shift 2 ;;
        --data) DATA="$2"; shift 2 ;;
        --gpu) GPU=1; shift ;;
        *) die "خيار غير معروف: $1" ;;
    esac
done

# ── 1) Docker: من الحزم المرفقة إن لم يكن مثبتاً ──
if ! command -v docker >/dev/null 2>&1; then
    [ -r /etc/os-release ] || die "نظام غير معروف — ثبّت Docker يدوياً ثم أعد التشغيل"
    . /etc/os-release
    REPO="$HERE/debs/${VERSION_CODENAME:-none}"
    [ "${ID:-}" = ubuntu ] && [ -d "$REPO" ] || die "Docker غير مثبت، والحزم المرفقة لـ Ubuntu 22.04/24.04 فقط. ثبّت Docker Engine على هذا النظام ثم أعد تشغيل المثبّت."
    say "تثبيت Docker Engine من الحزم المرفقة (دون إنترنت)…"
    LIST="$(mktemp)"
    echo "deb [trusted=yes] file:$REPO ./" > "$LIST"
    APT="-o Dir::Etc::sourcelist=$LIST -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0"
    # shellcheck disable=SC2086
    apt-get $APT update -qq
    # shellcheck disable=SC2086
    DEBIAN_FRONTEND=noninteractive apt-get $APT install -y -qq --no-install-recommends docker-ce docker-ce-cli containerd.io docker-compose-plugin
    rm -f "$LIST"
fi
systemctl enable --now docker >/dev/null 2>&1 || service docker start >/dev/null 2>&1 || true
docker info >/dev/null 2>&1 || die "Docker لا يعمل"

# ── 2) صورة مرئي ──
say "تحميل صورة مرئي $VERSION…"
docker load -i "$HERE/mari-image.tar.gz" >/dev/null
docker tag "mari:$VERSION" mari:current

# ── 3) الإعدادات (تُنشأ مرة واحدة وتبقى مع الترقيات) ──
mkdir -p "$CONF_DIR"; chmod 700 "$CONF_DIR"
get() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1 || true; }
setv() { if grep -q "^$1=" "$ENV_FILE" 2>/dev/null; then sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"; else echo "$1=$2" >> "$ENV_FILE"; fi; }
if [ ! -f "$ENV_FILE" ]; then
    umask 077
    {
        echo "# مرئي — إعدادات الخادم (أنشأها المثبّت). بعد التعديل: mari restart"
        echo "NODE_ENV=production"
        echo "APP_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    } > "$ENV_FILE"
fi
[ -n "$DATA" ] && setv MARI_DATA "$DATA"
DATA="$(get MARI_DATA)"; DATA="${DATA:-/var/lib/mari}"; setv MARI_DATA "$DATA"
if [ -n "$CERT" ]; then
    [ -f "$CERT" ] && [ -f "$KEY" ] || die "ملف الشهادة أو المفتاح غير موجود"
    mkdir -p "$CONF_DIR/certs"; cp "$CERT" "$CONF_DIR/certs/cert.pem"; cp "$KEY" "$CONF_DIR/certs/key.pem"
    chmod 644 "$CONF_DIR/certs/cert.pem"; chmod 640 "$CONF_DIR/certs/key.pem"; chown 0:1000 "$CONF_DIR/certs/key.pem"
    setv TLS_CERT /certs/cert.pem; setv TLS_KEY /certs/key.pem; setv HTTP_REDIRECT_PORT 8080
fi
TLS=0; [ -n "$(get TLS_CERT)" ] && TLS=1
[ -n "$PORT" ] && setv MARI_PORT "$PORT"
PORT="$(get MARI_PORT)"; [ -n "$PORT" ] || { [ $TLS = 1 ] && PORT=443 || PORT=80; setv MARI_PORT "$PORT"; }
if [ -n "$PUBLIC_URL" ]; then setv PUBLIC_URL "$PUBLIC_URL"; fi
if [ -z "$(get PUBLIC_URL)" ]; then
    IP="$(hostname -I 2>/dev/null | awk '{print $1}')"; IP="${IP:-$(hostname)}"
    if [ $TLS = 1 ]; then U="https://$IP"; [ "$PORT" = 443 ] || U="$U:$PORT"; else U="http://$IP"; [ "$PORT" = 80 ] || U="$U:$PORT"; fi
    setv PUBLIC_URL "$U"
fi
[ "$GPU" = 1 ] && setv MARI_GPU 1

mkdir -p "$DATA/data" "$DATA/media" "$DATA/scratch"
chown -R 1000:1000 "$DATA/data" "$DATA/scratch"
chown 1000:1000 "$DATA/media"

# ── 4) تشغيل الحاوية ──
say "تشغيل مرئي…"
docker rm -f mari >/dev/null 2>&1 || true
set -- -d --name mari --restart unless-stopped --env-file "$ENV_FILE" -e PORT=3000 -e DATA_DIR=/data -e MEDIA_DIR=/media -e SCRATCH_DIR=/scratch \
    -p "$PORT:3000" -v "$DATA/data:/data" -v "$DATA/media:/media" -v "$DATA/scratch:/scratch" \
    --cap-add SYS_ADMIN --cap-add DAC_READ_SEARCH --security-opt apparmor=unconfined \
    --log-opt max-size=20m --log-opt max-file=5
[ $TLS = 1 ] && set -- "$@" -p 80:8080 -v "$CONF_DIR/certs:/certs:ro"
[ "$(get MARI_GPU)" = 1 ] && set -- "$@" --gpus all -e ENCODER=auto
docker run "$@" mari:current >/dev/null

SCHEME=http; [ $TLS = 1 ] && SCHEME=https
i=0; until curl -fsk "$SCHEME://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; do
    i=$((i + 1)); [ $i -gt 60 ] && { docker logs --tail 40 mari; die "مرئي لم يعمل — راجع السجل أعلاه"; }
    sleep 2
done

# ── 5) أمر الإدارة والنسخ الاحتياطي اليومي ──
install -m 0755 "$HERE/mari" /usr/local/bin/mari
cat > /etc/cron.daily/mari-backup <<'CRON'
#!/bin/sh
# مرئي — نسخة يومية متسقة من قاعدة البيانات (تبقى آخر 14 نسخة)
docker exec mari node server/cli.js backup /data/backups 14 >> /var/log/mari-backup.log 2>&1
CRON
chmod 0755 /etc/cron.daily/mari-backup

ADMIN_OUT=''
[ -n "$ADMIN" ] && ADMIN_OUT="$(docker exec mari node server/cli.js admin "$ADMIN" 2>&1 | grep -v Warning || true)"

echo
say "✔ مرئي $VERSION يعمل: $(get PUBLIC_URL)"
say "  البيانات: $DATA   الإعدادات: $ENV_FILE"
[ -n "$ADMIN_OUT" ] && { echo; echo "$ADMIN_OUT"; echo; }
say "  الأوامر: mari status | logs | restart | admin <email> | reset-password <email> | backup | uninstall"
