<?php

namespace App\Models;

use App\Enums\AssetState;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class AssetStateTransition extends Model
{
    public const UPDATED_AT = null;

    protected $fillable = ['asset_id', 'from_state', 'to_state', 'reason'];

    protected function casts(): array
    {
        return [
            'from_state' => AssetState::class,
            'to_state' => AssetState::class,
            'created_at' => 'datetime',
        ];
    }

    public function asset(): BelongsTo
    {
        return $this->belongsTo(Asset::class);
    }
}
