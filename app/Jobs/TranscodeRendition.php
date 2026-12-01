<?php

namespace App\Jobs;

use App\Enums\AssetState;
use App\Enums\RenditionState;
use App\Jobs\Concerns\FailsAsset;
use App\Media\Contracts\ObjectStore;
use App\Media\FfmpegTranscoder;
use App\Media\ProbeResult;
use App\Media\Scratch;
use App\Media\StorageKeys;
use App\Models\Asset;
use App\Models\Rendition;
use App\Pipeline\PipelineDispatcher;
use Illuminate\Bus\Batchable;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Str;
use Throwable;

/**
 * One rung of the ladder. Reads the original directly from object storage
 * (ranged HTTP), encodes on local scratch, pushes the intermediate MP4 to the
 * uploads bucket for packaging.
 */
class TranscodeRendition implements ShouldQueue
{
    use Batchable, Dispatchable, FailsAsset, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 2;

    public int $timeout;

    public bool $failOnTimeout = true;

    /** @var list<int> */
    public array $backoff = [60];

    public function __construct(public readonly string $assetId, public readonly int $renditionId)
    {
        $this->timeout = (int) config('mari.transcode.timeout_seconds', 21000);
        $this->onConnection(PipelineDispatcher::LONG_CONNECTION);
        $this->onQueue('transcode');
    }

    public function handle(FfmpegTranscoder $transcoder, ObjectStore $store): void
    {
        if ($this->batch()?->cancelled()) {
            return;
        }

        $asset = Asset::query()->find($this->assetId);
        $rendition = Rendition::query()->find($this->renditionId);

        if (! $asset || ! $rendition || $asset->state !== AssetState::Transcoding) {
            return;
        }

        if ($rendition->state === RenditionState::Done && $rendition->intermediate_key) {
            return;
        }

        $rendition->forceFill(['state' => RenditionState::Processing, 'progress' => 0, 'error' => null])->save();

        $scratch = Scratch::make('transcode-'.$rendition->height);

        try {
            $output = $scratch.'/'.$rendition->height.'.mp4';
            $probe = ProbeResult::fromFfprobe($asset->probe ?? []);

            $encoder = $transcoder->transcode(
                input: $store->temporaryUrl('originals', $asset->source_key, 60 * 8),
                output: $output,
                width: $rendition->width,
                height: $rendition->height,
                videoKbps: $rendition->video_kbps,
                probe: $probe,
                onProgress: fn (int $percent) => Rendition::query()->whereKey($rendition->getKey())->update(['progress' => $percent]),
            );

            $key = StorageKeys::intermediate($asset->getKey(), $rendition->height);
            $store->putFile('uploads', $key, $output, ['content_type' => 'video/mp4']);

            $rendition->forceFill([
                'state' => RenditionState::Done,
                'progress' => 100,
                'encoder' => $encoder,
                'intermediate_key' => $key,
            ])->save();
        } catch (Throwable $e) {
            $rendition->forceFill([
                'state' => RenditionState::Failed,
                'error' => Str::limit($e->getMessage(), 4000),
            ])->save();

            throw $e;
        } finally {
            Scratch::cleanup($scratch);
        }
    }
}
