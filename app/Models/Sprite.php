<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Sprite extends Model
{
    protected $fillable = [
        'asset_id', 'image_path', 'vtt_path', 'interval_seconds', 'columns', 'rows', 'tile_width', 'tile_height',
    ];

    public function asset(): BelongsTo
    {
        return $this->belongsTo(Asset::class);
    }
}
