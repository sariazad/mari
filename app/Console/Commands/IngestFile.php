<?php

namespace App\Console\Commands;

use App\Actions\Uploads\IngestLocalFile;
use App\Models\Item;
use Illuminate\Console\Command;
use Throwable;

/**
 * Server-side ingest, e.g. HARMAN Media Suite exports dropped on a share:
 *   php artisan mari:ingest /mnt/harman/2026-11-30-call.mp4 --item=01J...
 */
class IngestFile extends Command
{
    protected $signature = 'mari:ingest {path : File readable by this container} {--item= : Item ULID} {--label= : e.g. "Tape A"}';

    protected $description = 'Copy a local video file into the archive and start processing';

    public function handle(IngestLocalFile $ingest): int
    {
        $item = Item::query()->find((string) $this->option('item'));

        if (! $item) {
            $this->components->error('Item not found. Pass --item=<ULID>.');

            return self::FAILURE;
        }

        try {
            $asset = $ingest((string) $this->argument('path'), $item, $this->option('label') ?: null);
        } catch (Throwable $e) {
            $this->components->error($e->getMessage());

            return self::FAILURE;
        }

        $this->components->info("Asset {$asset->getKey()} created — processing started.");

        return self::SUCCESS;
    }
}
