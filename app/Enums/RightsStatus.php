<?php

namespace App\Enums;

use Filament\Support\Contracts\HasLabel;

enum RightsStatus: string implements HasLabel
{
    case Unknown = 'unknown';
    case UniversityOwned = 'university_owned';
    case Licensed = 'licensed';
    case ThirdParty = 'third_party';
    case PublicDomain = 'public_domain';
    case Restricted = 'restricted';

    public function getLabel(): string
    {
        return __('mari.rights.'.$this->value);
    }
}
