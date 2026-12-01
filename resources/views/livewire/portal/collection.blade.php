<div class="space-y-8">
    <nav class="text-sm text-slate-500" aria-label="breadcrumb">
        <a href="{{ route('portal.home') }}" class="hover:text-brand">{{ __('mari.nav.home') }}</a>
        <span aria-hidden="true" class="mx-1">/</span>
        <span>{{ $collection->name() }}</span>
    </nav>

    <header class="flex flex-wrap items-end justify-between gap-4">
        <div>
            <h1 class="text-3xl font-bold text-brand">{{ $collection->name() }}</h1>
            @if ($collection->description())
                <p class="mt-2 max-w-3xl text-slate-600">{{ $collection->description() }}</p>
            @endif
        </div>
        <div class="w-full sm:w-80">
            <label for="collection-filter" class="sr-only">{{ __('mari.collection.filter') }}</label>
            <input id="collection-filter" type="search" wire:model.live.debounce.400ms="query"
                   placeholder="{{ __('mari.collection.filter') }}"
                   class="w-full rounded-xl border-slate-300 px-4 py-2 focus:border-brand focus:ring-brand">
        </div>
    </header>

    @if ($items->isEmpty())
        <p class="rounded-2xl bg-white p-8 text-center text-slate-500 ring-1 ring-slate-200">{{ __('mari.collection.empty') }}</p>
    @else
        <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            @foreach ($items as $item)
                <x-item-card :item="$item" wire:key="item-{{ $item->id }}" />
            @endforeach
        </div>

        <div>{{ $items->links() }}</div>
    @endif
</div>
