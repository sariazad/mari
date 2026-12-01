<?php

namespace App\Filament\Resources\AssetResource\Pages;

use App\Enums\AssetState;
use App\Filament\Resources\AssetResource;
use App\Filament\Resources\ItemResource;
use App\Models\Asset;
use App\Pipeline\PipelineDispatcher;
use Filament\Actions\Action;
use Filament\Notifications\Notification;
use Filament\Resources\Pages\ViewRecord;
use Illuminate\Support\Facades\Gate;

class ViewAsset extends ViewRecord
{
    protected static string $resource = AssetResource::class;

    protected function getHeaderActions(): array
    {
        return [
            Action::make('retry')
                ->label(__('mari.asset.retry'))
                ->icon('heroicon-o-arrow-path')
                ->color('warning')
                ->requiresConfirmation()
                ->visible(fn (Asset $record): bool => $record->state === AssetState::Failed && Gate::allows('retry', $record))
                ->action(function (Asset $record): void {
                    app(PipelineDispatcher::class)->retry($record);
                    Notification::make()->title(__('mari.asset.retry_started'))->success()->send();
                }),
            Action::make('item')
                ->label(__('mari.item.singular'))
                ->icon('heroicon-o-film')
                ->color('gray')
                ->url(fn (Asset $record): string => ItemResource::getUrl('edit', ['record' => $record->item_id])),
        ];
    }
}
