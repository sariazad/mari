<?php

namespace Database\Factories;

use App\Enums\AccessLevel;
use App\Enums\WorkflowState;
use App\Models\Collection;
use App\Models\Item;
use Illuminate\Database\Eloquent\Factories\Factory;

/**
 * @extends Factory<Item>
 */
class ItemFactory extends Factory
{
    public function definition(): array
    {
        return [
            'collection_id' => Collection::factory(),
            'catalog_number' => 'FL-'.fake()->unique()->numberBetween(1000, 999999),
            'title_ar' => 'حفل تخرج الدفعة '.fake()->numberBetween(1, 60),
            'title_en' => 'Graduation ceremony '.fake()->year(),
            'description_ar' => 'تسجيل أرشيفي.',
            'custom_fields' => [],
            'access_level' => AccessLevel::Public,
            'workflow_state' => WorkflowState::Draft,
        ];
    }

    public function published(): static
    {
        return $this->state([
            'workflow_state' => WorkflowState::Published,
            'published_at' => now()->subDay(),
        ]);
    }

    public function access(AccessLevel $level): static
    {
        return $this->state(['access_level' => $level]);
    }
}
