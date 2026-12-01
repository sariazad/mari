<?php

namespace App\Filament\Resources\ItemResource\RelationManagers;

use App\Models\Item;
use App\Models\ShareLink;
use Filament\Actions\Action;
use Filament\Forms\Components\DateTimePicker;
use Filament\Forms\Components\TextInput;
use Filament\Notifications\Notification;
use Filament\Resources\RelationManagers\RelationManager;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Table;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Gate;

/**
 * Expiring share links. The plain URL is shown once, at creation.
 */
class ShareLinksRelationManager extends RelationManager
{
    protected static string $relationship = 'shareLinks';

    public static function getTitle(Model $ownerRecord, string $pageClass): string
    {
        return __('mari.share.plural');
    }

    public static function canViewForRecord(Model $ownerRecord, string $pageClass): bool
    {
        return Gate::allows('share', $ownerRecord);
    }

    public function table(Table $table): Table
    {
        return $table
            ->defaultSort('created_at', 'desc')
            ->columns([
                TextColumn::make('label')->label(__('mari.share.label'))->placeholder('—'),
                TextColumn::make('expires_at')->label(__('mari.fields.expires_at'))->dateTime('Y-m-d H:i')->sortable(),
                TextColumn::make('uses')->label(__('mari.share.uses'))->numeric(),
                TextColumn::make('status')
                    ->label(__('mari.share.status'))
                    ->badge()
                    ->state(fn (ShareLink $record): string => $record->isValid() ? __('mari.share.active') : __('mari.share.inactive'))
                    ->color(fn (ShareLink $record): string => $record->isValid() ? 'success' : 'gray'),
                TextColumn::make('created_at')->label(__('mari.fields.created_at'))->since(),
            ])
            ->headerActions([
                Action::make('create_link')
                    ->label(__('mari.share.create'))
                    ->icon('heroicon-o-link')
                    ->schema([
                        TextInput::make('label')->label(__('mari.share.label'))->maxLength(120),
                        DateTimePicker::make('expires_at')
                            ->label(__('mari.fields.expires_at'))
                            ->required()
                            ->seconds(false)
                            ->default(now()->addDays(7))
                            ->after('now'),
                    ])
                    ->action(function (array $data): void {
                        /** @var Item $item */
                        $item = $this->getOwnerRecord();
                        Gate::authorize('share', $item);

                        [, $token] = ShareLink::issue($item, \Illuminate\Support\Carbon::parse($data['expires_at']), auth()->user(), $data['label'] ?? null);

                        Notification::make()
                            ->title(__('mari.share.created'))
                            ->body(route('portal.share', $token))
                            ->success()
                            ->persistent()
                            ->send();
                    }),
            ])
            ->recordActions([
                Action::make('revoke')
                    ->label(__('mari.share.revoke'))
                    ->icon('heroicon-o-no-symbol')
                    ->color('danger')
                    ->requiresConfirmation()
                    ->visible(fn (ShareLink $record): bool => $record->isValid())
                    ->action(fn (ShareLink $record) => $record->forceFill(['revoked_at' => now()])->save()),
            ]);
    }
}
