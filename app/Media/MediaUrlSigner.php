<?php

namespace App\Media;

use App\Models\Asset;
use InvalidArgumentException;
use RuntimeException;

/**
 * Short-lived URLs validated by Nginx's secure_link module:
 *
 *   /media/{token}/{expires}/{assetUlid}/{path}
 *   token = base64url( md5( "{expires}{assetUlid} {secret}" ) )
 *
 * The token covers the whole asset prefix, so relative URIs inside HLS/DASH
 * manifests and the sprite VTT keep working without re-signing each segment,
 * and Nginx can cache segments by object key (the token is not in the key).
 * Access control happens in Laravel BEFORE a URL is issued (ItemPolicy).
 */
class MediaUrlSigner
{
    public function url(Asset $asset, string $path, ?int $ttlMinutes = null): string
    {
        $secret = (string) config('mari.delivery.secret');
        if ($secret === '') {
            throw new RuntimeException('MARI_MEDIA_SECRET is not configured.');
        }

        $path = ltrim($path, '/');
        if ($path === '' || str_contains($path, '..') || ! preg_match('#^[A-Za-z0-9_][A-Za-z0-9_./-]*$#', $path)) {
            throw new InvalidArgumentException('Invalid media path.');
        }

        $ulid = (string) $asset->getKey();
        $ttl = $ttlMinutes ?? (int) config('mari.delivery.ttl_minutes', 240);
        // Round expiry up to the next 5 minutes so URLs (and the HTML that
        // contains them) are stable for a short while.
        $expires = (int) (ceil((time() + $ttl * 60) / 300) * 300);

        $token = self::token($expires, $ulid, $secret);

        return rtrim((string) config('mari.delivery.prefix', '/media'), '/')."/{$token}/{$expires}/{$ulid}/{$path}";
    }

    public static function token(int $expires, string $ulid, string $secret): string
    {
        return rtrim(strtr(base64_encode(md5("{$expires}{$ulid} {$secret}", true)), '+/', '-_'), '=');
    }

    public function hls(Asset $asset): ?string
    {
        return $asset->hls_manifest ? $this->url($asset, $asset->hls_manifest) : null;
    }

    public function dash(Asset $asset): ?string
    {
        return $asset->dash_manifest ? $this->url($asset, $asset->dash_manifest) : null;
    }

    public function poster(Asset $asset): ?string
    {
        return $asset->poster_path ? $this->url($asset, $asset->poster_path) : null;
    }

    public function spriteVtt(Asset $asset): ?string
    {
        $sprite = $asset->relationLoaded('sprite') ? $asset->sprite : $asset->sprite()->first();

        return $sprite ? $this->url($asset, $sprite->vtt_path) : null;
    }
}
