#!/usr/bin/env bash
#
# Offline installer — runs on the target host (no internet needed).
#   sudo ./install.sh
set -euo pipefail

cd "$(dirname "$0")"

if [[ -d debs ]] && ! command -v docker >/dev/null 2>&1; then
  echo "==> Installing Docker Engine from bundled packages"
  dpkg -i debs/*.deb || apt-get install -f -y --no-download
  systemctl enable --now docker
fi

command -v docker >/dev/null || { echo "Docker is not installed."; exit 1; }

echo "==> Loading images"
gunzip -c images/mari-images.tar.gz | docker load

if [[ ! -f .env ]]; then
  echo "==> Generating .env with fresh secrets"
  cp .env.example .env
  rand() { openssl rand -hex "$1"; }
  sed -i "s|^DB_PASSWORD=.*|DB_PASSWORD=$(rand 16)|" .env
  sed -i "s|^MEILISEARCH_KEY=.*|MEILISEARCH_KEY=$(rand 24)|" .env
  sed -i "s|^MARI_S3_SECRET=.*|MARI_S3_SECRET=$(rand 24)|" .env
  sed -i "s|^MARI_MEDIA_SECRET=.*|MARI_MEDIA_SECRET=$(rand 32)|" .env
  sed -i "s|^MARI_INTERNAL_TOKEN=.*|MARI_INTERNAL_TOKEN=$(rand 32)|" .env
  sed -i "s|^MARI_ADMIN_PASSWORD=.*|MARI_ADMIN_PASSWORD=$(openssl rand -base64 12 | tr -d '/+=')|" .env
  sed -i "s|^APP_KEY=.*|APP_KEY=base64:$(openssl rand -base64 32)|" .env
  read -r -p "Public URL of this server (e.g. https://mari.ksu.edu.sa): " url
  [[ -n "$url" ]] && sed -i "s|^APP_URL=.*|APP_URL=$url|" .env
fi

echo "==> Starting the stack (no pulls, no builds)"
docker compose up -d --no-build --pull never

echo "==> Waiting for migrations"
for _ in $(seq 1 60); do
  docker compose exec -T app php artisan migrate:status >/dev/null 2>&1 && break
  sleep 3
done

docker compose exec -T app php artisan migrate --force
docker compose exec -T app php artisan mari:storage:init
docker compose exec -T app php artisan db:seed --force
docker compose exec -T app php artisan scout:sync-index-settings

echo ""
echo "Mar'i is running: $(grep ^APP_URL .env | cut -d= -f2)"
echo "Admin: $(grep ^MARI_ADMIN_EMAIL .env | cut -d= -f2) / $(grep ^MARI_ADMIN_PASSWORD .env | cut -d= -f2)"
