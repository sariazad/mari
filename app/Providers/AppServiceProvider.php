<?php

namespace App\Providers;

use App\Access\ShareGrants;
use App\Media\Contracts\MediaProber;
use App\Media\Contracts\ObjectStore;
use App\Media\EncoderSelector;
use App\Media\FfprobeProber;
use App\Media\S3ObjectStore;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(ObjectStore::class, fn () => new S3ObjectStore(config('mari.storage')));
        $this->app->singleton(MediaProber::class, FfprobeProber::class);
        // One detection per worker process.
        $this->app->singleton(EncoderSelector::class);

        $this->app->bind(ShareGrants::class, function ($app) {
            $request = $app->bound('request') ? $app['request'] : null;

            return new ShareGrants($request && $request->hasSession() ? $request->session() : null);
        });
    }

    public function boot(): void
    {
        //
    }
}
