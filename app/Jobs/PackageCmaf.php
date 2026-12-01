<?php

namespace App\Jobs;

use App\Domain\Assets\AssetStateMachine;
use App\Enums\AssetState;
use App\Enums\RenditionState;
use App\Jobs\Concerns\FailsAsset;
use App\Media\CmafPackager;
use App\Media\Contracts\ObjectStore;
use App\Media\Exceptions\MediaCommandFailed;
use App\Media\Scratch;
use App\Media\StorageKeys;
use App\Models\Asset;
use App\Pipeline\PipelineDispatcher;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

/**
 * preview: packages the small renditions while the asset is still
 *          "transcoding" and marks it playable.
 * final:   transcoding → packaging; packages the full ladder, overwriting the
 *          preview manifests, then removes intermediates (keeping the lowest
 *          for sprite generation in EnrichAsset).
 */
class PackageCmaf implements ShouldQueue
{
    use Dispatchable, FailsAsset, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 2;

    public int $timeout = 7200;

    public bool $failOnTimeout = true;

    /** @var list<int> */
    public array $backoff = [60];

    public function __construct(public readonly string $assetId, public readonly bool $preview = false)
    {
        $this->onConnection(PipelineDispatcher::LONG_CONNECTION);
        $this->onQueue('transcode');
    }

    public function handle(AssetStateMachine $states, CmafPackager $packager, ObjectStore $store): void
    {
        $asset = Asset::query()->find($this->assetId);
        if (! $asset) {
            return;
        }

        if ($this->preview) {
            if ($asset->state !== AssetState::Transcoding) {
                return;
            }
        } elseif ($asset->state === AssetState::Transcoding) {
            $states->transition($asset, AssetState::Packaging);
        } elseif ($asset->state !== AssetState::Packaging) {
            return;
        }

        $previewMax = (int) config('mari.transcode.preview_max_height', 360);

        $renditions = $asset->renditions()
            ->where('state', RenditionState::Done->value)
            ->whereNotNull('intermediate_key')
            ->when($this->preview, fn ($q) => $q->where('height', '<=', $previewMax))
            ->orderBy('height')
            ->get();

        if ($renditions->isEmpty()) {
            throw new MediaCommandFailed(__('mari.pipeline.no_renditions'));
        }

        if (! $this->preview && $renditions->count() !== $asset->renditions()->count()) {
            throw new MediaCommandFailed(__('mari.pipeline.renditions_incomplete'));
        }

        $scratch = Scratch::make('package');

        try {
            $inputs = [];
            foreach ($renditions as $rendition) {
                $local = $scratch.'/in/'.$rendition->height.'.mp4';
                $store->download('uploads', $rendition->intermediate_key, $local);
                $inputs[$rendition->height] = $local;
            }

            // Audio comes from the highest rendition (all carry the same AAC track).
            $audio = $asset->has_audio ? end($inputs) : null;

            $out = $scratch.'/out';
            mkdir($out, 0775, true);
            $packager->package($inputs, $audio ?: null, $out);

            $store->uploadDirectory($out, 'renditions', StorageKeys::cmafPrefix($asset->getKey()));

            $asset->forceFill([
                'hls_manifest' => 'cmaf/'.CmafPackager::HLS_MASTER,
                'dash_manifest' => 'cmaf/'.CmafPackager::DASH_MANIFEST,
                'playable_at' => $asset->playable_at ?? now(),
            ])->save();

            if (! $this->preview) {
                $lowest = $renditions->first();
                foreach ($renditions as $rendition) {
                    if ($rendition->isNot($lowest)) {
                        $store->delete('uploads', $rendition->intermediate_key);
                        $rendition->forceFill(['intermediate_key' => null])->save();
                    }
                }
            }
        } finally {
            Scratch::cleanup($scratch);
        }
    }
}
