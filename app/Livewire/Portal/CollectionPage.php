<?php

namespace App\Livewire\Portal;

use App\Models\Collection;
use App\Models\Item;
use App\Support\ArabicNormalizer;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Layout;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

#[Layout('components.layouts.app')]
class CollectionPage extends Component
{
    use WithPagination;

    public Collection $collection;

    #[Url(as: 'q', except: '')]
    public string $query = '';

    public function mount(Collection $collection): void
    {
        Gate::authorize('view', $collection);
        $this->collection = $collection;
    }

    public function updatedQuery(): void
    {
        $this->resetPage();
    }

    public function render(): View
    {
        $user = auth()->user();
        $needle = ArabicNormalizer::normalize($this->query);

        $items = Item::query()
            ->listableFor($user)
            ->where('collection_id', $this->collection->getKey())
            ->when($needle !== '', function ($q) {
                // In-collection quick filter (catalog number / title); the global
                // search page uses Meilisearch with full normalization.
                $raw = trim($this->query);
                $q->where(fn ($w) => $w
                    ->where('title_ar', 'ilike', '%'.$raw.'%')
                    ->orWhere('title_en', 'ilike', '%'.$raw.'%')
                    ->orWhere('catalog_number', 'ilike', '%'.$raw.'%'));
            })
            ->with(['collection', 'primaryPlayableAsset'])
            ->orderByDesc('published_at')
            ->paginate(24);

        return view('livewire.portal.collection', [
            'items' => $items,
        ])->title($this->collection->name().' — '.__('mari.brand.name'));
    }
}
