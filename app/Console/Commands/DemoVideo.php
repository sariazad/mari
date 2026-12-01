<?php

namespace App\Console\Commands;

use App\Actions\Uploads\IngestLocalFile;
use App\Enums\AccessLevel;
use App\Enums\WorkflowState;
use App\Media\ProcessRunner;
use App\Media\Scratch;
use App\Models\Collection;
use App\Models\Item;
use Illuminate\Console\Command;
use Throwable;

/**
 * Generates a synthetic HD clip (colour bars + tone) and pushes it through the
 * real pipeline — the quickest end-to-end check after `make setup`.
 */
class DemoVideo extends Command
{
    protected $signature = 'mari:demo-video {--seconds=30}';

    protected $description = 'Generate a test video and run it through the full pipeline';

    public function handle(ProcessRunner $runner, IngestLocalFile $ingest): int
    {
        $collection = Collection::query()->where('slug', 'film-library')->first()
            ?? Collection::query()->orderBy('id')->first();

        if (! $collection) {
            $this->components->error('No collection found — run `php artisan db:seed` first.');

            return self::FAILURE;
        }

        $seconds = max(5, (int) $this->option('seconds'));
        $scratch = Scratch::make('demo');
        $file = $scratch.'/demo.mp4';

        try {
            $this->components->task('Generating test video', function () use ($runner, $file, $seconds) {
                $runner->run([
                    config('mari.transcode.ffmpeg'), '-hide_banner', '-nostdin', '-y', '-loglevel', 'error',
                    '-f', 'lavfi', '-i', "testsrc2=size=1920x1080:rate=25:duration={$seconds}",
                    '-f', 'lavfi', '-i', "sine=frequency=440:sample_rate=48000:duration={$seconds}",
                    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
                    '-c:a', 'aac', '-shortest', $file,
                ], timeout: 600);
            });

            $item = Item::query()->create([
                'collection_id' => $collection->getKey(),
                'catalog_number' => 'DEMO-'.now()->format('YmdHis'),
                'title_ar' => 'فيديو تجريبي للمنصة',
                'title_en' => 'Platform demo video',
                'description_ar' => 'مقطع اختبار مُولَّد آليًا للتحقق من مسار المعالجة كاملًا.',
                'description_en' => 'Synthetic clip used to verify the processing pipeline end to end.',
                'access_level' => AccessLevel::Public,
                'workflow_state' => WorkflowState::Published,
                'published_at' => now(),
            ]);

            $asset = $ingest($file, $item, 'Demo');
        } catch (Throwable $e) {
            $this->components->error($e->getMessage());

            return self::FAILURE;
        } finally {
            Scratch::cleanup($scratch);
        }

        $this->components->info("Item {$item->getKey()} / asset {$asset->getKey()} queued.");
        $this->line('  Watch it move through the states in /admin → Assets, then open '.route('portal.item', $item));

        return self::SUCCESS;
    }
}
