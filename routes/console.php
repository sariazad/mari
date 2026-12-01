<?php

use Illuminate\Support\Facades\Schedule;

// Horizon throughput/runtime graphs.
Schedule::command('horizon:snapshot')->everyFiveMinutes();

// Items whose scheduled publish/expiry time has passed get (un)indexed.
Schedule::command('mari:sync-publication')->everyFiveMinutes()->withoutOverlapping();

// Abandoned upload tickets and incomplete tus uploads.
Schedule::command('mari:prune-uploads')->hourly()->withoutOverlapping();
