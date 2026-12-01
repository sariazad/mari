<?php

namespace App\Models;

use App\Enums\AssetState;
use Database\Factories\AssetFactory;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Spatie\Activitylog\LogOptions;
use Spatie\Activitylog\Traits\LogsActivity;

/**
 * A file attached to an item. Its "state" column is written ONLY by
 * App\Domain\Assets\AssetStateMachine — never set it directly.
 */
class Asset extends Model
{
    /** @use HasFactory<AssetFactory> */
    use HasFactory, HasUlids, LogsActivity;

    protected $fillable = [
        'item_id', 'label', 'position', 'source_key', 'original_filename', 'mime_type', 'size_bytes',
        'sha256', 'probe', 'duration_seconds', 'width', 'height', 'display_aspect', 'frame_rate',
        'is_interlaced', 'has_video', 'has_audio', 'hls_manifest', 'dash_manifest', 'poster_path',
        'playable_at', 'ready_at', 'created_by',
    ];

    protected $attributes = [
        'state' => 'uploaded',
        'position' => 0,
    ];

    protected function casts(): array
    {
        return [
            'state' => AssetState::class,
            'probe' => 'array',
            'duration_seconds' => 'float',
            'display_aspect' => 'float',
            'frame_rate' => 'float',
            'is_interlaced' => 'boolean',
            'has_video' => 'boolean',
            'has_audio' => 'boolean',
            'size_bytes' => 'integer',
            'playable_at' => 'datetime',
            'ready_at' => 'datetime',
        ];
    }

    public function item(): BelongsTo
    {
        return $this->belongsTo(Item::class);
    }

    public function renditions(): HasMany
    {
        return $this->hasMany(Rendition::class)->orderBy('height');
    }

    public function thumbnails(): HasMany
    {
        return $this->hasMany(Thumbnail::class)->orderBy('at_seconds');
    }

    public function sprite(): HasOne
    {
        return $this->hasOne(Sprite::class);
    }

    public function transitions(): HasMany
    {
        return $this->hasMany(AssetStateTransition::class)->orderBy('id');
    }

    public function isPlayable(): bool
    {
        return $this->playable_at !== null && $this->hls_manifest !== null;
    }

    /** Prefix of everything derived from this asset in the renditions bucket. */
    public function renditionsPrefix(): string
    {
        return $this->getKey();
    }

    public function displayName(): string
    {
        return $this->label ?: ($this->original_filename ?: $this->getKey());
    }

    public function getActivitylogOptions(): LogOptions
    {
        return LogOptions::defaults()
            ->logOnly(['label', 'position', 'state', 'failure_reason', 'source_key', 'sha256'])
            ->logOnlyDirty()
            ->dontSubmitEmptyLogs();
    }
}
