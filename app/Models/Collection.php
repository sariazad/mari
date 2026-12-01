<?php

namespace App\Models;

use App\Enums\AccessLevel;
use App\Support\CustomFieldSchema;
use Database\Factories\CollectionFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Spatie\Activitylog\LogOptions;
use Spatie\Activitylog\Traits\LogsActivity;

class Collection extends Model
{
    /** @use HasFactory<CollectionFactory> */
    use HasFactory, LogsActivity;

    protected $fillable = [
        'slug', 'name_ar', 'name_en', 'description_ar', 'description_en',
        'field_schema', 'default_access_level', 'is_listed', 'sort',
    ];

    protected $attributes = [
        'field_schema' => '[]',
        'default_access_level' => 'members',
        'is_listed' => true,
        'sort' => 0,
    ];

    protected function casts(): array
    {
        return [
            'field_schema' => 'array',
            'default_access_level' => AccessLevel::class,
            'is_listed' => 'boolean',
        ];
    }

    public function getRouteKeyName(): string
    {
        return 'slug';
    }

    public function items(): HasMany
    {
        return $this->hasMany(Item::class);
    }

    public function schema(): CustomFieldSchema
    {
        return CustomFieldSchema::fromArray($this->field_schema ?? []);
    }

    public function name(): string
    {
        return app()->getLocale() === 'en' && $this->name_en ? $this->name_en : $this->name_ar;
    }

    public function description(): ?string
    {
        return app()->getLocale() === 'en' && $this->description_en ? $this->description_en : $this->description_ar;
    }

    public function getActivitylogOptions(): LogOptions
    {
        return LogOptions::defaults()->logFillable()->logOnlyDirty()->dontSubmitEmptyLogs();
    }
}
