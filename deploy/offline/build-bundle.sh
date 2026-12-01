#!/usr/bin/env bash
#
# Builds a self-contained bundle for an air-gapped host (e.g. an Ubuntu VM on
# Windows Server Hyper-V). Run on a machine WITH internet and Docker.
#
#   ./deploy/offline/build-bundle.sh            # images + app files
#   WITH_DOCKER_DEBS=1 ./deploy/offline/...     # also Docker Engine .deb files for Ubuntu 24.04
#
# Output: dist/mari-offline-<version>.tar.gz
set -euo pipefail

cd "$(dirname "$0")/../.."
ROOT=$(pwd)
VERSION=${VERSION:-$(git describe --tags --always 2>/dev/null || date +%Y%m%d%H%M)}
OUT="$ROOT/dist/mari-offline-$VERSION"

APP_IMAGE="ksu/mari-app:$VERSION"
WEB_IMAGE="ksu/mari-web:$VERSION"

# Third-party images — keep in sync with docker-compose.yml.
THIRD_PARTY=(
  "pgvector/pgvector:pg16"
  "redis:7-alpine"
  "chrislusf/seaweedfs:4.56"
  "tusproject/tusd:v2.10.4"
  "getmeili/meilisearch:v1.59.0"
)

echo "==> Building application images ($VERSION)"
docker build --target app -t "$APP_IMAGE" -t ksu/mari-app:latest .
docker build --target web -t "$WEB_IMAGE" -t ksu/mari-web:latest .

echo "==> Pulling third-party images"
for image in "${THIRD_PARTY[@]}"; do
  docker pull "$image"
done

rm -rf "$OUT"
mkdir -p "$OUT/images"

echo "==> Saving images (this takes a while)"
docker save "$APP_IMAGE" ksu/mari-app:latest "$WEB_IMAGE" ksu/mari-web:latest "${THIRD_PARTY[@]}" \
  | gzip -1 > "$OUT/images/mari-images.tar.gz"

echo "==> Copying deployment files"
cp docker-compose.yml docker-compose.gpu.yml .env.example Makefile "$OUT/"
mkdir -p "$OUT/docker"
cp -r docker/postgres docker/seaweedfs "$OUT/docker/"
mkdir -p "$OUT/docs" && cp docs/storage.md "$OUT/docs/"
cp deploy/offline/install.sh "$OUT/install.sh"
cp -r deploy/windows "$OUT/windows"
cp README.md "$OUT/"
chmod +x "$OUT/install.sh"

# Pin the images in the bundled .env so compose never tries to pull or build.
cat >> "$OUT/.env.example" <<EOF

# --- Pinned by build-bundle.sh ($VERSION) ---
MARI_IMAGE=$APP_IMAGE
MARI_WEB_IMAGE=$WEB_IMAGE
EOF

if [[ "${WITH_DOCKER_DEBS:-0}" == "1" ]]; then
  echo "==> Downloading Docker Engine packages for Ubuntu 24.04 (noble)"
  mkdir -p "$OUT/debs"
  docker run --rm -v "$OUT/debs:/out" ubuntu:24.04 bash -euc '
    apt-get update -qq
    apt-get install -y -qq ca-certificates curl gnupg >/dev/null
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable" > /etc/apt/sources.list.d/docker.list
    apt-get update -qq
    apt-get install -y -qq --download-only docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin make openssl
    cp /var/cache/apt/archives/*.deb /out/
  '
fi

echo "==> Packing"
tar -C "$ROOT/dist" -czf "$ROOT/dist/mari-offline-$VERSION.tar.gz" "mari-offline-$VERSION"
sha256sum "$ROOT/dist/mari-offline-$VERSION.tar.gz" > "$ROOT/dist/mari-offline-$VERSION.tar.gz.sha256"

echo ""
echo "Bundle: dist/mari-offline-$VERSION.tar.gz"
echo "Copy it to the target host, extract, then run: sudo ./install.sh"
