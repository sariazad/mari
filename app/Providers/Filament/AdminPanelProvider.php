<?php

namespace App\Providers\Filament;

use App\Filament\Widgets\PipelineStats;
use App\Http\Middleware\SetLocale;
use Filament\FontProviders\LocalFontProvider;
use Filament\Http\Middleware\Authenticate;
use Filament\Http\Middleware\AuthenticateSession;
use Filament\Http\Middleware\DisableBladeIconComponents;
use Filament\Http\Middleware\DispatchServingFilamentEvent;
use Filament\Navigation\NavigationItem;
use Filament\Pages\Dashboard;
use Filament\Panel;
use Filament\PanelProvider;
use Filament\View\PanelsRenderHook;
use Filament\Widgets\AccountWidget;
use Illuminate\Cookie\Middleware\AddQueuedCookiesToResponse;
use Illuminate\Cookie\Middleware\EncryptCookies;
use Illuminate\Foundation\Http\Middleware\VerifyCsrfToken;
use Illuminate\Routing\Middleware\SubstituteBindings;
use Illuminate\Session\Middleware\StartSession;
use Illuminate\Support\Facades\Blade;
use Illuminate\View\Middleware\ShareErrorsFromSession;

class AdminPanelProvider extends PanelProvider
{
    public function panel(Panel $panel): Panel
    {
        return $panel
            ->default()
            ->id('admin')
            ->path('admin')
            ->login()
            ->brandName(fn (): string => __('mari.brand.admin'))
            ->colors([
                'primary' => config('mari.brand.primary', '#0b4a7d'),
            ])
            // Fonts are bundled by Vite (resources/js/admin.js) — no CDN, works offline.
            ->font('IBM Plex Sans Arabic', provider: LocalFontProvider::class)
            ->renderHook(PanelsRenderHook::HEAD_END, fn (): string => Blade::render("@vite('resources/js/admin.js')"))
            ->sidebarCollapsibleOnDesktop()
            ->discoverResources(in: app_path('Filament/Resources'), for: 'App\\Filament\\Resources')
            ->discoverPages(in: app_path('Filament/Pages'), for: 'App\\Filament\\Pages')
            ->pages([
                Dashboard::class,
            ])
            ->widgets([
                AccountWidget::class,
                PipelineStats::class,
            ])
            ->navigationItems([
                NavigationItem::make('portal')
                    ->label(fn (): string => __('mari.nav.portal'))
                    ->url(fn (): string => route('portal.home'), shouldOpenInNewTab: true)
                    ->icon('heroicon-o-globe-alt')
                    ->group(fn (): string => __('mari.nav.group_system'))
                    ->sort(90),
                NavigationItem::make('horizon')
                    ->label(fn (): string => __('mari.nav.horizon'))
                    ->url(fn (): string => url(config('horizon.path', 'horizon')), shouldOpenInNewTab: true)
                    ->icon('heroicon-o-queue-list')
                    ->group(fn (): string => __('mari.nav.group_system'))
                    ->sort(91),
            ])
            ->middleware([
                EncryptCookies::class,
                AddQueuedCookiesToResponse::class,
                StartSession::class,
                SetLocale::class,
                AuthenticateSession::class,
                ShareErrorsFromSession::class,
                VerifyCsrfToken::class,
                SubstituteBindings::class,
                DisableBladeIconComponents::class,
                DispatchServingFilamentEvent::class,
            ])
            ->authMiddleware([
                Authenticate::class,
            ]);
    }
}
