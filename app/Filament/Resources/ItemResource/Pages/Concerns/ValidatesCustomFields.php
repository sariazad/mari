<?php

namespace App\Filament\Resources\ItemResource\Pages\Concerns;

use App\Models\Collection;

/**
 * Server-side validation of custom fields against the collection schema,
 * regardless of what the browser sent.
 */
trait ValidatesCustomFields
{
    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    protected function applyCustomFieldSchema(array $data): array
    {
        $collection = Collection::query()->findOrFail($data['collection_id']);

        $data['custom_fields'] = $collection->schema()->validate($data['custom_fields'] ?? []);

        return $data;
    }
}
