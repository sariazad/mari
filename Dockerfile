# syntax=docker/dockerfile:1.7
#
# One Dockerfile, three targets:
#   app    — PHP-FPM + FFmpeg + Shaka Packager (also used for horizon/transcoder)
#   web    — Nginx with the public/ directory baked in
#
ARG PHP_VERSION=8.3

############################
# Front-end assets
############################
FROM node:22-bookworm-slim AS assets
WORKDIR /app
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
COPY vite.config.js ./
COPY resources ./resources
RUN npm run build

############################
# PHP application
############################
FROM php:${PHP_VERSION}-fpm-bookworm AS app

ARG SHAKA_VERSION=v3.9.3

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ffmpeg curl ca-certificates git unzip util-linux $PHPIZE_DEPS \
      libpq-dev libicu-dev libzip-dev libpng-dev libjpeg62-turbo-dev libfreetype6-dev \
 && docker-php-ext-configure gd --with-freetype --with-jpeg \
 && docker-php-ext-install -j"$(nproc)" pdo_pgsql pgsql intl zip gd bcmath pcntl exif opcache \
 && pecl install redis \
 && docker-php-ext-enable redis \
 && curl -fsSL -o /usr/local/bin/packager \
      "https://github.com/shaka-project/shaka-packager/releases/download/${SHAKA_VERSION}/packager-linux-x64" \
 && chmod +x /usr/local/bin/packager \
 && rm -rf /var/lib/apt/lists/* /tmp/pear

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /var/www/html

COPY composer.json composer.lock* ./
RUN composer install --no-dev --no-scripts --no-autoloader --prefer-dist --no-interaction --no-progress

COPY . .
COPY --from=assets /app/public/build ./public/build

RUN composer dump-autoload --optimize --no-dev \
 && APP_KEY=base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= php artisan package:discover --ansi \
 && APP_KEY=base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= php artisan filament:assets \
 && APP_KEY=base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= php artisan livewire:publish --assets \
 && touch .env \
 && mkdir -p /scratch storage/app/private storage/app/public storage/framework/cache storage/framework/sessions storage/framework/views storage/logs bootstrap/cache \
 && chown -R www-data:www-data storage bootstrap/cache /scratch

COPY docker/php/mari.ini /usr/local/etc/php/conf.d/zz-mari.ini
COPY docker/php/www.conf /usr/local/etc/php-fpm.d/zz-mari.conf
COPY docker/php/entrypoint.sh /usr/local/bin/mari-entrypoint
RUN chmod +x /usr/local/bin/mari-entrypoint

ENV MARI_SCRATCH=/scratch

ENTRYPOINT ["mari-entrypoint"]
CMD ["php-fpm"]

############################
# Dev/test image: adds dev dependencies (phpunit)
############################
FROM app AS test
RUN composer install --prefer-dist --no-interaction --no-progress --no-scripts \
 && composer dump-autoload \
 && chown -R www-data:www-data vendor

############################
# Nginx front door
############################
FROM nginx:1.27-bookworm AS web
COPY --from=app /var/www/html/public /var/www/html/public
COPY docker/nginx/templates /etc/nginx/templates
RUN mkdir -p /var/cache/nginx/media
