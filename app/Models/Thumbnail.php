<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Thumbnail extends Model
{
    protected $fillable = ['asset_id', 'path', 'at_seconds', 'width', 'height', 'is_poster'];

    protected function casts(): array
    {
        return [
            'at_seconds' => 'float',
            'is_poster' => 'boolean',
        ];
    }

    public function asset(): BelongsTo
    {
        return $this->belongsTo(Asset::class);
    }
}
