<?php

namespace App\Media;

use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;

/**
 * Per-job working directories on the worker's local scratch disk. Workers
 * pull inputs from object storage into scratch and push results back, so any
 * number of transcode hosts can share the same queue.
 */
final class Scratch
{
    public static function make(string $purpose): string
    {
        $base = rtrim((string) config('mari.transcode.scratch'), '/');
        $dir = $base.'/'.Str::slug($purpose).'-'.Str::lower((string) Str::ulid());

        File::ensureDirectoryExists($dir, 0775);

        return $dir;
    }

    public static function cleanup(?string $dir): void
    {
        $base = rtrim((string) config('mari.transcode.scratch'), '/');

        if ($dir && str_starts_with($dir, $base.'/') && is_dir($dir)) {
            File::deleteDirectory($dir);
        }
    }
}
