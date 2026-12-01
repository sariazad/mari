<?php

namespace Tests\Feature;

use App\Domain\Assets\AssetStateMachine;
use App\Enums\AssetState;
use App\Events\AssetStateChanged;
use App\Exceptions\InvalidAssetTransition;
use App\Models\Asset;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Event;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class AssetStateMachineTest extends TestCase
{
    use RefreshDatabase;

    private function machine(): AssetStateMachine
    {
        return app(AssetStateMachine::class);
    }

    public function test_happy_path_walks_every_state_and_records_history(): void
    {
        Event::fake([AssetStateChanged::class]);
        $asset = Asset::factory()->create();

        foreach ([AssetState::Probing, AssetState::Transcoding, AssetState::Packaging, AssetState::Enriching, AssetState::Ready] as $state) {
            $this->machine()->transition($asset, $state);
            $this->assertSame($state, $asset->state);
        }

        $this->assertNotNull($asset->fresh()->ready_at);
        $this->assertSame(
            ['probing', 'transcoding', 'packaging', 'enriching', 'ready'],
            $asset->transitions()->pluck('to_state')->map->value->all(),
        );
        Event::assertDispatchedTimes(AssetStateChanged::class, 5);
        Event::assertDispatched(AssetStateChanged::class, fn ($e) => $e->from === AssetState::Enriching && $e->to === AssetState::Ready);
    }

    public static function illegalTransitions(): array
    {
        return [
            'skip probing' => [AssetState::Uploaded, AssetState::Transcoding],
            'skip packaging' => [AssetState::Transcoding, AssetState::Enriching],
            'backwards' => [AssetState::Packaging, AssetState::Probing],
            'ready is terminal' => [AssetState::Ready, AssetState::Failed],
            'failed only retries' => [AssetState::Failed, AssetState::Ready],
        ];
    }

    #[DataProvider('illegalTransitions')]
    public function test_illegal_transitions_are_rejected(AssetState $from, AssetState $to): void
    {
        $asset = Asset::factory()->create();
        $asset->forceFill(['state' => $from])->save();

        $this->expectException(InvalidAssetTransition::class);

        try {
            $this->machine()->transition($asset, $to);
        } finally {
            $this->assertSame($from, $asset->fresh()->state);
            $this->assertSame(0, $asset->transitions()->count());
        }
    }

    public function test_fail_records_reason_from_any_in_flight_state(): void
    {
        $asset = Asset::factory()->create();
        $asset->forceFill(['state' => AssetState::Transcoding])->save();

        $this->machine()->fail($asset, new \RuntimeException('ffmpeg exited with code 1: Invalid data'));

        $fresh = $asset->fresh();
        $this->assertSame(AssetState::Failed, $fresh->state);
        $this->assertStringContainsString('Invalid data', $fresh->failure_reason);
    }

    public function test_fail_is_idempotent_and_never_downgrades_ready(): void
    {
        $failed = Asset::factory()->create();
        $failed->forceFill(['state' => AssetState::Failed, 'failure_reason' => 'first'])->save();
        $this->machine()->fail($failed, 'second');
        $this->assertSame('second', $failed->fresh()->failure_reason);
        $this->assertSame(0, $failed->transitions()->count());

        $ready = Asset::factory()->create();
        $ready->forceFill(['state' => AssetState::Ready])->save();
        $this->machine()->fail($ready, 'late failure from a duplicate job');
        $this->assertSame(AssetState::Ready, $ready->fresh()->state);
    }

    public function test_retry_clears_the_failure_and_counts_attempts(): void
    {
        $asset = Asset::factory()->create();
        $asset->forceFill(['state' => AssetState::Failed, 'failure_reason' => 'boom'])->save();

        $this->machine()->transition($asset, AssetState::Uploaded);

        $fresh = $asset->fresh();
        $this->assertSame(AssetState::Uploaded, $fresh->state);
        $this->assertNull($fresh->failure_reason);
        $this->assertSame(1, $fresh->attempts);
    }

    public function test_advance_from_ignores_stale_jobs(): void
    {
        $asset = Asset::factory()->create();
        $asset->forceFill(['state' => AssetState::Packaging])->save();

        $this->assertFalse($this->machine()->advanceFrom($asset, AssetState::Transcoding, AssetState::Packaging));
        $this->assertTrue($this->machine()->advanceFrom($asset, AssetState::Packaging, AssetState::Enriching));
        $this->assertSame(AssetState::Enriching, $asset->fresh()->state);
    }

    public function test_state_cannot_be_mass_assigned(): void
    {
        $asset = Asset::factory()->create();
        $asset->fill(['state' => 'ready'])->save();

        $this->assertSame(AssetState::Uploaded, $asset->fresh()->state);
    }
}
