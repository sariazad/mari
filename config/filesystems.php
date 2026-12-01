<?php

$s3 = fn (string $bucket): array => [
    'driver' => 's3',
    'key' => env('MARI_S3_KEY'),
    'secret' => env('MARI_S3_SECRET'),
    'region' => env('MARI_S3_REGION', 'us-east-1'),
    'bucket' => $bucket,
    'endpoint' => env('MARI_S3_ENDPOINT', 'http://seaweedfs:8333'),
    'use_path_style_endpoint' => true,
    'throw' => true,
    'report' => false,
];

return [

    'default' => env('FILESYSTEM_DISK', 'local'),

    'disks' => [

        'local' => [
            'driver' => 'local',
            'root' => storage_path('app/private'),
            'serve' => true,
            'throw' => false,
            'report' => false,
        ],

        'public' => [
            'driver' => 'local',
            'root' => storage_path('app/public'),
            'url' => env('APP_URL').'/storage',
            'visibility' => 'public',
            'throw' => false,
            'report' => false,
        ],

        // All media lives in object storage — never on the web server's disk.
        'uploads' => $s3(env('MARI_BUCKET_UPLOADS', 'uploads')),
        'originals' => $s3(env('MARI_BUCKET_ORIGINALS', 'originals')),
        'renditions' => $s3(env('MARI_BUCKET_RENDITIONS', 'renditions')),
    ],

    'links' => [
        public_path('storage') => storage_path('app/public'),
    ],

];
