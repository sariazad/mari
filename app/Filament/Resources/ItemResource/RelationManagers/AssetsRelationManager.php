<?php

namespace App\Filament\Resources\ItemResource\RelationManagers;

use App\Actions\Uploads\IssueUploadTicket;
use App\Enums\AssetState;
use App\Enums\RenditionState;
use App\Filament\Resources\AssetResource;
use App\Models\Asset;
use App\Models\Item;
use App\Pipeline\PipelineDispatcher;
use Filament\Actions\Action;
use Filament\Actions\EditAction;
use Filament\Forms\Components\TextInput;
use Filament\Notifications\Notification;
use Filament\Resources\RelationManagers\RelationManager;
use Filament\Schemas\Schema;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Table;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Number;

class AssetsRelationManager extends RelationManager
{
    protected static string $relationship = 'assets';

    public static function getTitle(Model $ownerRecord, string $pageClass): string
    {
        return __('mari.asset.plural');
    }

    /**
     * Called from the uploader (Alpine → $wire) once per file.
     */
    public function createUploadTicket(string $filename, int $size): string
    {
        /** @var Item $item */
        $item = $this->getOwnerRecord();

        return app(IssueUploadTicket::class)($item, auth()->user(), $filename, $size);
    }

    public function form(Schema $schema): Schema
    {
        return $schema->components([
            TextInput::make('label')->label(__('mari.asset.label'))->maxLength(120)
                ->helperText(__('mari.asset.label_help')),
            TextInput::make('position')->label(__('mari.fields.sort'))->integer()->minValue(0),
        ]);
    }

    public function table(Table $table): Table
    {
        return $table
            ->poll('5s')
            ->recordTitleAttribute('label')
            ->modifyQueryUsing(fn (Builder $query) => $query->with('renditions'))
            ->defaultSort('position')
            ->columns([
                TextColumn::make('label')
                    ->label(__('mari.asset.label'))
                    ->state(fn (Asset $record): string => $record->displayName())
                    ->description(fn (Asset $record): ?string => $record->original_filename),
                TextColumn::make('state')
                    ->label(__('mari.asset.state'))
                    ->badge()
                    ->tooltip(fn (Asset $record): ?string => $record->failure_reason),
                TextColumn::make('renditions')
                    ->label(__('mari.asset.renditions'))
                    ->state(fn (Asset $record): string => self::renditionSummary($record))
                    ->wrap(),
                TextColumn::make('duration_seconds')
                    ->label(__('mari.asset.duration'))
                    ->state(fn (Asset $record): string => $record->duration_seconds ? gmdate('H:i:s', (int) $record->duration_seconds) : '—'),
                TextColumn::make('height')
                    ->label(__('mari.asset.resolution'))
                    ->state(fn (Asset $record): string => $record->height ? "{$record->width}×{$record->height}".($record->is_interlaced ? 'i' : 'p') : '—'),
                TextColumn::make('size_bytes')
                    ->label(__('mari.asset.size'))
                    ->state(fn (Asset $record): string => $record->size_bytes ? Number::fileSize($record->size_bytes, 1) : '—'),
            ])
            ->headerActions([
                Action::make('upload')
                    ->label(__('mari.upload.button'))
                    ->icon('heroicon-o-cloud-arrow-up')
                    ->visible(fn (): bool => Gate::allows('upload', Asset::class))
                    ->modalHeading(__('mari.upload.heading'))
                    ->modalWidth('4xl')
                    ->modalSubmitAction(false)
                    ->modalCancelActionLabel(__('mari.common.close'))
                    ->modalContent(fn () => view('filament.uploader', [
                        'endpoint' => config('mari.uploads.endpoint'),
                        'allowed' => array_map(fn ($e) => '.'.$e, config('mari.uploads.allowed_extensions')),
                        'maxHuman' => Number::fileSize((int) config('mari.uploads.max_bytes')),
                    ])),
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
                Action::make('details')
                    ->label(__('mari.common.details'))
                    ->icon('heroicon-o-eye')
                    ->color('gray')
                    ->url(fn (Asset $record): string => AssetResource::getUrl('view', ['record' => $record])),
                EditAction::make(),
            ]);
    }

    public static function renditionSummary(Asset $asset): string
    {
        if ($asset->renditions->isEmpty()) {
            return '—';
        }

        return $asset->renditions
            ->map(fn ($r) => $r->label().' '.match ($r->state) {
                RenditionState::Done => '✓',
                RenditionState::Processing => $r->progress.'%',
                RenditionState::Failed => '✗',
                RenditionState::Pending => '…',
            })
            ->implode('  ');
    }
}
