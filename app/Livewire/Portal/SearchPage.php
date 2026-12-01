<?php

namespace App\Livewire\Portal;

use App\Enums\AccessLevel;
use App\Models\Item;
use App\Support\ArabicNormalizer;
use Illuminate\Contracts\View\View;
use Livewire\Attributes\Layout;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

#[Layout('components.layouts.app')]
class SearchPage extends Component
{
    use WithPagination;

    #[Url(as: 'q', except: '')]
    public string $query = '';

    public function updatedQuery(): void
    {
        $this->resetPage();
    }

    public function render(): View
    {
        $normalized = ArabicNormalizer::normalize(mb_substr($this->query, 0, 200));
        $results = null;

        if ($normalized !== '') {
            $user = auth()->user();

            $results = Item::search($normalized)
                ->whereIn('access_level', AccessLevel::listableFor($user !== null))
                // Defence in depth: the DB re-applies the live/listable rules.
                ->query(fn ($builder) => $builder->listableFor($user)->with(['collection', 'primaryPlayableAsset']))
                ->paginate(12);
        }

        return view('livewire.portal.search', [
            'results' => $results,
        ])->title(__('mari.search.title').' — '.__('mari.brand.name'));
    }
}
