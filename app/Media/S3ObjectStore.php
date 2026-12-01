<?php

namespace App\Media;

use App\Media\Contracts\ObjectStore;
use Aws\S3\Exception\S3Exception;
use Aws\S3\ObjectCopier;
use Aws\S3\ObjectUploader;
use Aws\S3\S3Client;
use FilesystemIterator;
use InvalidArgumentException;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use RuntimeException;

class S3ObjectStore implements ObjectStore
{
    private ?S3Client $client = null;

    /** @param array<string, mixed> $config config('mari.storage') */
    public function __construct(private readonly array $config) {}

    public function client(): S3Client
    {
        return $this->client ??= new S3Client([
            'version' => 'latest',
            'region' => $this->config['region'],
            'endpoint' => $this->config['endpoint'],
            'use_path_style_endpoint' => true,
            'credentials' => [
                'key' => (string) $this->config['key'],
                'secret' => (string) $this->config['secret'],
            ],
            'http' => ['connect_timeout' => 10],
        ]);
    }

    public function bucketName(string $bucket): string
    {
        $name = $this->config['buckets'][$bucket] ?? null;

        if (! $name) {
            throw new InvalidArgumentException("Unknown logical bucket [$bucket].");
        }

        return $name;
    }

    public function ensureBucket(string $bucket, bool $objectLock = false): string
    {
        $name = $this->bucketName($bucket);

        if ($this->client()->doesBucketExistV2($name, false)) {
            return "$bucket ($name): exists";
        }

        $args = ['Bucket' => $name];
        if ($objectLock) {
            $args['ObjectLockEnabledForBucket'] = true;
        }

        $this->client()->createBucket($args);
        $this->client()->waitUntil('BucketExists', ['Bucket' => $name]);

        if ($objectLock) {
            $lock = $this->config['object_lock'];
            $this->client()->putObjectLockConfiguration([
                'Bucket' => $name,
                'ObjectLockConfiguration' => [
                    'ObjectLockEnabled' => 'Enabled',
                    'Rule' => [
                        'DefaultRetention' => [
                            'Mode' => strtoupper($lock['mode']),
                            'Days' => (int) $lock['days'],
                        ],
                    ],
                ],
            ]);

            return "$bucket ($name): created with object lock ({$lock['mode']}, {$lock['days']} days)";
        }

        return "$bucket ($name): created";
    }

    public function putFile(string $bucket, string $key, string $localPath, array $options = []): void
    {
        $handle = fopen($localPath, 'rb');
        if ($handle === false) {
            throw new RuntimeException("Cannot open $localPath for upload.");
        }

        try {
            $params = array_filter([
                'ContentType' => $options['content_type'] ?? self::contentType($key),
                'CacheControl' => $options['cache_control'] ?? self::cacheControl($key),
            ]);

            (new ObjectUploader($this->client(), $this->bucketName($bucket), $key, $handle, 'private', [
                'params' => $params,
                'part_size' => 64 * 1024 * 1024,
                'concurrency' => 4,
            ]))->upload();
        } finally {
            if (is_resource($handle)) {
                fclose($handle);
            }
        }
    }

    public function putContents(string $bucket, string $key, string $contents, array $options = []): void
    {
        $this->client()->putObject(array_filter([
            'Bucket' => $this->bucketName($bucket),
            'Key' => $key,
            'Body' => $contents,
            'ContentType' => $options['content_type'] ?? self::contentType($key),
            'CacheControl' => $options['cache_control'] ?? self::cacheControl($key),
        ], fn ($v) => $v !== null));
    }

    public function download(string $bucket, string $key, string $localPath): void
    {
        $dir = dirname($localPath);
        if (! is_dir($dir)) {
            mkdir($dir, 0775, true);
        }

        $this->client()->getObject([
            'Bucket' => $this->bucketName($bucket),
            'Key' => $key,
            'SaveAs' => $localPath,
        ]);
    }

    public function readStream(string $bucket, string $key)
    {
        $result = $this->client()->getObject([
            'Bucket' => $this->bucketName($bucket),
            'Key' => $key,
            '@http' => ['stream' => true],
        ]);

        return $result['Body']->detach();
    }

    public function copy(string $fromBucket, string $fromKey, string $toBucket, string $toKey): void
    {
        // ObjectCopier switches to multipart copy above 5 GB automatically.
        (new ObjectCopier(
            $this->client(),
            ['Bucket' => $this->bucketName($fromBucket), 'Key' => $fromKey],
            ['Bucket' => $this->bucketName($toBucket), 'Key' => $toKey],
            'private',
            ['part_size' => 512 * 1024 * 1024],
        ))->copy();
    }

    public function exists(string $bucket, string $key): bool
    {
        return $this->client()->doesObjectExistV2($this->bucketName($bucket), $key);
    }

    public function size(string $bucket, string $key): int
    {
        $head = $this->client()->headObject(['Bucket' => $this->bucketName($bucket), 'Key' => $key]);

        return (int) $head['ContentLength'];
    }

    public function delete(string $bucket, string $key): void
    {
        try {
            $this->client()->deleteObject(['Bucket' => $this->bucketName($bucket), 'Key' => $key]);
        } catch (S3Exception $e) {
            if ($e->getStatusCode() !== 404) {
                throw $e;
            }
        }
    }

    public function deletePrefix(string $bucket, string $prefix): void
    {
        $prefix = rtrim($prefix, '/').'/';
        if ($prefix === '/') {
            throw new InvalidArgumentException('Refusing to delete an empty prefix.');
        }

        $name = $this->bucketName($bucket);
        $token = null;

        do {
            $page = $this->client()->listObjectsV2(array_filter([
                'Bucket' => $name,
                'Prefix' => $prefix,
                'ContinuationToken' => $token,
            ]));

            $objects = array_map(fn ($o) => ['Key' => $o['Key']], $page['Contents'] ?? []);

            if ($objects !== []) {
                $this->client()->deleteObjects([
                    'Bucket' => $name,
                    'Delete' => ['Objects' => $objects, 'Quiet' => true],
                ]);
            }

            $token = $page['IsTruncated'] ? $page['NextContinuationToken'] : null;
        } while ($token);
    }

    public function temporaryUrl(string $bucket, string $key, int $minutes = 120): string
    {
        $command = $this->client()->getCommand('GetObject', [
            'Bucket' => $this->bucketName($bucket),
            'Key' => $key,
        ]);

        return (string) $this->client()->createPresignedRequest($command, "+{$minutes} minutes")->getUri();
    }

    public function uploadDirectory(string $localDir, string $bucket, string $prefix): int
    {
        $localDir = rtrim($localDir, '/');
        $prefix = trim($prefix, '/');
        $count = 0;

        $files = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator($localDir, FilesystemIterator::SKIP_DOTS)
        );

        // Upload segments first and manifests last, so a player that reads a
        // fresh manifest never references a segment that is not there yet.
        $ordered = [];
        foreach ($files as $file) {
            if ($file->isFile()) {
                $ordered[] = $file->getPathname();
            }
        }
        usort($ordered, fn ($a, $b) => self::isManifest($a) <=> self::isManifest($b));

        foreach ($ordered as $path) {
            $relative = ltrim(substr($path, strlen($localDir)), '/');
            $this->putFile($bucket, $prefix.'/'.$relative, $path);
            $count++;
        }

        return $count;
    }

    public static function isManifest(string $path): bool
    {
        return (bool) preg_match('/\.(m3u8|mpd)$/i', $path);
    }

    public static function contentType(string $key): string
    {
        return match (strtolower(pathinfo($key, PATHINFO_EXTENSION))) {
            'm3u8' => 'application/vnd.apple.mpegurl',
            'mpd' => 'application/dash+xml',
            'm4s' => 'video/iso.segment',
            'mp4', 'm4v' => 'video/mp4',
            'm4a' => 'audio/mp4',
            'vtt' => 'text/vtt; charset=utf-8',
            'jpg', 'jpeg' => 'image/jpeg',
            'png' => 'image/png',
            'webp' => 'image/webp',
            'json' => 'application/json',
            'mov' => 'video/quicktime',
            'mkv' => 'video/x-matroska',
            'mxf' => 'application/mxf',
            default => 'application/octet-stream',
        };
    }

    public static function cacheControl(string $key): ?string
    {
        return match (strtolower(pathinfo($key, PATHINFO_EXTENSION))) {
            'm3u8', 'mpd', 'vtt' => 'no-cache',
            'm4s', 'mp4', 'jpg', 'jpeg', 'png', 'webp' => 'public, max-age=31536000, immutable',
            default => null,
        };
    }
}
