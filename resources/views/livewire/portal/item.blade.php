<div class="space-y-8">
    <nav class="text-sm text-slate-500" aria-label="breadcrumb">
        <a href="{{ route('portal.home') }}" class="hover:text-brand">{{ __('mari.nav.home') }}</a>
        <span aria-hidden="true" class="mx-1">/</span>
        <a href="{{ route('portal.collection', $item->collection) }}" class="hover:text-brand">{{ $item->collection->name() }}</a>
    </nav>

    <div class="grid gap-8 lg:grid-cols-3">
        <div class="space-y-4 lg:col-span-2">
            @if ($player)
                {{-- wire:ignore: Video.js owns this DOM subtree. --}}
                <div class="mari-player-shell" wire:ignore wire:key="player-{{ $current->id }}">
                    <video
                        data-mari-player
                        class="video-js vjs-big-play-centered"
                        playsinline
                        @if ($player['poster']) poster="{{ $player['poster'] }}" @endif
                        data-hls="{{ $player['hls'] }}"
                        data-dash="{{ $player['dash'] }}"
                        @if ($player['thumbnails']) data-thumbnails="{{ $player['thumbnails'] }}" @endif
                    ></video>
                </div>

                @if ($playable->count() > 1)
                    <div class="flex flex-wrap gap-2" role="tablist" aria-label="{{ __('mari.item.parts') }}">
                        @foreach ($playable as $asset)
                            <a href="{{ route('portal.item', ['item' => $item, 'asset' => $asset->id]) }}"
                               role="tab"
                               aria-selected="{{ $asset->is($current) ? 'true' : 'false' }}"
                               class="rounded-full px-4 py-1.5 text-sm {{ $asset->is($current) ? 'bg-brand text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:ring-brand' }}">
                                {{ $asset->label ?: __('mari.item.part', ['n' => $loop->iteration]) }}
                            </a>
                        @endforeach
                    </div>
                @endif
            @elseif ($processing)
                <div class="grid aspect-video place-items-center rounded-2xl bg-slate-200 text-center text-slate-600" wire:poll.10s>
                    <div>
                        <svg class="mx-auto h-8 w-8 animate-spin text-brand" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" class="opacity-25"></circle>
                            <path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" stroke-width="3" stroke-linecap="round"></path>
                        </svg>
                        <p class="mt-3">{{ __('mari.item.processing') }}</p>
                    </div>
                </div>
            @else
                <div class="grid aspect-video place-items-center rounded-2xl bg-slate-200 p-6 text-center text-slate-600">
                    <p>{{ __('mari.item.not_digitized') }}</p>
                </div>
            @endif

            <h1 class="text-2xl font-bold md:text-3xl">{{ $item->title() }}</h1>

            @if (app()->getLocale() === 'ar' && $item->title_en)
                <p class="text-slate-500" dir="ltr" lang="en">{{ $item->title_en }}</p>
            @endif

            @if ($item->description())
                <div class="prose max-w-none whitespace-pre-line text-slate-700">{{ $item->description() }}</div>
            @endif
        </div>

        <aside class="space-y-4">
            <div class="mari-card p-5">
                <h2 class="mb-3 font-semibold">{{ __('mari.item.details') }}</h2>
                <dl class="space-y-3 text-sm">
                    @if ($item->catalog_number)
                        <div>
                            <dt class="text-slate-500">{{ __('mari.fields.catalog_number') }}</dt>
                            <dd class="font-medium" dir="ltr">{{ $item->catalog_number }}</dd>
                        </div>
                    @endif
                    <div>
                        <dt class="text-slate-500">{{ __('mari.collection.singular') }}</dt>
                        <dd class="font-medium">{{ $item->collection->name() }}</dd>
                    </div>
                    @foreach ($fields as $field)
                        <div>
                            <dt class="text-slate-500">{{ $field['label'] }}</dt>
                            <dd class="font-medium">{{ $field['value'] }}</dd>
                        </div>
                    @endforeach
                    @if ($current?->duration_seconds)
                        <div>
                            <dt class="text-slate-500">{{ __('mari.asset.duration') }}</dt>
                            <dd class="font-medium" dir="ltr">{{ gmdate('H:i:s', (int) $current->duration_seconds) }}</dd>
                        </div>
                    @endif
                    @if ($item->published_at)
                        <div>
                            <dt class="text-slate-500">{{ __('mari.fields.published_at') }}</dt>
                            <dd class="font-medium">{{ \App\Support\DualDate::format($item->published_at) }}</dd>
                        </div>
                    @endif
                    <div>
                        <dt class="text-slate-500">{{ __('mari.fields.access_level') }}</dt>
                        <dd><span class="mari-chip">{{ $item->access_level->getLabel() }}</span></dd>
                    </div>
                </dl>
            </div>

            @can('update', $item)
                <a href="{{ \App\Filament\Resources\ItemResource::getUrl('edit', ['record' => $item]) }}"
                   class="block rounded-xl bg-white px-4 py-3 text-center text-sm font-medium text-brand ring-1 ring-slate-200 hover:ring-brand">
                    {{ __('mari.item.edit_in_admin') }}
                </a>
            @endcan
        </aside>
    </div>
</div>
