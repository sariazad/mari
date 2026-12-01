<?php

namespace App\Media\Contracts;

/**
 * Everything the platform needs from object storage. Buckets are addressed by
 * their logical name: "uploads", "originals" or "renditions".
 */
interface ObjectStore
{
    /** Creates the logical bucket if missing. Returns a human-readable status line. */
    public function ensureBucket(string $bucket, bool $objectLock = false): string;

    /** @param array{content_type?: string, cache_control?: string} $options */
    public function putFile(string $bucket, string $key, string $localPath, array $options = []): void;

    /** @param array{content_type?: string, cache_control?: string} $options */
    public function putContents(string $bucket, string $key, string $contents, array $options = []): void;

    public function download(string $bucket, string $key, string $localPath): void;

    /** @return resource */
    public function readStream(string $bucket, string $key);

    public function copy(string $fromBucket, string $fromKey, string $toBucket, string $toKey): void;

    public function exists(string $bucket, string $key): bool;

    public function size(string $bucket, string $key): int;

    public function delete(string $bucket, string $key): void;

    public function deletePrefix(string $bucket, string $prefix): void;

    /** Time-limited URL reachable from workers (ffmpeg/ffprobe input). */
    public function temporaryUrl(string $bucket, string $key, int $minutes = 120): string;

    /**
     * Uploads every file below $localDir to $bucket/$prefix, preserving the
     * relative layout and setting content types / cache headers by extension.
     */
    public function uploadDirectory(string $localDir, string $bucket, string $prefix): int;
}
