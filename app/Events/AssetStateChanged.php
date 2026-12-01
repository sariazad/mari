<?php

namespace App\Events;

use App\Enums\AssetState;
use Illuminate\Contracts\Events\ShouldDispatchAfterCommit;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class AssetStateChanged implements ShouldDispatchAfterCommit
{
    use Dispatchable, SerializesModels;

    public function __construct(
        public readonly string $assetId,
        public readonly AssetState $from,
        public readonly AssetState $to,
        public readonly ?string $reason = null,
    ) {}
}
