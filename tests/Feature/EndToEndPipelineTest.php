<?php

namespace Tests\Feature;

use App\Actions\Uploads\IngestLocalFile;
use App\Enums\AssetState;
use App\Media\ProcessRunner;
use App\Models\Item;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Symfony\Component\Process\ExecutableFinder;
use Tests\TestCase;

/**
 * Runs the real ffprobe → ffmpeg → Shaka Packager → thumbnail pipeline on a
 * generated clip, with the sync queue and filesystem-backed object storage.
 * Skipped automatically where the binaries are not installed (the Docker
 * test image has them).
 */
class EndToEndPipelineTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $finder = new ExecutableFinder;
        foreach (['ffmpeg', 'ffprobe', 'packager'] as $binary) {
            if ($finder->find($binary) === null) {
                $this->markTestSkipped("$binary is not installed");
            }
        }

        config(['queue.default' => 'sync']);
        config(['queue.connections.redis-long' => ['driver' => 'sync']]);
    }

    public function test_a_clip_goes_from_upload_to_ready_with_cmaf_output(): void
    {
        $source = sys_get_temp_dir().'/mari-e2e-'.getmypid().'.mp4';
        app(ProcessRunner::class)->run([
            'ffmpeg', '-hide_banner', '-nostdin', '-y', '-loglevel', 'error',
            '-f', 'lavfi', '-i', 'testsrc2=size=854x480:rate=25:duration=12',
            '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=12',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', $source,
        ]);

        $item = Item::factory()->create();
        $asset = app(IngestLocalFile::class)($source, $item, 'E2E');
        @unlink($source);

        $asset->refresh();
        $this->assertSame(AssetState::Ready, $asset->state, (string) $asset->failure_reason);
        $this->assertSame([240, 360, 480], $asset->renditions->pluck('height')->all());
        $this->assertNotNull($asset->playable_at);

        $keys = $this->store->keys('renditions', $asset->id.'/');
        $this->assertContains($asset->id.'/cmaf/master.m3u8', $keys);
        $this->assertContains($asset->id.'/cmaf/manifest.mpd', $keys);
        $this->assertContains($asset->id.'/cmaf/v480/init.mp4', $keys);
        $this->assertContains($asset->id.'/cmaf/audio/init.mp4', $keys);
        $this->assertContains($asset->id.'/thumbs/sprite.jpg', $keys);
        $this->assertContains($asset->id.'/thumbs/sprite.vtt', $keys);
        $this->assertNotNull($asset->poster_path);

        $master = file_get_contents($this->store->path('renditions', $asset->id.'/cmaf/master.m3u8'));
        $this->assertStringContainsString('v240.m3u8', $master);
        $this->assertStringContainsString('v480.m3u8', $master);

        // Intermediates are cleaned up; nothing is stored twice.
        $this->assertSame([], $this->store->keys('uploads', 'work/'.$asset->id));
    }
}
