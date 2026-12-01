<?php

namespace Tests\Fakes;

use App\Media\Contracts\ObjectStore;
use FilesystemIterator;
use Illuminate\Support\Facades\File;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use RuntimeException;

/**
 * Object storage on the local filesystem. temporaryUrl() returns a plain
 * path, which ffmpeg/ffprobe accept — so the real media tools can run in
 * end-to-end tests without S3.
 */
class FakeObjectStore implements ObjectStore
{
    public readonly string $root;

    public function __construct()
    {
        $this->root = sys_get_temp_dir().'/mari-store-'.bin2hex(random_bytes(6));
        File::ensureDirectoryExists($this->root);
    }

    public function path(string $bucket, string $key = ''): string
    {
        return $this->root.'/'.$bucket.($key !== '' ? '/'.ltrim($key, '/') : '');
    }

    public function ensureBucket(string $bucket, bool $objectLock = false): string
    {
        File::ensureDirectoryExists($this->path($bucket));

        return "$bucket: ok";
    }

    public function putFile(string $bucket, string $key, string $localPath, array $options = []): void
    {
        File::ensureDirectoryExists(dirname($this->path($bucket, $key)));
        copy($localPath, $this->path($bucket, $key));
    }

    public function putContents(string $bucket, string $key, string $contents, array $options = []): void
    {
        File::ensureDirectoryExists(dirname($this->path($bucket, $key)));
        file_put_contents($this->path($bucket, $key), $contents);
    }

    public function download(string $bucket, string $key, string $localPath): void
    {
        $this->assertExists($bucket, $key);
        File::ensureDirectoryExists(dirname($localPath));
        copy($this->path($bucket, $key), $localPath);
    }

    public function readStream(string $bucket, string $key)
    {
        $this->assertExists($bucket, $key);

        return fopen($this->path($bucket, $key), 'rb');
    }

    public function copy(string $fromBucket, string $fromKey, string $toBucket, string $toKey): void
    {
        $this->assertExists($fromBucket, $fromKey);
        File::ensureDirectoryExists(dirname($this->path($toBucket, $toKey)));
        copy($this->path($fromBucket, $fromKey), $this->path($toBucket, $toKey));
    }

    public function exists(string $bucket, string $key): bool
    {
        return is_file($this->path($bucket, $key));
    }

    public function size(string $bucket, string $key): int
    {
        $this->assertExists($bucket, $key);

        return (int) filesize($this->path($bucket, $key));
    }

    public function delete(string $bucket, string $key): void
    {
        @unlink($this->path($bucket, $key));
    }

    public function deletePrefix(string $bucket, string $prefix): void
    {
        File::deleteDirectory($this->path($bucket, rtrim($prefix, '/')));
    }

    public function temporaryUrl(string $bucket, string $key, int $minutes = 120): string
    {
        return $this->path($bucket, $key);
    }

    public function uploadDirectory(string $localDir, string $bucket, string $prefix): int
    {
        $count = 0;
        $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($localDir, FilesystemIterator::SKIP_DOTS));

        foreach ($files as $file) {
            if ($file->isFile()) {
                $relative = ltrim(substr($file->getPathname(), strlen(rtrim($localDir, '/'))), '/');
                $this->putFile($bucket, trim($prefix, '/').'/'.$relative, $file->getPathname());
                $count++;
            }
        }

        return $count;
    }

    /** @return list<string> keys under a prefix */
    public function keys(string $bucket, string $prefix = ''): array
    {
        $base = $this->path($bucket);
        if (! is_dir($base)) {
            return [];
        }

        $keys = [];
        foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($base, FilesystemIterator::SKIP_DOTS)) as $file) {
            $key = ltrim(substr($file->getPathname(), strlen($base)), '/');
            if ($prefix === '' || str_starts_with($key, $prefix)) {
                $keys[] = $key;
            }
        }
        sort($keys);

        return $keys;
    }

    public function destroy(): void
    {
        File::deleteDirectory($this->root);
    }

    private function assertExists(string $bucket, string $key): void
    {
        if (! $this->exists($bucket, $key)) {
            throw new RuntimeException("Fake object $bucket/$key does not exist.");
        }
    }
}
