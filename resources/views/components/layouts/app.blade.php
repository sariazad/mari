<!DOCTYPE html>
<html lang="{{ app()->getLocale() }}" dir="{{ app()->getLocale() === 'ar' ? 'rtl' : 'ltr' }}">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="csrf-token" content="{{ csrf_token() }}">
    <title>{{ $title ?? __('mari.brand.name') }}</title>
    <style>
        :root {
            --mari-brand: {{ config('mari.brand.primary') }};
            --mari-accent: {{ config('mari.brand.accent') }};
        }
    </style>
    @vite(['resources/css/app.css', 'resources/js/app.js'])
    @livewireStyles
</head>
<body class="min-h-screen bg-slate-50 font-sans text-slate-900 antialiased">
    <a href="#main" class="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2">
        {{ __('mari.common.skip_to_content') }}
    </a>

    <header class="bg-brand text-white shadow">
        <div class="mx-auto flex max-w-7xl flex-wrap items-center gap-4 px-4 py-3">
            <a href="{{ route('portal.home') }}" class="flex items-center gap-3">
                <span class="grid h-10 w-10 place-items-center rounded-xl bg-white/15 text-xl font-bold">م</span>
                <span class="leading-tight">
                    <span class="block text-xl font-bold">{{ __('mari.brand.name') }}</span>
                    <span class="block text-xs text-white/75">{{ __('mari.brand.org') }}</span>
                </span>
            </a>

            <form action="{{ route('portal.search') }}" method="GET" role="search" class="order-last w-full md:order-none md:ms-6 md:w-auto md:flex-1">
                <label for="site-search" class="sr-only">{{ __('mari.search.placeholder') }}</label>
                <input id="site-search" type="search" name="q" value="{{ request('q') }}"
                       placeholder="{{ __('mari.search.placeholder') }}"
                       class="w-full rounded-xl border-0 bg-white/15 px-4 py-2 text-white placeholder-white/70 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-accent">
            </form>

            <nav class="ms-auto flex items-center gap-3 text-sm">
                <a href="{{ route('locale', app()->getLocale() === 'ar' ? 'en' : 'ar') }}" class="rounded-lg px-2 py-1 hover:bg-white/10">
                    {{ app()->getLocale() === 'ar' ? 'English' : 'العربية' }}
                </a>
                @auth
                    @if (auth()->user()->isStaff())
                        <a href="{{ url('/admin') }}" class="rounded-lg px-2 py-1 hover:bg-white/10">{{ __('mari.nav.admin') }}</a>
                    @endif
                    <form method="POST" action="{{ route('logout') }}">
                        @csrf
                        <button type="submit" class="rounded-lg px-2 py-1 hover:bg-white/10">{{ __('mari.auth.logout') }}</button>
                    </form>
                @else
                    <a href="{{ route('login') }}" class="rounded-lg bg-white px-3 py-1.5 font-medium text-brand hover:bg-white/90">{{ __('mari.auth.login') }}</a>
                @endauth
            </nav>
        </div>
    </header>

    <main id="main" class="mx-auto max-w-7xl px-4 py-8">
        {{ $slot }}
    </main>

    <footer class="mt-16 border-t border-slate-200 bg-white">
        <div class="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-6 text-sm text-slate-500">
            <span>© {{ now()->year }} {{ __('mari.brand.org') }}</span>
            <span>{{ __('mari.brand.tagline') }}</span>
        </div>
    </footer>

    @livewireScripts
</body>
</html>
