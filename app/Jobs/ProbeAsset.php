<?php

namespace App\Jobs;

use App\Domain\Assets\AssetStateMachine;
use App\Enums\AssetState;
use App\Jobs\Concerns\FailsAsset;
use App\Media\Contracts\MediaProber;
use App\Media\Contracts\ObjectStore;
use App\Media\Exceptions\MediaCommandFailed;
use App\Media\RenditionLadder;
use App\Models\Asset;
use App\Pipeline\PipelineDispatcher;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldBeUnique;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;

/**
 * uploaded → probing → transcoding
 *
 * ffprobe (read straight from object storage), SHA-256 of the original,
 * technical metadata, then the rendition ladder (never above source height).
 */
class ProbeAsset implements ShouldBeUnique, ShouldQueue
{
    use Dispatchable, FailsAsset, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    public int $timeout = 7200;

    public bool $failOnTimeout = true;

    /** @var list<int> */
    public array $backoff = [30, 120];

    public int $uniqueFor = 7200;

    public function __construct(public readonly string $assetId)
    {
        $this->onConnection(PipelineDispatcher::LONG_CONNECTION);
        $this->onQueue('ingest');
    }

    public function uniqueId(): string
    {
        return $this->assetId;
    }

    public function handle(
        AssetStateMachine $states,
        MediaProber $prober,
        ObjectStore $store,
        PipelineDispatcher $pipeline,
    ): void {
        $asset = Asset::query()->find($this->assetId);
        if (! $asset) {
            return;
        }

        // A retried delivery of this job resumes from "probing".
        if ($asset->state === AssetState::Uploaded) {
            $states->transition($asset, AssetState::Probing);
        } elseif ($asset->state !== AssetState::Probing) {
            return;
        }

        $probe = $prober->probe($store->temporaryUrl('originals', $asset->source_key, 180));

        if (! $probe->hasVideo) {
            throw new MediaCommandFailed(__('mari.pipeline.no_video_stream'));
        }
        if ($probe->duration <= 0) {
            throw new MediaCommandFailed(__('mari.pipeline.no_duration'));
        }

        $sha256 = $this->hashObject($store, $asset->source_key);
        $ladder = RenditionLadder::fromConfig()->for($probe->height, $probe->displayAspect);

        DB::transaction(function () use ($asset, $probe, $sha256, $ladder): void {
            $asset->forceFill([
                'probe' => $probe->raw,
                'sha256' => $sha256,
                'duration_seconds' => $probe->duration,
                'width' => $probe->width,
                'height' => $probe->height,
                'display_aspect' => $probe->displayAspect,
                'frame_rate' => $probe->frameRate,
                'is_interlaced' => $probe->interlaced,
                'has_video' => $probe->hasVideo,
                'has_audio' => $probe->hasAudio,
            ])->save();

            $asset->renditions()->delete();

            foreach ($ladder as $rung) {
                $asset->renditions()->create([
                    'height' => $rung['height'],
                    'width' => $rung['width'],
                    'video_kbps' => $rung['video_kbps'],
                    'audio_kbps' => $probe->hasAudio ? (int) config('mari.transcode.audio_bitrate_kbps') : 0,
                ]);
            }
        });

        $states->transition($asset, AssetState::Transcoding, sprintf(
            '%dx%d, %.1fs, %s',
            $probe->width,
            $probe->height,
            $probe->duration,
            implode('/', array_map(fn ($r) => $r['height'].'p', $ladder)),
        ));

        $pipeline->dispatchTranscodeGraph($asset->fresh());
    }

    private function hashObject(ObjectStore $store, string $key): string
    {
        $stream = $store->readStream('originals', $key);
        $context = hash_init('sha256');

        try {
            while (! feof($stream)) {
                $chunk = fread($stream, 8 * 1024 * 1024);
                if ($chunk === false) {
                    break;
                }
                hash_update($context, $chunk);
            }
        } finally {
            fclose($stream);
        }

        return hash_final($context);
    }
}
