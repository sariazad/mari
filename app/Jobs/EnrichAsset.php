<?php

namespace App\Jobs;

use App\Domain\Assets\AssetStateMachine;
use App\Enums\AssetState;
use App\Jobs\Concerns\FailsAsset;
use App\Media\Contracts\ObjectStore;
use App\Media\Scratch;
use App\Media\StorageKeys;
use App\Media\ThumbnailGenerator;
use App\Models\Asset;
use App\Pipeline\PipelineDispatcher;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;

/**
 * packaging → enriching → ready
 *
 * Phase 1 enrichment: poster candidates (the most detailed frame wins — avoids
 * black/fade frames) and a seek-preview sprite with its WebVTT index.
 * Phase 3 adds Arabic transcription, summaries and suggested chapters/tags
 * here, as editor-approved suggestions.
 */
class EnrichAsset implements ShouldQueue
{
    use Dispatchable, FailsAsset, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 2;

    public int $timeout = 7200;

    public bool $failOnTimeout = true;

    /** @var list<int> */
    public array $backoff = [60];

    public function __construct(public readonly string $assetId)
    {
        $this->onConnection(PipelineDispatcher::LONG_CONNECTION);
        $this->onQueue('ai');
    }

    public function handle(AssetStateMachine $states, ThumbnailGenerator $thumbs, ObjectStore $store): void
    {
        $asset = Asset::query()->find($this->assetId);
        if (! $asset) {
            return;
        }

        if ($asset->state === AssetState::Packaging) {
            $states->transition($asset, AssetState::Enriching);
        } elseif ($asset->state !== AssetState::Enriching) {
            return;
        }

        $config = config('mari.thumbnails');
        $duration = (float) $asset->duration_seconds;
        $scratch = Scratch::make('enrich');

        try {
            $original = $store->temporaryUrl('originals', $asset->source_key, 120);

            // --- Poster candidates ----------------------------------------
            $candidates = [];
            foreach ([0.1, 0.3, 0.5] as $i => $fraction) {
                $at = round($duration * $fraction, 3);
                $file = $scratch."/poster-{$i}.jpg";
                $thumbs->frame($original, $at, $file, (int) $config['poster_width']);
                if (is_file($file) && filesize($file) > 0) {
                    $candidates[] = ['file' => $file, 'at' => $at, 'name' => "poster-{$i}.jpg"];
                }
            }

            // --- Sprite (from the smallest intermediate: fast to decode) ----
            $lowest = $asset->renditions()->whereNotNull('intermediate_key')->orderBy('height')->first();
            $spriteSource = $lowest
                ? $store->temporaryUrl('uploads', $lowest->intermediate_key, 120)
                : $original;

            $interval = (int) $config['sprite_interval_seconds'];
            $layout = $thumbs->sprite(
                $spriteSource,
                $duration,
                $scratch.'/sprite.jpg',
                $interval,
                (int) $config['sprite_columns'],
                (int) $config['tile_width'],
                (int) $config['tile_height'],
            );
            file_put_contents($scratch.'/sprite.vtt', $thumbs->spriteVtt(
                'sprite.jpg',
                $duration,
                $interval,
                $layout['count'],
                $layout['columns'],
                (int) $config['tile_width'],
                (int) $config['tile_height'],
            ));

            // --- Upload ------------------------------------------------------
            $prefix = StorageKeys::thumbsPrefix($asset->getKey());
            foreach ($candidates as $candidate) {
                $store->putFile('renditions', $prefix.'/'.$candidate['name'], $candidate['file']);
            }
            $store->putFile('renditions', $prefix.'/sprite.jpg', $scratch.'/sprite.jpg');
            $store->putFile('renditions', $prefix.'/sprite.vtt', $scratch.'/sprite.vtt');

            usort($candidates, fn ($a, $b) => filesize($b['file']) <=> filesize($a['file']));
            $poster = $candidates[0] ?? null;

            DB::transaction(function () use ($asset, $candidates, $poster, $layout, $interval, $config): void {
                $asset->thumbnails()->delete();

                foreach ($candidates as $candidate) {
                    [$w, $h] = getimagesize($candidate['file']) ?: [0, 0];
                    $asset->thumbnails()->create([
                        'path' => 'thumbs/'.$candidate['name'],
                        'at_seconds' => $candidate['at'],
                        'width' => $w,
                        'height' => $h,
                        'is_poster' => $poster && $candidate['name'] === $poster['name'],
                    ]);
                }

                $asset->sprite()->updateOrCreate([], [
                    'image_path' => 'thumbs/sprite.jpg',
                    'vtt_path' => 'thumbs/sprite.vtt',
                    'interval_seconds' => $interval,
                    'columns' => $layout['columns'],
                    'rows' => $layout['rows'],
                    'tile_width' => (int) $config['tile_width'],
                    'tile_height' => (int) $config['tile_height'],
                ]);

                $asset->forceFill(['poster_path' => $poster ? 'thumbs/'.$poster['name'] : null])->save();
            });

            // Intermediates are no longer needed.
            $store->deletePrefix('uploads', StorageKeys::workPrefix($asset->getKey()));
            $asset->renditions()->update(['intermediate_key' => null]);
        } finally {
            Scratch::cleanup($scratch);
        }

        $states->transition($asset, AssetState::Ready);
    }
}
