<div class="space-y-8">
    <header>
        <h1 class="text-2xl font-bold">{{ __('mari.search.title') }}</h1>
        <div class="mt-4 max-w-2xl">
            <label for="search-input" class="sr-only">{{ __('mari.search.placeholder') }}</label>
            <input id="search-input" type="search" wire:model.live.debounce.400ms="query" autofocus
                   placeholder="{{ __('mari.search.placeholder') }}"
                   class="w-full rounded-xl border-slate-300 px-4 py-3 text-lg focus:border-brand focus:ring-brand">
            <p class="mt-2 text-xs text-slate-500">{{ __('mari.search.normalization_hint') }}</p>
        </div>
    </header>

    @if ($results === null)
        <p class="text-slate-500">{{ __('mari.search.prompt') }}</p>
    @elseif ($results->isEmpty())
        <p class="rounded-2xl bg-white p-8 text-center text-slate-500 ring-1 ring-slate-200">{{ __('mari.search.no_results', ['query' => $query]) }}</p>
    @else
        <p class="text-sm text-slate-500">{{ trans_choice('mari.search.results_count', $results->total(), ['count' => number_format($results->total())]) }}</p>
        <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            @foreach ($results as $item)
                <x-item-card :item="$item" wire:key="result-{{ $item->id }}" />
            @endforeach
        </div>
        <div>{{ $results->links() }}</div>
    @endif
</div>
