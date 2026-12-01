<?php

namespace App\Filament\Resources;

use App\Enums\AssetState;
use App\Filament\Resources\AssetResource\Pages;
use App\Filament\Resources\ItemResource\RelationManagers\AssetsRelationManager;
use App\Models\Asset;
use App\Pipeline\PipelineDispatcher;
use App\Support\DualDate;
use Filament\Actions\Action;
use Filament\Infolists\Components\RepeatableEntry;
use Filament\Infolists\Components\TextEntry;
use Filament\Notifications\Notification;
use Filament\Resources\Resource;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Schema;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Filters\SelectFilter;
use Filament\Tables\Table;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Number;

/**
 * Live view of every file in the pipeline. Assets are created by uploads or
 * ingest adapters only, never by hand.
 */
class AssetResource extends Resource
{
    protected static ?string $model = Asset::class;

    protected static string|\BackedEnum|null $navigationIcon = 'heroicon-o-cpu-chip';

    protected static ?int $navigationSort = 30;

    public static function getNavigationGroup(): ?string
    {
        return __('mari.nav.group_archive');
    }

    public static function getModelLabel(): string
    {
        return __('mari.asset.singular');
    }

    public static function getPluralModelLabel(): string
    {
        return __('mari.asset.plural');
    }

    public static function getNavigationBadge(): ?string
    {
        $failed = Asset::query()->where('state', AssetState::Failed->value)->count();

        return $failed > 0 ? (string) $failed : null;
    }

    public static function getNavigationBadgeColor(): ?string
    {
        return 'danger';
    }

    public static function infolist(Schema $schema): Schema
    {
        return $schema->components([
            Section::make(__('mari.asset.section_status'))
                ->columns(3)
                ->columnSpanFull()
                ->schema([
                    TextEntry::make('item.title_ar')->label(__('mari.item.singular')),
                    TextEntry::make('state')->label(__('mari.asset.state'))->badge(),
                    TextEntry::make('attempts')->label(__('mari.asset.attempts')),
                    TextEntry::make('failure_reason')
                        ->label(__('mari.asset.failure_reason'))
                        ->columnSpanFull()
                        ->color('danger')
                        ->visible(fn (Asset $record): bool => filled($record->failure_reason)),
                    TextEntry::make('playable_at')->label(__('mari.asset.playable_at'))
                        ->state(fn (Asset $record): string => $record->playable_at ? DualDate::format($record->playable_at, withTime: true) : '—'),
                    TextEntry::make('ready_at')->label(__('mari.asset.ready_at'))
                        ->state(fn (Asset $record): string => $record->ready_at ? DualDate::format($record->ready_at, withTime: true) : '—'),
                ]),

            Section::make(__('mari.asset.section_technical'))
                ->columns(4)
                ->columnSpanFull()
                ->schema([
                    TextEntry::make('original_filename')->label(__('mari.asset.original_filename'))->columnSpan(2),
                    TextEntry::make('size_bytes')->label(__('mari.asset.size'))
                        ->state(fn (Asset $record): string => $record->size_bytes ? Number::fileSize($record->size_bytes, 2) : '—'),
                    TextEntry::make('duration_seconds')->label(__('mari.asset.duration'))
                        ->state(fn (Asset $record): string => $record->duration_seconds ? gmdate('H:i:s', (int) $record->duration_seconds) : '—'),
                    TextEntry::make('resolution')->label(__('mari.asset.resolution'))
                        ->state(fn (Asset $record): string => $record->height ? "{$record->width}×{$record->height}".($record->is_interlaced ? 'i' : 'p').' @ '.$record->frame_rate : '—'),
                    TextEntry::make('display_aspect')->label(__('mari.asset.aspect'))->placeholder('—'),
                    TextEntry::make('codecs')->label(__('mari.asset.codecs'))
                        ->state(fn (Asset $record): string => collect($record->probe['streams'] ?? [])->pluck('codec_name')->filter()->unique()->implode(', ') ?: '—'),
                    TextEntry::make('sha256')->label('SHA-256')->copyable()->columnSpanFull()->fontFamily('mono')->placeholder('—'),
                    TextEntry::make('source_key')->label(__('mari.asset.source_key'))->fontFamily('mono')->columnSpanFull(),
                ]),

            Section::make(__('mari.asset.renditions'))
                ->columnSpanFull()
                ->schema([
                    TextEntry::make('rendition_summary')
                        ->hiddenLabel()
                        ->state(fn (Asset $record): string => AssetsRelationManager::renditionSummary($record->loadMissing('renditions'))),
                ]),

            Section::make(__('mari.asset.section_history'))
                ->columnSpanFull()
                ->collapsible()
                ->schema([
                    RepeatableEntry::make('transitions')
                        ->hiddenLabel()
                        ->columns(4)
                        ->schema([
                            TextEntry::make('from_state')->label(__('mari.asset.from'))->badge()->placeholder('—'),
                            TextEntry::make('to_state')->label(__('mari.asset.to'))->badge(),
                            TextEntry::make('created_at')->label(__('mari.fields.created_at'))->dateTime('Y-m-d H:i:s'),
                            TextEntry::make('reason')->label(__('mari.asset.reason'))->placeholder('—')->limit(200),
                        ]),
                ]),
        ]);
    }

    public static function table(Table $table): Table
    {
        return $table
            ->poll('5s')
            ->defaultSort('updated_at', 'desc')
            ->modifyQueryUsing(fn (Builder $query) => $query->with(['item', 'renditions']))
            ->columns([
                TextColumn::make('item.title_ar')
                    ->label(__('mari.item.singular'))
                    ->searchable()
                    ->limit(50)
                    ->description(fn (Asset $record): string => $record->displayName()),
                TextColumn::make('state')
                    ->label(__('mari.asset.state'))
                    ->badge()
                    ->sortable()
                    ->tooltip(fn (Asset $record): ?string => $record->failure_reason),
                TextColumn::make('renditions')
                    ->label(__('mari.asset.renditions'))
                    ->state(fn (Asset $record): string => AssetsRelationManager::renditionSummary($record)),
                TextColumn::make('duration_seconds')
                    ->label(__('mari.asset.duration'))
                    ->state(fn (Asset $record): string => $record->duration_seconds ? gmdate('H:i:s', (int) $record->duration_seconds) : '—'),
                TextColumn::make('updated_at')->label(__('mari.fields.updated_at'))->since()->sortable(),
            ])
            ->filters([
                SelectFilter::make('state')->label(__('mari.asset.state'))->options(AssetState::class)->multiple(),
            ])
            ->recordActions([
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
                \Filament\Actions\ViewAction::make(),
            ]);
    }

    public static function getPages(): array
    {
        return [
            'index' => Pages\ListAssets::route('/'),
            'view' => Pages\ViewAsset::route('/{record}'),
        ];
    }
}
