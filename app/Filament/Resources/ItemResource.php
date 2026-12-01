<?php

namespace App\Filament\Resources;

use App\Enums\AccessLevel;
use App\Enums\RightsStatus;
use App\Enums\WorkflowState;
use App\Filament\Resources\ItemResource\Pages;
use App\Filament\Resources\ItemResource\RelationManagers\AssetsRelationManager;
use App\Filament\Resources\ItemResource\RelationManagers\ShareLinksRelationManager;
use App\Models\Collection;
use App\Models\Item;
use Filament\Actions\Action;
use Filament\Actions\EditAction;
use Filament\Forms\Components\DateTimePicker;
use Filament\Forms\Components\Select;
use Filament\Forms\Components\Textarea;
use Filament\Forms\Components\TextInput;
use Filament\Resources\Resource;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Components\Utilities\Get;
use Filament\Schemas\Components\Utilities\Set;
use Filament\Schemas\Schema;
use Filament\Tables\Columns\IconColumn;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Filters\SelectFilter;
use Filament\Tables\Filters\TernaryFilter;
use Filament\Tables\Table;
use Illuminate\Database\Eloquent\Builder;

class ItemResource extends Resource
{
    protected static ?string $model = Item::class;

    protected static string|\BackedEnum|null $navigationIcon = 'heroicon-o-film';

    protected static ?int $navigationSort = 20;

    protected static ?string $recordTitleAttribute = 'title_ar';

    public static function getNavigationGroup(): ?string
    {
        return __('mari.nav.group_archive');
    }

    public static function getModelLabel(): string
    {
        return __('mari.item.singular');
    }

    public static function getPluralModelLabel(): string
    {
        return __('mari.item.plural');
    }

    public static function getGloballySearchableAttributes(): array
    {
        return ['title_ar', 'title_en', 'catalog_number'];
    }

    public static function form(Schema $schema): Schema
    {
        return $schema->components([
            Section::make(__('mari.item.section_catalog'))
                ->columns(2)
                ->columnSpanFull()
                ->schema([
                    Select::make('collection_id')
                        ->label(__('mari.collection.singular'))
                        ->relationship('collection', 'name_ar')
                        ->required()
                        ->preload()
                        ->searchable()
                        ->live()
                        ->afterStateUpdated(function (mixed $state, Set $set, string $operation): void {
                            if ($operation === 'create' && $state) {
                                $set('access_level', Collection::query()->find($state)?->default_access_level);
                            }
                        }),
                    TextInput::make('catalog_number')
                        ->label(__('mari.fields.catalog_number'))
                        ->maxLength(100),
                    TextInput::make('title_ar')
                        ->label(__('mari.fields.title_ar'))
                        ->required()
                        ->maxLength(500),
                    TextInput::make('title_en')
                        ->label(__('mari.fields.title_en'))
                        ->maxLength(500),
                    Textarea::make('description_ar')->label(__('mari.fields.description_ar'))->rows(4),
                    Textarea::make('description_en')->label(__('mari.fields.description_en'))->rows(4),
                ]),

            Section::make(__('mari.item.section_custom'))
                ->columns(2)
                ->columnSpanFull()
                ->visible(fn (Get $get): bool => filled($get('collection_id'))
                    && ! Collection::query()->find($get('collection_id'))?->schema()->isEmpty())
                ->schema(fn (Get $get): array => Collection::query()->find($get('collection_id'))?->schema()->formComponents() ?? []),

            Section::make(__('mari.item.section_governance'))
                ->columns(2)
                ->columnSpanFull()
                ->schema([
                    Select::make('rights_status')
                        ->label(__('mari.fields.rights_status'))
                        ->options(RightsStatus::class)
                        ->default(RightsStatus::Unknown)
                        ->required(),
                    Select::make('access_level')
                        ->label(__('mari.fields.access_level'))
                        ->options(AccessLevel::class)
                        ->default(AccessLevel::Members)
                        ->required()
                        ->live(),
                    TextInput::make('course_code')
                        ->label(__('mari.fields.course_code'))
                        ->visible(fn (Get $get): bool => self::levelIs($get('access_level'), AccessLevel::Course))
                        ->required(fn (Get $get): bool => self::levelIs($get('access_level'), AccessLevel::Course))
                        ->maxLength(50),
                    Select::make('allowedUsers')
                        ->label(__('mari.fields.allowed_users'))
                        ->relationship('allowedUsers', 'name')
                        ->multiple()
                        ->searchable(['name', 'email'])
                        ->visible(fn (Get $get): bool => self::levelIs($get('access_level'), AccessLevel::People)),
                    DateTimePicker::make('published_at')
                        ->label(__('mari.fields.published_at'))
                        ->helperText(__('mari.item.published_at_help'))
                        ->seconds(false),
                    DateTimePicker::make('expires_at')
                        ->label(__('mari.fields.expires_at'))
                        ->seconds(false)
                        ->after('published_at'),
                ]),
        ]);
    }

    public static function table(Table $table): Table
    {
        return $table
            ->defaultSort('updated_at', 'desc')
            ->modifyQueryUsing(fn (Builder $query) => $query->with('collection')->withCount('assets'))
            ->columns([
                TextColumn::make('title_ar')
                    ->label(__('mari.fields.title_ar'))
                    ->searchable(['title_ar', 'title_en', 'catalog_number'])
                    ->sortable()
                    ->limit(60)
                    ->description(fn (Item $record): ?string => $record->catalog_number),
                TextColumn::make('collection.name_ar')->label(__('mari.collection.singular'))->sortable()->toggleable(),
                TextColumn::make('workflow_state')->label(__('mari.fields.workflow_state'))->badge()->sortable(),
                TextColumn::make('access_level')->label(__('mari.fields.access_level'))->badge()->toggleable(),
                IconColumn::make('assets_count')
                    ->label(__('mari.item.has_file'))
                    ->state(fn (Item $record): bool => $record->assets_count > 0)
                    ->boolean(),
                TextColumn::make('published_at')->label(__('mari.fields.published_at'))->dateTime('Y-m-d H:i')->sortable()->toggleable(),
                TextColumn::make('updated_at')->label(__('mari.fields.updated_at'))->since()->sortable()->toggleable(isToggledHiddenByDefault: true),
            ])
            ->filters([
                SelectFilter::make('collection')->label(__('mari.collection.singular'))->relationship('collection', 'name_ar')->preload(),
                SelectFilter::make('workflow_state')->label(__('mari.fields.workflow_state'))->options(WorkflowState::class),
                SelectFilter::make('access_level')->label(__('mari.fields.access_level'))->options(AccessLevel::class),
                TernaryFilter::make('has_file')
                    ->label(__('mari.item.has_file'))
                    ->queries(
                        true: fn (Builder $q) => $q->has('assets'),
                        false: fn (Builder $q) => $q->doesntHave('assets'),
                    ),
            ])
            ->recordActions([
                Action::make('open')
                    ->label(__('mari.item.open_in_portal'))
                    ->icon('heroicon-o-arrow-top-right-on-square')
                    ->url(fn (Item $record): string => route('portal.item', $record), shouldOpenInNewTab: true),
                EditAction::make(),
            ]);
    }

    public static function getRelations(): array
    {
        return [
            AssetsRelationManager::class,
            ShareLinksRelationManager::class,
        ];
    }

    public static function getPages(): array
    {
        return [
            'index' => Pages\ListItems::route('/'),
            'create' => Pages\CreateItem::route('/create'),
            'edit' => Pages\EditItem::route('/{record}/edit'),
        ];
    }

    private static function levelIs(mixed $value, AccessLevel $level): bool
    {
        return $value === $level || $value === $level->value;
    }
}
