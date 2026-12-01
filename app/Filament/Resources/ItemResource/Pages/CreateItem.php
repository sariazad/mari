<?php

namespace App\Filament\Resources\ItemResource\Pages;

use App\Enums\WorkflowState;
use App\Filament\Resources\ItemResource;
use App\Filament\Resources\ItemResource\Pages\Concerns\ValidatesCustomFields;
use Filament\Resources\Pages\CreateRecord;

class CreateItem extends CreateRecord
{
    use ValidatesCustomFields;

    protected static string $resource = ItemResource::class;

    protected function mutateFormDataBeforeCreate(array $data): array
    {
        $data = $this->applyCustomFieldSchema($data);
        $data['workflow_state'] = WorkflowState::Draft;
        $data['created_by'] = auth()->id();

        return $data;
    }

    protected function getRedirectUrl(): string
    {
        // Straight to the edit page, where files are uploaded.
        return $this->getResource()::getUrl('edit', ['record' => $this->getRecord()]);
    }
}
