<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Object storage (S3-compatible: SeaweedFS by default, MinIO / Ceph RGW
    | work unchanged — only the endpoint and keys differ).
    |--------------------------------------------------------------------------
    */
    'storage' => [
        'endpoint' => env('MARI_S3_ENDPOINT', 'http://seaweedfs:8333'),
        'region' => env('MARI_S3_REGION', 'us-east-1'),
        'key' => env('MARI_S3_KEY'),
        'secret' => env('MARI_S3_SECRET'),
        'buckets' => [
            'uploads' => env('MARI_BUCKET_UPLOADS', 'uploads'),
            'originals' => env('MARI_BUCKET_ORIGINALS', 'originals'),
            'renditions' => env('MARI_BUCKET_RENDITIONS', 'renditions'),
        ],
        // WORM protection for originals. Only enable on a backend that supports
        // S3 Object Lock; the mode is an irreversible governance decision.
        'object_lock' => [
            'enabled' => (bool) env('MARI_ORIGINALS_OBJECT_LOCK', false),
            'mode' => env('MARI_ORIGINALS_LOCK_MODE', 'GOVERNANCE'),
            'days' => (int) env('MARI_ORIGINALS_LOCK_DAYS', 3650),
        ],
    ],

    /*
    |--------------------------------------------------------------------------
    | Media delivery — Nginx validates the token (secure_link) and serves
    | segments from object storage through its cache.
    |--------------------------------------------------------------------------
    */
    'delivery' => [
        'prefix' => env('MARI_MEDIA_PREFIX', '/media'),
        'secret' => env('MARI_MEDIA_SECRET'),
        'ttl_minutes' => (int) env('MARI_MEDIA_TTL_MINUTES', 240),
    ],

    /*
    |--------------------------------------------------------------------------
    | Uploads (tus)
    |--------------------------------------------------------------------------
    */
    'uploads' => [
        'endpoint' => env('MARI_TUS_ENDPOINT', '/files/'),
        'ticket_ttl_minutes' => (int) env('MARI_UPLOAD_TICKET_TTL', 720),
        // Video sources only in phase 1 (audio-only ingest arrives with the AI phase).
        'allowed_extensions' => ['mp4', 'mov', 'mkv', 'avi', 'mxf', 'mpg', 'mpeg', 'm2ts', 'mts', 'ts', 'vob', 'wmv', 'webm', 'dv', 'm4v', 'flv', '3gp'],
        'max_bytes' => (int) env('MARI_UPLOAD_MAX_BYTES', 200 * 1024 * 1024 * 1024),
    ],

    /*
    |--------------------------------------------------------------------------
    | Transcoding
    |--------------------------------------------------------------------------
    */
    'transcode' => [
        'ffmpeg' => env('MARI_FFMPEG', 'ffmpeg'),
        'ffprobe' => env('MARI_FFPROBE', 'ffprobe'),
        'packager' => env('MARI_PACKAGER', 'packager'),
        // auto | nvenc | x264
        'encoder' => env('MARI_ENCODER', 'auto'),
        'x264_preset' => env('MARI_X264_PRESET', 'veryfast'),
        'scratch' => env('MARI_SCRATCH', storage_path('app/scratch')),
        'segment_seconds' => 4,
        'gop_seconds' => 2,
        'audio_bitrate_kbps' => 128,
        // Renditions at or below this height are packaged first so the video
        // becomes playable within minutes.
        'preview_max_height' => 360,
        'ladder' => [
            ['height' => 240, 'video_kbps' => 400],
            ['height' => 360, 'video_kbps' => 800],
            ['height' => 480, 'video_kbps' => 1400],
            ['height' => 720, 'video_kbps' => 2800],
            ['height' => 1080, 'video_kbps' => 5000],
        ],
        'timeout_seconds' => (int) env('MARI_TRANSCODE_TIMEOUT', 21000),
    ],

    'thumbnails' => [
        'sprite_interval_seconds' => 10,
        'sprite_columns' => 10,
        'tile_width' => 160,
        'tile_height' => 90,
        'poster_width' => 1280,
    ],

    /*
    |--------------------------------------------------------------------------
    | Visual identity (KSU). Override in .env to match the official palette.
    |--------------------------------------------------------------------------
    */
    'brand' => [
        'primary' => env('MARI_BRAND_PRIMARY', '#0b4a7d'),
        'accent' => env('MARI_BRAND_ACCENT', '#1f8a70'),
        'name_ar' => 'مرئي',
        'name_en' => "Mar'i",
        'org_ar' => 'جامعة الملك سعود',
        'org_en' => 'King Saud University',
    ],
];
