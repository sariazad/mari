<div class="mx-auto max-w-md">
    <div class="mari-card p-8">
        <h1 class="text-2xl font-bold">{{ __('mari.auth.login') }}</h1>
        <p class="mt-1 text-sm text-slate-500">{{ __('mari.auth.login_hint') }}</p>

        <form wire:submit="login" class="mt-6 space-y-4">
            <div>
                <label for="email" class="block text-sm font-medium">{{ __('mari.user.email') }}</label>
                <input id="email" type="email" wire:model="email" autocomplete="username" dir="ltr" required
                       class="mt-1 w-full rounded-xl border-slate-300 px-4 py-2 focus:border-brand focus:ring-brand">
                @error('email') <p class="mt-1 text-sm text-red-600">{{ $message }}</p> @enderror
            </div>
            <div>
                <label for="password" class="block text-sm font-medium">{{ __('mari.user.password') }}</label>
                <input id="password" type="password" wire:model="password" autocomplete="current-password" required
                       class="mt-1 w-full rounded-xl border-slate-300 px-4 py-2 focus:border-brand focus:ring-brand">
                @error('password') <p class="mt-1 text-sm text-red-600">{{ $message }}</p> @enderror
            </div>
            <label class="flex items-center gap-2 text-sm">
                <input type="checkbox" wire:model="remember" class="rounded border-slate-300 text-brand focus:ring-brand">
                {{ __('mari.auth.remember') }}
            </label>
            <button type="submit" class="w-full rounded-xl bg-brand px-4 py-2.5 font-medium text-white hover:opacity-90" wire:loading.attr="disabled">
                {{ __('mari.auth.login') }}
            </button>
        </form>
    </div>
</div>
