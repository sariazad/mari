<?php

namespace App\Enums;

use Filament\Support\Contracts\HasColor;
use Filament\Support\Contracts\HasIcon;
use Filament\Support\Contracts\HasLabel;

enum AssetState: string implements HasColor, HasIcon, HasLabel
{
    case Uploaded = 'uploaded';
    case Probing = 'probing';
    case Transcoding = 'transcoding';
    case Packaging = 'packaging';
    case Enriching = 'enriching';
    case Ready = 'ready';
    case Failed = 'failed';

    /**
     * The explicit transition table. Anything not listed here is rejected by
     * App\Domain\Assets\AssetStateMachine. "failed" is reachable from every
     * in-flight state; "failed -> uploaded" is the retry path.
     *
     * @return array<string, list<self>>
     */
    public static function transitions(): array
    {
        return [
            self::Uploaded->value => [self::Probing, self::Failed],
            self::Probing->value => [self::Transcoding, self::Failed],
            self::Transcoding->value => [self::Packaging, self::Failed],
            self::Packaging->value => [self::Enriching, self::Failed],
            self::Enriching->value => [self::Ready, self::Failed],
            self::Ready->value => [],
            self::Failed->value => [self::Uploaded],
        ];
    }

    public function canTransitionTo(self $to): bool
    {
        return in_array($to, self::transitions()[$this->value], true);
    }

    public function isInFlight(): bool
    {
        return ! in_array($this, [self::Ready, self::Failed], true);
    }

    public function getLabel(): string
    {
        return __('mari.asset_state.'.$this->value);
    }

    public function getColor(): string
    {
        return match ($this) {
            self::Uploaded => 'gray',
            self::Probing, self::Transcoding, self::Packaging, self::Enriching => 'warning',
            self::Ready => 'success',
            self::Failed => 'danger',
        };
    }

    public function getIcon(): string
    {
        return match ($this) {
            self::Uploaded => 'heroicon-o-cloud-arrow-up',
            self::Probing => 'heroicon-o-magnifying-glass',
            self::Transcoding => 'heroicon-o-cog-6-tooth',
            self::Packaging => 'heroicon-o-archive-box',
            self::Enriching => 'heroicon-o-sparkles',
            self::Ready => 'heroicon-o-check-circle',
            self::Failed => 'heroicon-o-exclamation-triangle',
        };
    }
}
