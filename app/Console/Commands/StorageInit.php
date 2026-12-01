<?php

namespace App\Console\Commands;

use App\Media\Contracts\ObjectStore;
use Illuminate\Console\Command;
use Throwable;

class StorageInit extends Command
{
    protected $signature = 'mari:storage:init';

    protected $description = 'Create the uploads / originals / renditions buckets if they do not exist';

    public function handle(ObjectStore $store): int
    {
        $lock = (bool) config('mari.storage.object_lock.enabled');

        foreach (['uploads' => false, 'originals' => $lock, 'renditions' => false] as $bucket => $objectLock) {
            try {
                $this->components->info($store->ensureBucket($bucket, $objectLock));
            } catch (Throwable $e) {
                $this->components->error("{$bucket}: {$e->getMessage()}");

                return self::FAILURE;
            }
        }

        return self::SUCCESS;
    }
}
