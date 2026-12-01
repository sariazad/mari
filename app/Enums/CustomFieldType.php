<?php

namespace App\Enums;

use Filament\Support\Contracts\HasLabel;

enum CustomFieldType: string implements HasLabel
{
    case Text = 'text';
    case Textarea = 'textarea';
    case Number = 'number';
    case Date = 'date';
    case Year = 'year';
    case Select = 'select';
    case Boolean = 'boolean';

    public function getLabel(): string
    {
        return __('mari.field_type.'.$this->value);
    }
}
