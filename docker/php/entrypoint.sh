#!/bin/sh
set -e

cd /var/www/html

as_app() {
    if [ "$(id -u)" = "0" ]; then
        runuser -u www-data -- "$@"
    else
        "$@"
    fi
}

if [ "${MARI_ROLE:-app}" = "app" ] && [ "${MARI_AUTO_MIGRATE:-true}" = "true" ]; then
    echo "[mari] running migrations"
    as_app php artisan migrate --force
    echo "[mari] ensuring object-storage buckets"
    as_app php artisan mari:storage:init || echo "[mari] storage init failed — it will be retried on next start"
fi

if [ "${APP_ENV:-production}" = "production" ]; then
    as_app php artisan optimize
    as_app php artisan filament:optimize || true
fi

if [ "$(id -u)" = "0" ] && [ "$1" != "php-fpm" ]; then
    exec runuser -u www-data -- "$@"
fi

exec "$@"
