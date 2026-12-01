<?php

namespace App\Console\Commands;

use App\Media\Contracts\ObjectStore;
use App\Models\UploadTicket;
use Illuminate\Console\Command;
use Throwable;

/**
 * Removes expired, unconsumed upload tickets and the partial tus objects they
 * left behind. (Configure an abort-incomplete-multipart lifecycle rule on the
 * uploads bucket as well, so orphaned multipart parts are reclaimed.)
 */
class PruneUploads extends Command
{
    protected $signature = 'mari:prune-uploads {--hours=24}';

    protected $description = 'Delete abandoned upload tickets and partial uploads';

    public function handle(ObjectStore $store): int
    {
        $count = 0;

        UploadTicket::query()
            ->whereNull('consumed_at')
            ->where('expires_at', '<', now()->subHours((int) $this->option('hours')))
            ->chunkById(200, function ($tickets) use ($store, &$count) {
                foreach ($tickets as $ticket) {
                    try {
                        $store->delete('uploads', 'tus/'.$ticket->asset_id);
                        $store->delete('uploads', 'tus/'.$ticket->asset_id.'.info');
                    } catch (Throwable $e) {
                        $this->components->warn("{$ticket->asset_id}: {$e->getMessage()}");
                    }
                    $ticket->delete();
                    $count++;
                }
            });

        $this->components->info("Pruned {$count} abandoned uploads.");

        return self::SUCCESS;
    }
}
