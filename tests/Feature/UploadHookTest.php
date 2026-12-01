<?php

namespace Tests\Feature;

use App\Actions\Uploads\IssueUploadTicket;
use App\Enums\AssetState;
use App\Jobs\ProbeAsset;
use App\Models\Asset;
use App\Models\Item;
use App\Models\UploadTicket;
use App\Models\User;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Queue;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

class UploadHookTest extends TestCase
{
    use RefreshDatabase;

    private function hook(array $payload, string $token = 'test-internal-token')
    {
        return $this->postJson('/internal/tus-hooks', $payload, ['X-Mari-Internal' => $token]);
    }

    private function ticket(?User $user = null, string $filename = 'Tape A.MOV'): array
    {
        $user ??= User::factory()->archivist()->create();
        $item = Item::factory()->create();
        $token = app(IssueUploadTicket::class)($item, $user, $filename, 5_000_000, 'Tape A');

        return [$token, $item, UploadTicket::query()->latest('id')->first()];
    }

    public function test_hook_endpoint_requires_the_internal_token(): void
    {
        $this->postJson('/internal/tus-hooks', ['Type' => 'pre-create'])->assertNotFound();
        $this->hook(['Type' => 'pre-create'], 'wrong')->assertNotFound();
    }

    public function test_members_cannot_get_upload_tickets(): void
    {
        $this->expectException(AuthorizationException::class);

        app(IssueUploadTicket::class)(Item::factory()->create(), User::factory()->create(), 'a.mp4', 100);
    }

    public function test_disallowed_file_types_are_refused_at_ticket_time(): void
    {
        $this->expectException(ValidationException::class);

        $this->ticket(filename: 'payload.php');
    }

    public function test_pre_create_rejects_unknown_tickets(): void
    {
        $this->hook([
            'Type' => 'pre-create',
            'Event' => ['Upload' => ['Size' => 100, 'MetaData' => ['ticket' => str_repeat('x', 48), 'filename' => 'a.mp4']]],
        ])->assertOk()->assertJsonPath('RejectUpload', true)->assertJsonPath('HTTPResponse.StatusCode', 403);
    }

    public function test_pre_create_forces_the_upload_id_to_the_preallocated_ulid(): void
    {
        [$token, , $ticket] = $this->ticket();

        $this->hook([
            'Type' => 'pre-create',
            'Event' => ['Upload' => ['Size' => 5_000_000, 'MetaData' => ['ticket' => $token, 'filename' => '../../etc/passwd.mov']]],
        ])->assertOk()->assertJsonPath('ChangeFileInfo.ID', $ticket->asset_id);

        $this->assertNotNull($ticket->fresh()->started_at);

        // A ticket is single-use.
        $this->hook([
            'Type' => 'pre-create',
            'Event' => ['Upload' => ['Size' => 5_000_000, 'MetaData' => ['ticket' => $token, 'filename' => 'x.mov']]],
        ])->assertJsonPath('RejectUpload', true);
    }

    public function test_post_finish_moves_the_file_and_starts_the_pipeline(): void
    {
        Queue::fake();
        [$token, $item, $ticket] = $this->ticket();

        $uploadKey = 'tus/'.$ticket->asset_id;
        $this->store->putContents('uploads', $uploadKey, 'video-bytes');
        $this->store->putContents('uploads', $uploadKey.'.info', '{}');

        $payload = [
            'Type' => 'post-finish',
            'Event' => ['Upload' => [
                'ID' => $ticket->asset_id.'+multipart',
                'Size' => 11,
                'MetaData' => ['ticket' => $token, 'filename' => 'Tape A.MOV'],
                'Storage' => ['Type' => 's3store', 'Bucket' => 'uploads', 'Key' => $uploadKey],
            ]],
        ];

        $this->hook($payload)->assertOk();

        $asset = Asset::query()->findOrFail($ticket->asset_id);
        $this->assertSame($item->id, $asset->item_id);
        $this->assertSame(AssetState::Uploaded, $asset->state);
        $this->assertSame("{$ticket->asset_id}/source.mov", $asset->source_key);
        $this->assertSame('Tape A', $asset->label);
        $this->assertTrue($this->store->exists('originals', $asset->source_key));
        $this->assertFalse($this->store->exists('uploads', $uploadKey));
        $this->assertFalse($this->store->exists('uploads', $uploadKey.'.info'));
        $this->assertNotNull($ticket->fresh()->consumed_at);
        Queue::assertPushed(ProbeAsset::class, fn ($job) => $job->assetId === $asset->id && $job->queue === 'ingest');

        // tusd retries hooks: a duplicate delivery must not create a second asset.
        $this->hook($payload)->assertOk();
        $this->assertSame(1, Asset::query()->count());
        Queue::assertPushed(ProbeAsset::class, 1);
    }
}
