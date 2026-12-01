<?php

namespace App\Filament\Resources\ItemResource\Pages;

use App\Enums\WorkflowState;
use App\Filament\Resources\ItemResource;
use App\Filament\Resources\ItemResource\Pages\Concerns\ValidatesCustomFields;
use App\Models\Item;
use App\Support\DualDate;
use Filament\Actions\Action;
use Filament\Actions\ActionGroup;
use Filament\Actions\DeleteAction;
use Filament\Notifications\Notification;
use Filament\Resources\Pages\EditRecord;
use Illuminate\Support\Facades\Gate;

class EditItem extends EditRecord
{
    use ValidatesCustomFields;

    protected static string $resource = ItemResource::class;

    protected function mutateFormDataBeforeSave(array $data): array
    {
        return $this->applyCustomFieldSchema($data);
    }

    public function getSubheading(): ?string
    {
        /** @var Item $item */
        $item = $this->getRecord();

        $parts = [__('mari.fields.workflow_state').': '.$item->workflow_state->getLabel()];

        if ($item->published_at) {
            $parts[] = __('mari.fields.published_at').': '.DualDate::format($item->published_at, withTime: true);
        }

        return implode(' — ', $parts);
    }

    protected function getHeaderActions(): array
    {
        return [
            ...$this->workflowActions(),
            Action::make('open')
                ->label(__('mari.item.open_in_portal'))
                ->icon('heroicon-o-arrow-top-right-on-square')
                ->color('gray')
                ->url(fn (): string => route('portal.item', $this->getRecord()), shouldOpenInNewTab: true),
            ActionGroup::make([
                DeleteAction::make(),
            ]),
        ];
    }

    /**
     * draft → in_review → approved → published (and back). Each button is
     * shown only if the transition is allowed by the workflow graph AND by
     * ItemPolicy::transitionTo for the current user.
     *
     * @return list<Action>
     */
    private function workflowActions(): array
    {
        $actions = [];

        foreach (WorkflowState::cases() as $target) {
            $actions[] = Action::make('workflow_'.$target->value)
                ->label(__('mari.workflow.action_'.$target->value))
                ->color($target->getColor())
                ->icon(match ($target) {
                    WorkflowState::Draft => 'heroicon-o-arrow-uturn-left',
                    WorkflowState::InReview => 'heroicon-o-paper-airplane',
                    WorkflowState::Approved => 'heroicon-o-check-badge',
                    WorkflowState::Published => 'heroicon-o-globe-alt',
                })
                ->requiresConfirmation($target === WorkflowState::Published)
                ->visible(function () use ($target): bool {
                    /** @var Item $item */
                    $item = $this->getRecord();

                    return $item->workflow_state->canTransitionTo($target)
                        && Gate::allows('transitionTo', [$item, $target]);
                })
                ->action(function () use ($target): void {
                    /** @var Item $item */
                    $item = $this->getRecord();

                    Gate::authorize('transitionTo', [$item, $target]);
                    abort_unless($item->workflow_state->canTransitionTo($target), 422);

                    $item->workflow_state = $target;
                    if ($target === WorkflowState::Published && $item->published_at === null) {
                        $item->published_at = now();
                    }
                    $item->save();

                    $this->refreshFormData(['published_at']);

                    Notification::make()
                        ->title(__('mari.workflow.changed', ['state' => $target->getLabel()]))
                        ->success()
                        ->send();
                });
        }

        return $actions;
    }
}
