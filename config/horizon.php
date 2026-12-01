<?php

use Illuminate\Support\Str;

/*
|--------------------------------------------------------------------------
| Worker roles
|--------------------------------------------------------------------------
| Each container runs Horizon with the roles listed in MARI_WORKER_ROLES.
| Adding a transcode server = start another container with
| MARI_WORKER_ROLES=transcode pointing at the same Redis/DB/S3. No other
| configuration changes are needed.
*/
$definitions = [
    'ingest' => [
        'connection' => 'redis-long',
        'queue' => ['ingest'],
        'balance' => 'simple',
        'maxProcesses' => (int) env('MARI_INGEST_PROCESSES', 2),
        'tries' => 3,
        'timeout' => 7200,
        'memory' => 512,
    ],
    'transcode' => [
        'connection' => 'redis-long',
        'queue' => ['transcode'],
        'balance' => 'simple',
        'maxProcesses' => (int) env('MARI_TRANSCODE_PROCESSES', 2),
        'tries' => 2,
        'timeout' => (int) env('MARI_TRANSCODE_TIMEOUT', 21000) + 60,
        'memory' => 1024,
    ],
    'ai' => [
        'connection' => 'redis-long',
        'queue' => ['ai'],
        'balance' => 'simple',
        'maxProcesses' => (int) env('MARI_AI_PROCESSES', 1),
        'tries' => 2,
        'timeout' => 7200,
        'memory' => 1024,
    ],
    'default' => [
        'connection' => 'redis',
        'queue' => ['default'],
        'balance' => 'auto',
        'maxProcesses' => (int) env('MARI_DEFAULT_PROCESSES', 3),
        'tries' => 3,
        'timeout' => 300,
        'memory' => 256,
    ],
];

$roles = array_values(array_filter(array_map('trim', explode(',', (string) env('MARI_WORKER_ROLES', 'ingest,transcode,ai,default')))));

$supervisors = [];
foreach ($roles as $role) {
    if (isset($definitions[$role])) {
        $supervisors['supervisor-'.$role] = $definitions[$role] + ['autoScalingStrategy' => 'time', 'minProcesses' => 1, 'nice' => 0];
    }
}

return [

    'domain' => env('HORIZON_DOMAIN'),

    'path' => env('HORIZON_PATH', 'horizon'),

    'use' => 'default',

    'prefix' => env('HORIZON_PREFIX', Str::slug(env('APP_NAME', 'mari'), '_').'_horizon:'),

    'middleware' => ['web'],

    'waits' => [
        'redis:default' => 60,
        'redis-long:ingest' => 600,
        'redis-long:transcode' => 1800,
        'redis-long:ai' => 3600,
    ],

    'trim' => [
        'recent' => 60,
        'pending' => 60,
        'completed' => 60,
        'recent_failed' => 10080,
        'failed' => 10080,
        'monitored' => 10080,
    ],

    'silenced' => [],

    'metrics' => [
        'trim_snapshots' => [
            'job' => 24,
            'queue' => 24,
        ],
    ],

    'fast_termination' => false,

    'memory_limit' => 1024,

    'defaults' => [],

    'environments' => [
        'production' => $supervisors,
        'local' => $supervisors,
        'testing' => $supervisors,
    ],
];
