<?php

namespace App\Listeners;

use App\Enums\AssetState;
use App\Events\AssetStateChanged;
use App\Models\Asset;

/**
 * When an asset becomes ready the item gains a poster/duration, so its search
 * document is refreshed (Scout queues the actual indexing).
 */
class RefreshItemSearchIndex
{
    public function handle(AssetStateChanged $event): void
    {
        if ($event->to !== AssetState::Ready) {
            return;
        }

        $item = Asset::query()->find($event->assetId)?->item;

        $item?->searchable();
    }
}
