<?php

namespace App\Livewire\Portal;

use App\Media\MediaUrlSigner;
use App\Models\Asset;
use App\Models\Item;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Layout;
use Livewire\Attributes\Url;
use Livewire\Component;

#[Layout('components.layouts.app')]
class ItemPage extends Component
{
    public Item $item;

    #[Url(as: 'asset', except: '')]
    public string $assetId = '';

    public function mount(Item $item): void
    {
        $this->item = $item;

        if (Gate::denies('view', $item)) {
            if (! auth()->check()) {
                session()->put('url.intended', request()->fullUrl());
                $this->redirectRoute('login');
                $this->skipRender();

                return;
            }

            abort(403);
        }
    }

    public function render(MediaUrlSigner $signer): View
    {
        $item = $this->item->loadMissing(['collection', 'assets.sprite']);
        $playable = $item->assets->filter(fn (Asset $a) => $a->isPlayable())->values();
        $current = $playable->firstWhere('id', $this->assetId) ?? $playable->first();

        $player = null;
        if ($current) {
            $player = [
                'hls' => $signer->hls($current),
                'dash' => $signer->dash($current),
                'poster' => $signer->poster($current),
                'thumbnails' => $signer->spriteVtt($current),
            ];
        }

        $schema = $item->collection->schema();
        $fields = collect($schema->fields())
            ->map(fn (array $field) => [
                'label' => $schema->label($field),
                'value' => $schema->displayValue($field, $item->custom_fields[$field['key']] ?? null),
            ])
            ->filter(fn (array $row) => $row['value'] !== '—')
            ->values();

        return view('livewire.portal.item', [
            'item' => $item,
            'playable' => $playable,
            'current' => $current,
            'player' => $player,
            'fields' => $fields,
            'processing' => $item->assets->isNotEmpty() && $playable->isEmpty(),
        ])->title($item->title().' — '.__('mari.brand.name'));
    }
}
