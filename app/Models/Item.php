<?php

namespace App\Models;

use App\Enums\AccessLevel;
use App\Enums\AssetState;
use App\Enums\RightsStatus;
use App\Enums\WorkflowState;
use App\Support\ArabicNormalizer;
use Database\Factories\ItemFactory;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Laravel\Scout\Searchable;
use Spatie\Activitylog\LogOptions;
use Spatie\Activitylog\Traits\LogsActivity;

class Item extends Model
{
    /** @use HasFactory<ItemFactory> */
    use HasFactory, HasUlids, LogsActivity, Searchable;

    protected $fillable = [
        'collection_id', 'catalog_number', 'title_ar', 'title_en', 'description_ar', 'description_en',
        'custom_fields', 'rights_status', 'access_level', 'course_code', 'workflow_state',
        'published_at', 'expires_at', 'created_by',
    ];

    protected $attributes = [
        'custom_fields' => '{}',
        'rights_status' => 'unknown',
        'access_level' => 'members',
        'workflow_state' => 'draft',
    ];

    protected function casts(): array
    {
        return [
            'custom_fields' => 'array',
            'rights_status' => RightsStatus::class,
            'access_level' => AccessLevel::class,
            'workflow_state' => WorkflowState::class,
            'published_at' => 'datetime',
            'expires_at' => 'datetime',
        ];
    }

    // --- Relations ---------------------------------------------------------

    public function collection(): BelongsTo
    {
        return $this->belongsTo(Collection::class);
    }

    public function assets(): HasMany
    {
        return $this->hasMany(Asset::class)->orderBy('position')->orderBy('created_at');
    }

    public function primaryPlayableAsset(): HasOne
    {
        return $this->hasOne(Asset::class)
            ->whereNotNull('playable_at')
            ->orderBy('position')
            ->orderBy('created_at');
    }

    public function allowedUsers(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'item_user');
    }

    public function shareLinks(): HasMany
    {
        return $this->hasMany(ShareLink::class);
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    // --- Publication --------------------------------------------------------

    /** Published, inside its publish/expiry window. */
    public function scopeLive(Builder $query): Builder
    {
        return $query
            ->where('workflow_state', WorkflowState::Published->value)
            ->where(fn (Builder $q) => $q->whereNull('published_at')->orWhere('published_at', '<=', now()))
            ->where(fn (Builder $q) => $q->whereNull('expires_at')->orWhere('expires_at', '>', now()));
    }

    /** Live items a viewer may see in listings (restricted levels are direct-link only). */
    public function scopeListableFor(Builder $query, ?User $user): Builder
    {
        return $query->live()
            ->whereIn('access_level', AccessLevel::listableFor($user !== null))
            ->whereHas('collection', fn (Builder $q) => $q->where('is_listed', true));
    }

    public function isLive(): bool
    {
        return $this->workflow_state === WorkflowState::Published
            && ($this->published_at === null || $this->published_at->isPast())
            && ($this->expires_at === null || $this->expires_at->isFuture());
    }

    public function digitizationStatus(): string
    {
        $states = $this->relationLoaded('assets')
            ? $this->assets->pluck('state')
            : $this->assets()->pluck('state');

        if ($states->isEmpty()) {
            return 'none';
        }

        return $states->contains(fn ($s) => $s === AssetState::Ready) ? 'ready' : 'processing';
    }

    // --- Presentation -------------------------------------------------------

    public function title(): string
    {
        return app()->getLocale() === 'en' && $this->title_en ? $this->title_en : $this->title_ar;
    }

    public function description(): ?string
    {
        return app()->getLocale() === 'en' && $this->description_en ? $this->description_en : $this->description_ar;
    }

    // --- Search ------------------------------------------------------------

    public function shouldBeSearchable(): bool
    {
        return $this->isLive()
            && in_array($this->access_level?->value, AccessLevel::listableFor(true), true);
    }

    public function toSearchableArray(): array
    {
        $this->loadMissing('collection');

        $customText = collect($this->custom_fields ?? [])
            ->filter(fn ($v) => is_scalar($v) && $v !== '' && ! is_bool($v))
            ->implode(' ');

        return [
            'id' => $this->getKey(),
            'collection_id' => $this->collection_id,
            'access_level' => $this->access_level?->value,
            'catalog_number' => (string) $this->catalog_number,
            'title_norm' => ArabicNormalizer::normalize($this->title_ar),
            'title_en' => (string) $this->title_en,
            'description_norm' => ArabicNormalizer::normalize(trim($this->description_ar.' '.$this->description_en)),
            'custom_text_norm' => ArabicNormalizer::normalize($customText),
            'collection_name_norm' => ArabicNormalizer::normalize(trim(($this->collection?->name_ar ?? '').' '.($this->collection?->name_en ?? ''))),
            'published_ts' => $this->published_at?->getTimestamp() ?? $this->updated_at?->getTimestamp() ?? 0,
        ];
    }

    protected function makeAllSearchableUsing(Builder $query): Builder
    {
        return $query->with('collection');
    }

    // --- Audit ---------------------------------------------------------------

    public function getActivitylogOptions(): LogOptions
    {
        return LogOptions::defaults()->logFillable()->logOnlyDirty()->dontSubmitEmptyLogs();
    }
}
