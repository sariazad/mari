<?php

namespace App\Filament\Resources;

use App\Enums\AccessLevel;
use App\Enums\CustomFieldType;
use App\Filament\Resources\CollectionResource\Pages;
use App\Models\Collection;
use App\Support\CustomFieldSchema;
use Filament\Actions\DeleteAction;
use Filament\Actions\EditAction;
use Filament\Forms\Components\Repeater;
use Filament\Forms\Components\Select;
use Filament\Forms\Components\TagsInput;
use Filament\Forms\Components\Textarea;
use Filament\Forms\Components\TextInput;
use Filament\Forms\Components\Toggle;
use Filament\Resources\Resource;
use Filament\Schemas\Components\Grid;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Components\Utilities\Get;
use Filament\Schemas\Components\Utilities\Set;
use Filament\Schemas\Schema;
use Filament\Tables\Columns\IconColumn;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Table;
use Illuminate\Support\Str;

class CollectionResource extends Resource
{
    protected static ?string $model = Collection::class;

    protected static string|\BackedEnum|null $navigationIcon = 'heroicon-o-rectangle-stack';

    protected static ?int $navigationSort = 10;

    protected static ?string $recordTitleAttribute = 'name_ar';

    public static function getNavigationGroup(): ?string
    {
        return __('mari.nav.group_archive');
    }

    public static function getModelLabel(): string
    {
        return __('mari.collection.singular');
    }

    public static function getPluralModelLabel(): string
    {
        return __('mari.collection.plural');
    }

    public static function form(Schema $schema): Schema
    {
        return $schema->components([
            Section::make(__('mari.collection.section_basic'))
                ->columns(2)
                ->columnSpanFull()
                ->schema([
                    TextInput::make('name_ar')
                        ->label(__('mari.fields.name_ar'))
                        ->required()
                        ->maxLength(200)
                        ->live(onBlur: true),
                    TextInput::make('name_en')
                        ->label(__('mari.fields.name_en'))
                        ->maxLength(200)
                        ->live(onBlur: true)
                        ->afterStateUpdated(function (?string $state, Set $set, Get $get) {
                            if (blank($get('slug')) && filled($state)) {
                                $set('slug', Str::slug($state));
                            }
                        }),
                    TextInput::make('slug')
                        ->label(__('mari.fields.slug'))
                        ->required()
                        ->alphaDash()
                        ->maxLength(80)
                        ->unique(ignoreRecord: true)
                        ->helperText(__('mari.collection.slug_help')),
                    Select::make('default_access_level')
                        ->label(__('mari.fields.default_access_level'))
                        ->options(AccessLevel::class)
                        ->default(AccessLevel::Members)
                        ->required(),
                    Textarea::make('description_ar')->label(__('mari.fields.description_ar'))->rows(3),
                    Textarea::make('description_en')->label(__('mari.fields.description_en'))->rows(3),
                    Toggle::make('is_listed')->label(__('mari.fields.is_listed'))->default(true),
                    TextInput::make('sort')->label(__('mari.fields.sort'))->integer()->default(0),
                ]),

            Section::make(__('mari.collection.section_fields'))
                ->description(__('mari.collection.fields_help'))
                ->columnSpanFull()
                ->schema([
                    Repeater::make('field_schema')
                        ->hiddenLabel()
                        ->addActionLabel(__('mari.collection.add_field'))
                        ->reorderable()
                        ->collapsible()
                        ->cloneable()
                        ->defaultItems(0)
                        ->itemLabel(fn (array $state): ?string => trim(($state['label_ar'] ?? '').' · '.($state['key'] ?? ''), ' ·') ?: null)
                        ->mutateDehydratedStateUsing(fn (?array $state): array => array_values($state ?? []))
                        ->schema([
                            Grid::make(3)->schema([
                                TextInput::make('key')
                                    ->label(__('mari.collection.field_key'))
                                    ->required()
                                    ->regex(CustomFieldSchema::KEY_PATTERN)
                                    ->distinct()
                                    ->helperText(__('mari.collection.field_key_help')),
                                TextInput::make('label_ar')->label(__('mari.collection.field_label_ar'))->required(),
                                TextInput::make('label_en')->label(__('mari.collection.field_label_en')),
                                Select::make('type')
                                    ->label(__('mari.collection.field_type'))
                                    ->options(CustomFieldType::class)
                                    ->default(CustomFieldType::Text->value)
                                    ->required()
                                    ->live(),
                                TagsInput::make('options')
                                    ->label(__('mari.collection.field_options'))
                                    ->visible(fn (Get $get): bool => in_array($get('type'), [CustomFieldType::Select->value, CustomFieldType::Select], true))
                                    ->required(fn (Get $get): bool => in_array($get('type'), [CustomFieldType::Select->value, CustomFieldType::Select], true))
                                    ->columnSpan(2),
                                Toggle::make('required')->label(__('mari.collection.field_required'))->inline(false),
                                Toggle::make('filterable')->label(__('mari.collection.field_filterable'))->inline(false),
                                TextInput::make('help_ar')->label(__('mari.collection.field_help_ar')),
                            ]),
                        ]),
                ]),
        ]);
    }

    public static function table(Table $table): Table
    {
        return $table
            ->defaultSort('sort')
            ->columns([
                TextColumn::make('name_ar')->label(__('mari.fields.name_ar'))->searchable()->sortable()
                    ->description(fn (Collection $record) => $record->name_en),
                TextColumn::make('slug')->label(__('mari.fields.slug'))->badge()->color('gray'),
                TextColumn::make('items_count')->counts('items')->label(__('mari.collection.items_count'))->sortable()->numeric(),
                TextColumn::make('field_schema')
                    ->label(__('mari.collection.fields_count'))
                    ->state(fn (Collection $record): int => count($record->field_schema ?? [])),
                TextColumn::make('default_access_level')->label(__('mari.fields.default_access_level'))->badge(),
                IconColumn::make('is_listed')->label(__('mari.fields.is_listed'))->boolean(),
                TextColumn::make('updated_at')->label(__('mari.fields.updated_at'))->since()->sortable(),
            ])
            ->recordActions([
                EditAction::make(),
                DeleteAction::make(),
            ]);
    }

    public static function getPages(): array
    {
        return [
            'index' => Pages\ListCollections::route('/'),
            'create' => Pages\CreateCollection::route('/create'),
            'edit' => Pages\EditCollection::route('/{record}/edit'),
        ];
    }
}
