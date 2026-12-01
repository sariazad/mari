<?php

namespace Database\Factories;

use App\Models\Asset;
use App\Models\Item;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Str;

/**
 * @extends Factory<Asset>
 */
class AssetFactory extends Factory
{
    public function definition(): array
    {
        return [
            'item_id' => Item::factory(),
            'label' => null,
            'position' => 1,
            'original_filename' => 'tape.mp4',
            'mime_type' => 'video/mp4',
            'size_bytes' => 1024 * 1024,
        ];
    }

    public function configure(): static
    {
        return $this->afterMaking(function (Asset $asset) {
            $asset->id ??= strtolower((string) Str::ulid());
            $asset->source_key ??= $asset->id.'/source.mp4';
        });
    }
}
