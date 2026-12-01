<?php

namespace App\Pipeline;

use App\Domain\Assets\AssetStateMachine;
use App\Enums\AssetState;
use App\Jobs\EnrichAsset;
use App\Jobs\PackageCmaf;
use App\Jobs\ProbeAsset;
use App\Jobs\TranscodeRendition;
use App\Media\Contracts\ObjectStore;
use App\Media\StorageKeys;
use App\Models\Asset;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Builds the processing graph for an asset:
 *
 *   ProbeAsset (ingest)
 *     └─ chain (transcode queue)
 *          batch[240p, 360p]        ← small renditions first
 *          PackageCmaf(preview)     ← playable within minutes
 *          batch[480p, 720p, 1080p]
 *          PackageCmaf(final)
 *          EnrichAsset (ai queue)   ← poster, sprite; transcripts in phase 3
 */
class PipelineDispatcher
{
    public const LONG_CONNECTION = 'redis-long';

    public function __construct(
        private readonly AssetStateMachine $states,
        private readonly ObjectStore $store,
    ) {}

    public function start(Asset $asset): void
    {
        ProbeAsset::dispatch($asset->getKey());
    }

    /**
     * Called by ProbeAsset once renditions rows exist and the asset is in
     * "transcoding".
     */
    public function dispatchTranscodeGraph(Asset $asset): void
    {
        $assetId = $asset->getKey();
        $previewMax = (int) config('mari.transcode.preview_max_height', 360);

        $renditions = $asset->renditions()->get();
        $low = $renditions->filter(fn ($r) => $r->height <= $previewMax);
        $high = $renditions->filter(fn ($r) => $r->height > $previewMax);

        $jobs = fn ($set) => $set->map(fn ($r) => new TranscodeRendition($assetId, $r->getKey()))->values()->all();

        $steps = [];

        if ($low->isNotEmpty() && $high->isNotEmpty()) {
            $steps[] = $this->batch("asset {$assetId} preview", $jobs($low));
            $steps[] = new PackageCmaf($assetId, preview: true);
            $steps[] = $this->batch("asset {$assetId} ladder", $jobs($high));
        } else {
            $steps[] = $this->batch("asset {$assetId} ladder", $jobs($renditions));
        }

        $steps[] = new PackageCmaf($assetId, preview: false);
        $steps[] = new EnrichAsset($assetId);

        Bus::chain($steps)
            ->onConnection(self::LONG_CONNECTION)
            ->onQueue('transcode')
            ->catch(function (Throwable $e) use ($assetId): void {
                $asset = Asset::query()->find($assetId);
                if ($asset) {
                    app(AssetStateMachine::class)->fail($asset, $e);
                }
            })
            ->dispatch();
    }

    /**
     * Retry a failed asset from the start: failed → uploaded → (probe …).
     */
    public function retry(Asset $asset): void
    {
        DB::transaction(function () use ($asset): void {
            $this->states->transition($asset, AssetState::Uploaded, __('mari.pipeline.retry_requested'));

            $asset->renditions()->delete();
            $asset->thumbnails()->delete();
            $asset->sprite()->delete();
        });

        $this->store->deletePrefix('uploads', StorageKeys::workPrefix($asset->getKey()));

        $this->start($asset);
    }

    /** @param list<object> $jobs */
    private function batch(string $name, array $jobs)
    {
        return Bus::batch($jobs)
            ->name($name)
            ->onConnection(self::LONG_CONNECTION)
            ->onQueue('transcode');
    }
}
