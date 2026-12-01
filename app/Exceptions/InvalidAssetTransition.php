<?php

namespace App\Exceptions;

use App\Enums\AssetState;
use App\Models\Asset;
use DomainException;

class InvalidAssetTransition extends DomainException
{
    public static function between(Asset $asset, AssetState $from, AssetState $to): self
    {
        return new self(sprintf(
            'Asset %s cannot move from "%s" to "%s".',
            $asset->getKey(),
            $from->value,
            $to->value,
        ));
    }
}
