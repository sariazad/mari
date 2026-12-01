<?php

namespace App\Console\Commands;

use App\Models\Item;
use Illuminate\Console\Command;

/**
 * Scheduled publish/expiry: items whose window opened or closed recently are
 * (re)evaluated by Scout's shouldBeSearchable().
 */
class SyncPublication extends Command
{
    protected $signature = 'mari:sync-publication {--minutes=15}';

    protected $description = 'Index items that just became live and remove items that just expired';

    public function handle(): int
    {
        $since = now()->subMinutes((int) $this->option('minutes'));

        $opened = Item::query()->whereBetween('published_at', [$since, now()])->with('collection')->get();
        $closed = Item::query()->whereBetween('expires_at', [$since, now()])->get();

        $opened->searchable();
        $closed->unsearchable();

        $this->components->info("Indexed {$opened->count()}, removed {$closed->count()}.");

        return self::SUCCESS;
    }
}
