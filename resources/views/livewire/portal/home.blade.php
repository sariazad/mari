<div class="space-y-12">
    <section class="rounded-3xl bg-gradient-to-l from-brand to-accent px-6 py-12 text-white shadow-lg md:px-12">
        <h1 class="text-3xl font-bold md:text-4xl">{{ __('mari.home.hero_title') }}</h1>
        <p class="mt-3 max-w-2xl text-white/85">{{ __('mari.home.hero_body') }}</p>
        <form action="{{ route('portal.search') }}" method="GET" class="mt-6 flex max-w-xl gap-2">
            <input type="search" name="q" required
                   placeholder="{{ __('mari.search.placeholder') }}"
                   aria-label="{{ __('mari.search.placeholder') }}"
                   class="flex-1 rounded-xl border-0 px-4 py-3 text-slate-900 focus:ring-2 focus:ring-white">
            <button type="submit" class="rounded-xl bg-white/20 px-5 py-3 font-medium hover:bg-white/30">{{ __('mari.search.button') }}</button>
        </form>
    </section>

    @if ($collections->isNotEmpty())
        <section>
            <h2 class="mb-4 text-xl font-bold">{{ __('mari.home.collections') }}</h2>
            <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                @foreach ($collections as $collection)
                    <a href="{{ route('portal.collection', $collection) }}" class="mari-card block p-5 hover:ring-brand">
                        <h3 class="font-semibold text-brand">{{ $collection->name() }}</h3>
                        @if ($collection->description())
                            <p class="mt-1 line-clamp-2 text-sm text-slate-600">{{ $collection->description() }}</p>
                        @endif
                        <p class="mt-3 text-xs text-slate-500">{{ trans_choice('mari.home.items_count', $collection->items_count, ['count' => number_format($collection->items_count)]) }}</p>
                    </a>
                @endforeach
            </div>
        </section>
    @endif

    <section>
        <h2 class="mb-4 text-xl font-bold">{{ __('mari.home.latest') }}</h2>
        @if ($latest->isEmpty())
            <p class="rounded-2xl bg-white p-8 text-center text-slate-500 ring-1 ring-slate-200">{{ __('mari.home.empty') }}</p>
        @else
            <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                @foreach ($latest as $item)
                    <x-item-card :item="$item" wire:key="latest-{{ $item->id }}" />
                @endforeach
            </div>
        @endif
    </section>
</div>
