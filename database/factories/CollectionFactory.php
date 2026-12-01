<?php

namespace Database\Factories;

use App\Enums\AccessLevel;
use App\Models\Collection;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Str;

/**
 * @extends Factory<Collection>
 */
class CollectionFactory extends Factory
{
    public function definition(): array
    {
        $name = fake()->unique()->words(2, true);

        return [
            'slug' => Str::slug($name).'-'.Str::lower(Str::random(4)),
            'name_ar' => 'مجموعة '.$name,
            'name_en' => ucfirst($name),
            'default_access_level' => AccessLevel::Members,
            'is_listed' => true,
            'field_schema' => [],
        ];
    }

    /** @param list<array<string, mixed>> $fields */
    public function withFields(array $fields): static
    {
        return $this->state(['field_schema' => $fields]);
    }
}
