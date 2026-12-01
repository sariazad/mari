<?php

namespace App\Filament\Resources;

use App\Filament\Resources\UserResource\Pages;
use App\Models\User;
use Filament\Actions\EditAction;
use Filament\Forms\Components\Select;
use Filament\Forms\Components\TextInput;
use Filament\Resources\Resource;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Schema;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Table;

class UserResource extends Resource
{
    protected static ?string $model = User::class;

    protected static string|\BackedEnum|null $navigationIcon = 'heroicon-o-users';

    protected static ?int $navigationSort = 80;

    public static function getNavigationGroup(): ?string
    {
        return __('mari.nav.group_system');
    }

    public static function getModelLabel(): string
    {
        return __('mari.user.singular');
    }

    public static function getPluralModelLabel(): string
    {
        return __('mari.user.plural');
    }

    public static function form(Schema $schema): Schema
    {
        return $schema->components([
            Section::make()
                ->columns(2)
                ->columnSpanFull()
                ->schema([
                    TextInput::make('name')->label(__('mari.user.name'))->required()->maxLength(200),
                    TextInput::make('email')->label(__('mari.user.email'))->email()->required()->unique(ignoreRecord: true),
                    TextInput::make('password')
                        ->label(__('mari.user.password'))
                        ->password()
                        ->revealable()
                        ->minLength(10)
                        ->required(fn (string $operation): bool => $operation === 'create')
                        ->dehydrated(fn (?string $state): bool => filled($state))
                        ->helperText(__('mari.user.password_help')),
                    Select::make('locale')
                        ->label(__('mari.user.locale'))
                        ->options(['ar' => 'العربية', 'en' => 'English'])
                        ->default('ar'),
                    Select::make('roles')
                        ->label(__('mari.user.roles'))
                        ->relationship('roles', 'name')
                        ->getOptionLabelFromRecordUsing(fn ($record) => __('mari.roles.'.$record->name))
                        ->multiple()
                        ->preload(),
                ]),
        ]);
    }

    public static function table(Table $table): Table
    {
        return $table
            ->columns([
                TextColumn::make('name')->label(__('mari.user.name'))->searchable()->sortable(),
                TextColumn::make('email')->label(__('mari.user.email'))->searchable(),
                TextColumn::make('roles.name')
                    ->label(__('mari.user.roles'))
                    ->badge()
                    ->formatStateUsing(fn (string $state): string => __('mari.roles.'.$state)),
                TextColumn::make('created_at')->label(__('mari.fields.created_at'))->since()->sortable(),
            ])
            ->recordActions([
                EditAction::make(),
            ]);
    }

    public static function getPages(): array
    {
        return [
            'index' => Pages\ListUsers::route('/'),
            'create' => Pages\CreateUser::route('/create'),
            'edit' => Pages\EditUser::route('/{record}/edit'),
        ];
    }
}
