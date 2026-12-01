<?php

namespace App\Filament\Resources\AssetResource\Pages;

use App\Enums\AssetState;
use App\Filament\Resources\AssetResource;
use Filament\Resources\Pages\ListRecords;
use Filament\Schemas\Components\Tabs\Tab;
use Illuminate\Database\Eloquent\Builder;

class ListAssets extends ListRecords
{
    protected static string $resource = AssetResource::class;

    public function getTabs(): array
    {
        return [
            'all' => Tab::make(__('mari.common.all')),
            'processing' => Tab::make(__('mari.asset.tab_processing'))
                ->modifyQueryUsing(fn (Builder $q) => $q->whereNotIn('state', [AssetState::Ready->value, AssetState::Failed->value])),
            'failed' => Tab::make(AssetState::Failed->getLabel())
                ->modifyQueryUsing(fn (Builder $q) => $q->where('state', AssetState::Failed->value)),
            'ready' => Tab::make(AssetState::Ready->getLabel())
                ->modifyQueryUsing(fn (Builder $q) => $q->where('state', AssetState::Ready->value)),
        ];
    }
}
