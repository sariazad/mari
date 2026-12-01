<?php

namespace App\Actions\Uploads;

use App\Enums\AssetState;
use App\Media\S3ObjectStore;
use App\Models\Asset;
use App\Models\AssetStateTransition;
use App\Models\Item;
use App\Pipeline\PipelineDispatcher;
use Illuminate\Support\Facades\DB;

/**
 * Registers an original that is already in the originals bucket as a new
 * asset in state "uploaded" and starts the pipeline. Shared by the tus
 * upload path, the CLI ingest and (phase 4) Zoom/HARMAN adapters.
 */
class IngestStoredOriginal
{
    public function __construct(private readonly PipelineDispatcher $pipeline) {}

    public function __invoke(
        string $assetId,
        Item $item,
        string $sourceKey,
        string $originalFilename,
        int $sizeBytes,
        ?int $userId = null,
        ?string $label = null,
    ): Asset {
        $asset = DB::transaction(function () use ($assetId, $item, $sourceKey, $originalFilename, $sizeBytes, $userId, $label): Asset {
            $position = (int) $item->assets()->max('position') + 1;

            $asset = new Asset([
                'item_id' => $item->getKey(),
                'label' => $label,
                'position' => $position,
                'source_key' => $sourceKey,
                'original_filename' => $originalFilename,
                'mime_type' => S3ObjectStore::contentType($sourceKey),
                'size_bytes' => $sizeBytes,
                'created_by' => $userId,
            ]);
            $asset->id = $assetId;
            $asset->save();

            AssetStateTransition::create([
                'asset_id' => $asset->getKey(),
                'from_state' => null,
                'to_state' => AssetState::Uploaded,
                'reason' => 'ingested',
            ]);

            return $asset;
        });

        DB::afterCommit(fn () => $this->pipeline->start($asset));

        return $asset;
    }
}
