<?php

namespace App\Livewire\Portal;

use App\Models\Collection;
use App\Models\Item;
use Illuminate\Contracts\View\View;
use Livewire\Attributes\Layout;
use Livewire\Component;

#[Layout('components.layouts.app')]
class Home extends Component
{
    public function render(): View
    {
        $user = auth()->user();

        $latest = Item::query()
            ->listableFor($user)
            ->with(['collection', 'primaryPlayableAsset'])
            ->orderByDesc('published_at')
            ->orderByDesc('updated_at')
            ->limit(12)
            ->get();

        $collections = Collection::query()
            ->where('is_listed', true)
            ->orderBy('sort')
            ->orderBy('name_ar')
            ->withCount(['items' => fn ($q) => $q->listableFor($user)])
            ->get();

        return view('livewire.portal.home', [
            'latest' => $latest,
            'collections' => $collections,
        ])->title(__('mari.brand.name').' — '.__('mari.brand.org'));
    }
}
