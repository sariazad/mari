<?php

namespace Tests\Feature;

use App\Enums\AssetState;
use App\Enums\RenditionState;
use App\Jobs\EnrichAsset;
use App\Jobs\PackageCmaf;
use App\Jobs\ProbeAsset;
use App\Jobs\TranscodeRendition;
use App\Media\Contracts\MediaProber;
use App\Models\Asset;
use App\Pipeline\PipelineDispatcher;
use Illuminate\Bus\PendingBatch;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Bus;
use Tests\Fakes\FakeProber;
use Tests\TestCase;

class PipelineTest extends TestCase
{
    use RefreshDatabase;

    private function uploadedAsset(string $contents = 'original-bytes'): Asset
    {
        $asset = Asset::factory()->create();
        $this->store->putContents('originals', $asset->source_key, $contents);

        return $asset;
    }

    public function test_probe_records_metadata_hash_and_an_sd_ladder_then_dispatches_the_graph(): void
    {
        Bus::fake();
        $this->app->instance(MediaProber::class, FakeProber::palTape());
        $asset = $this->uploadedAsset('original-bytes');

        $this->app->call([new ProbeAsset($asset->id), 'handle']);

        $asset->refresh();
        $this->assertSame(AssetState::Transcoding, $asset->state);
        $this->assertSame(hash('sha256', 'original-bytes'), $asset->sha256);
        $this->assertSame(720, $asset->width);
        $this->assertSame(576, $asset->height);
        $this->assertTrue($asset->is_interlaced);
        $this->assertEqualsWithDelta(90.0, $asset->duration_seconds, 0.001);

        // SD tape: no 720p/1080p upscales, widths follow 4:3.
        $this->assertSame([240, 360, 480], $asset->renditions->pluck('height')->all());
        $this->assertSame([320, 480, 640], $asset->renditions->pluck('width')->all());
        $this->assertTrue($asset->renditions->every(fn ($r) => $r->state === RenditionState::Pending));

        // 240/360 first → preview package → 480 → final package → enrich.
        Bus::assertChained([
            Bus::chainedBatch(fn (PendingBatch $batch) => $batch->jobs->count() === 2
                && $batch->jobs->every(fn ($job) => $job instanceof TranscodeRendition)
                && $batch->queue() === 'transcode'),
            PackageCmaf::class,
            Bus::chainedBatch(fn (PendingBatch $batch) => $batch->jobs->count() === 1),
            PackageCmaf::class,
            EnrichAsset::class,
        ]);
    }

    public function test_probe_is_idempotent_for_assets_already_past_probing(): void
    {
        Bus::fake();
        $prober = FakeProber::palTape();
        $this->app->instance(MediaProber::class, $prober);
        $asset = $this->uploadedAsset();
        $asset->forceFill(['state' => AssetState::Packaging])->save();

        $this->app->call([new ProbeAsset($asset->id), 'handle']);

        $this->assertSame(AssetState::Packaging, $asset->fresh()->state);
        $this->assertSame([], $prober->probed);
        Bus::assertNothingDispatched();
    }

    public function test_failing_job_moves_the_asset_to_failed_with_the_reason(): void
    {
        $asset = $this->uploadedAsset();
        $asset->forceFill(['state' => AssetState::Transcoding])->save();

        (new PackageCmaf($asset->id))->failed(new \RuntimeException('packager exited with code 1'));

        $fresh = $asset->fresh();
        $this->assertSame(AssetState::Failed, $fresh->state);
        $this->assertStringContainsString('packager exited with code 1', $fresh->failure_reason);
    }

    public function test_retry_resets_derived_data_and_starts_again(): void
    {
        Bus::fake();
        $asset = $this->uploadedAsset();
        $asset->forceFill(['state' => AssetState::Failed, 'failure_reason' => 'boom'])->save();
        $asset->renditions()->create(['height' => 240, 'width' => 320, 'video_kbps' => 400]);
        $this->store->putContents('uploads', 'work/'.$asset->id.'/240.mp4', 'partial');

        app(PipelineDispatcher::class)->retry($asset);

        $fresh = $asset->fresh();
        $this->assertSame(AssetState::Uploaded, $fresh->state);
        $this->assertSame(0, $fresh->renditions()->count());
        $this->assertFalse($this->store->exists('uploads', 'work/'.$asset->id.'/240.mp4'));
        Bus::assertDispatched(ProbeAsset::class, fn ($job) => $job->assetId === $asset->id);
    }
}
