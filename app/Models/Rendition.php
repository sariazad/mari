<?php

namespace App\Models;

use App\Enums\RenditionState;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Rendition extends Model
{
    protected $fillable = [
        'asset_id', 'height', 'width', 'video_kbps', 'audio_kbps', 'encoder',
        'state', 'progress', 'intermediate_key', 'error',
    ];

    protected $attributes = [
        'state' => 'pending',
        'progress' => 0,
    ];

    protected function casts(): array
    {
        return [
            'state' => RenditionState::class,
            'height' => 'integer',
            'width' => 'integer',
            'video_kbps' => 'integer',
            'audio_kbps' => 'integer',
            'progress' => 'integer',
        ];
    }

    public function asset(): BelongsTo
    {
        return $this->belongsTo(Asset::class);
    }

    public function label(): string
    {
        return $this->height.'p';
    }
}
