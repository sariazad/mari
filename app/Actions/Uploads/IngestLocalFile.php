<?php

namespace App\Actions\Uploads;

use App\Media\Contracts\ObjectStore;
use App\Media\StorageKeys;
use App\Models\Asset;
use App\Models\Item;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Server-side ingest of a file readable by the worker (watched folders,
 * HARMAN exports, CLI, demo video). The file is copied into the originals
 * bucket under a fresh ULID; the source file is left untouched.
 */
class IngestLocalFile
{
    public function __construct(
        private readonly ObjectStore $store,
        private readonly IngestStoredOriginal $ingest,
    ) {}

    public function __invoke(string $path, Item $item, ?string $label = null, ?int $userId = null): Asset
    {
        if (! is_file($path) || ! is_readable($path)) {
            throw new RuntimeException("File not readable: {$path}");
        }

        $filename = basename($path);
        $assetId = strtolower((string) Str::ulid());
        $key = StorageKeys::original($assetId, StorageKeys::extensionFromFilename($filename));

        $this->store->putFile('originals', $key, $path);

        return ($this->ingest)(
            assetId: $assetId,
            item: $item,
            sourceKey: $key,
            originalFilename: $filename,
            sizeBytes: (int) filesize($path),
            userId: $userId,
            label: $label,
        );
    }
}
