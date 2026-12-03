#!/bin/sh
# مرئي — بناء حزمة Linux الكاملة للتثبيت دون إنترنت (على GitHub Actions ubuntu-latest أو أي جهاز فيه Docker وإنترنت).
# الناتج: release/mari-<version>-linux-x64.run — ملف واحد فيه:
#   • صورة Docker الجاهزة لمرئي (Node + ffmpeg + Shaka Packager + أدوات NFS)
#   • حزم Docker Engine لـ Ubuntu 24.04 و22.04 كمستودع محلي (تُثبَّت فقط إن لم يكن Docker موجوداً)
#   • سكربت التثبيت وأمر الإدارة «mari»
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
VERSION="${MARI_VERSION:-$(node -p "require('./package.json').version")}"
WORK="$ROOT/packaging/linux/work"
PAY="$WORK/payload"
rm -rf "$WORK"; mkdir -p "$PAY/debs" "$ROOT/release"

echo "== Mari $VERSION"
docker build -t "mari:$VERSION" .
docker tag "mari:$VERSION" mari:latest
docker save "mari:$VERSION" | gzip -1 > "$PAY/mari-image.tar.gz"

# حزم Docker من مستودع Docker الرسمي، مع كل اعتمادياتها، داخل حاوية Ubuntu نظيفة لكل إصدار
for REL in noble jammy; do
    mkdir -p "$PAY/debs/$REL"
    docker run --rm -v "$PAY/debs/$REL:/out" "ubuntu:$REL" sh -ec '
        export DEBIAN_FRONTEND=noninteractive
        # حالة النظام الأساسي قبل أي أداة: الاعتماديات تُحسب مقابل Ubuntu نظيف، فلا ينقص شيء على الخادم
        cp /var/lib/dpkg/status /tmp/base-status
        apt-get update -qq && apt-get install -y -qq ca-certificates curl gnupg dpkg-dev >/dev/null
        install -m 0755 -d /etc/apt/keyrings
        curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
        echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release; echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
        apt-get update -qq
        apt-get clean
        apt-get install -y -qq --download-only -o Dir::State::status=/tmp/base-status docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin iptables >/dev/null
        cp /var/cache/apt/archives/*.deb /out/
        cd /out && dpkg-scanpackages . /dev/null 2>/dev/null | gzip -9 > Packages.gz
        chown -R '"$(id -u):$(id -g)"' /out'
    echo "   debs/$REL: $(ls "$PAY/debs/$REL"/*.deb | wc -l) packages"
done

cp packaging/linux/install.sh packaging/linux/mari "$PAY/"
chmod +x "$PAY/install.sh" "$PAY/mari"
echo "$VERSION" > "$PAY/VERSION"

command -v makeself >/dev/null || { sudo apt-get update -qq && sudo apt-get install -y -qq makeself; }
makeself --nocomp --sha256 --nox11 --needroot "$PAY" "$ROOT/release/mari-$VERSION-linux-x64.run" "Mari $VERSION offline installer" ./install.sh
ls -lh "$ROOT/release/mari-$VERSION-linux-x64.run"
