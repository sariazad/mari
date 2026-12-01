<?php

use App\Models\Item;

return [

    'driver' => env('SCOUT_DRIVER', 'meilisearch'),

    'prefix' => env('SCOUT_PREFIX', 'mari_'),

    'queue' => env('SCOUT_QUEUE', true) ? [
        'connection' => env('QUEUE_CONNECTION', 'redis'),
        'queue' => 'default',
    ] : false,

    'after_commit' => true,

    'chunk' => [
        'searchable' => 500,
        'unsearchable' => 500,
    ],

    'soft_delete' => false,

    'identify' => false,

    'meilisearch' => [
        'host' => env('MEILISEARCH_HOST', 'http://meilisearch:7700'),
        'key' => env('MEILISEARCH_KEY'),
        'index-settings' => [
            Item::class => [
                // Text arrives pre-normalized (see App\Support\ArabicNormalizer);
                // queries are normalized the same way before searching.
                'searchableAttributes' => ['title_norm', 'title_en', 'catalog_number', 'description_norm', 'custom_text_norm', 'collection_name_norm'],
                'filterableAttributes' => ['collection_id', 'access_level'],
                'sortableAttributes' => ['published_ts'],
                'displayedAttributes' => ['id'],
                'typoTolerance' => [
                    'minWordSizeForTypos' => ['oneTypo' => 4, 'twoTypos' => 8],
                ],
            ],
        ],
    ],

];
