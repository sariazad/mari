#!/bin/sh
# مرئي — تشغيل بأمر واحد (Codespaces أو أي جهاز فيه Docker). آمن للتكرار:
#   sh run.sh                      ← يبني ويعيد التشغيل مع الحفاظ على البيانات وحساب المدير وكلمة مروره
#   sh run.sh you@ksu.edu.sa       ← بريد مدير النظام (يُنشأ في أول مرة فقط، وتُطبع كلمة مروره المؤقتة)
# لإعادة تعيين كلمة مرور منسية (صريحاً):  docker exec mari node server/cli.js reset-password you@ksu.edu.sa
set -e
cd "$(dirname "$0")"
ADMIN_EMAIL="${1:-${ADMIN_EMAIL:-sari@ksu.edu.sa}}"
PORT="${PORT:-3000}"

git pull --ff-only 2>/dev/null || true

# سر ثابت يُنشأ مرة واحدة (تغييره يُنهي الجلسات والروابط) — ولا يُرفع على GitHub
[ -f .mari-secret ] || openssl rand -hex 32 > .mari-secret
grep -qx .mari-secret .git/info/exclude 2>/dev/null || echo .mari-secret >> .git/info/exclude

if [ -n "$CODESPACE_NAME" ]; then
    PUBLIC_URL="${PUBLIC_URL:-https://${CODESPACE_NAME}-${PORT}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}}"
else
    PUBLIC_URL="${PUBLIC_URL:-http://localhost:${PORT}}"
fi

docker compose down --remove-orphans >/dev/null 2>&1 || true
docker build -t mari .
docker rm -f mari >/dev/null 2>&1 || true
docker run -d --name mari --restart unless-stopped -p "${PORT}:3000" \
    -v mari-data:/data -v mari-media:/media \
    -e APP_SECRET="$(cat .mari-secret)" -e SEED_DEMO=1 -e PUBLIC_URL="$PUBLIC_URL" \
    mari >/dev/null

printf 'بانتظار الخادم'
i=0
until curl -fs "http://localhost:${PORT}/healthz" >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -gt 60 ] && { echo; docker logs --tail 40 mari; exit 1; }
    printf '.'; sleep 1
done
echo ' ✔'

# يُنشئ المدير في أول تشغيل فقط؛ بعدها يطبع أنه موجود ولا يغيّر كلمة مروره
docker exec mari node server/cli.js admin "$ADMIN_EMAIL"

echo
echo "✔ مرئي يعمل: $PUBLIC_URL"
echo "  لوحة التحكم: $PUBLIC_URL/app"
