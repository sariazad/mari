<?php

namespace App\Filament\Widgets;

use App\Enums\AssetState;
use App\Models\Asset;
use App\Models\Item;
use Filament\Widgets\StatsOverviewWidget;
use Filament\Widgets\StatsOverviewWidget\Stat;

class PipelineStats extends StatsOverviewWidget
{
    protected static ?int $sort = 2;

    protected function getPollingInterval(): ?string
    {
        return '10s';
    }

    protected function getStats(): array
    {
        $inFlight = Asset::query()->whereIn('state', [
            AssetState::Uploaded->value,
            AssetState::Probing->value,
            AssetState::Transcoding->value,
            AssetState::Packaging->value,
            AssetState::Enriching->value,
        ])->count();

        $failed = Asset::query()->where('state', AssetState::Failed->value)->count();
        $ready = Asset::query()->where('state', AssetState::Ready->value)->count();
        $items = Item::query()->count();
        $withoutFiles = Item::query()->doesntHave('assets')->count();

        return [
            Stat::make(__('mari.stats.in_flight'), number_format($inFlight))
                ->icon('heroicon-o-cog-6-tooth')
                ->color($inFlight > 0 ? 'warning' : 'gray'),
            Stat::make(__('mari.stats.failed'), number_format($failed))
                ->icon('heroicon-o-exclamation-triangle')
                ->color($failed > 0 ? 'danger' : 'gray'),
            Stat::make(__('mari.stats.ready'), number_format($ready))
                ->icon('heroicon-o-check-circle')
                ->color('success'),
            Stat::make(__('mari.stats.digitized'), $items > 0 ? round(100 * ($items - $withoutFiles) / $items).'%' : '—')
                ->description(__('mari.stats.without_files', ['count' => number_format($withoutFiles)]))
                ->icon('heroicon-o-film'),
        ];
    }
}
