<?php

namespace App\Jobs\Concerns;

use App\Domain\Assets\AssetStateMachine;
use App\Models\Asset;
use Throwable;

/**
 * Every pipeline job records its final failure on the asset, so the reason is
 * visible in Filament with a retry action.
 */
trait FailsAsset
{
    public function failed(?Throwable $exception): void
    {
        $asset = Asset::query()->find($this->assetId);

        if ($asset) {
            app(AssetStateMachine::class)->fail(
                $asset,
                $exception ?? __('mari.pipeline.unknown_failure'),
            );
        }
    }
}
