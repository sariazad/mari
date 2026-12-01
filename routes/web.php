<?php

use App\Http\Controllers\LocaleController;
use App\Http\Controllers\LogoutController;
use App\Http\Controllers\ShareLinkController;
use App\Http\Controllers\TusHookController;
use App\Http\Middleware\InternalOnly;
use App\Livewire\Portal\CollectionPage;
use App\Livewire\Portal\Home;
use App\Livewire\Portal\ItemPage;
use App\Livewire\Portal\Login;
use App\Livewire\Portal\SearchPage;
use Illuminate\Support\Facades\Route;

// --- Public portal -------------------------------------------------------
Route::get('/', Home::class)->name('portal.home');
Route::get('/search', SearchPage::class)->name('portal.search');
Route::get('/c/{collection:slug}', CollectionPage::class)->name('portal.collection');
Route::get('/v/{item}', ItemPage::class)->name('portal.item');
Route::get('/s/{token}', ShareLinkController::class)
    ->where('token', '[A-Za-z0-9]{40}')
    ->middleware('throttle:30,1')
    ->name('portal.share');

Route::get('/locale/{locale}', LocaleController::class)->name('locale');

// --- Authentication (local accounts; SAML/OIDC module in phase 4) ---------
Route::get('/login', Login::class)->middleware('guest')->name('login');
Route::post('/logout', LogoutController::class)->middleware('auth')->name('logout');

// --- Internal service-to-service endpoints (Nginx :8081 only) -----------
Route::post('/internal/tus-hooks', TusHookController::class)
    ->middleware(InternalOnly::class)
    ->withoutMiddleware(['web'])
    ->name('internal.tus-hooks');
