<?php

namespace App\Enums;

use Filament\Support\Contracts\HasColor;
use Filament\Support\Contracts\HasLabel;

enum AccessLevel: string implements HasColor, HasLabel
{
    /** Anyone, no sign-in. */
    case Public = 'public';

    /** Any signed-in KSU member. */
    case Members = 'members';

    /** Members enrolled in the item's course (course_code). */
    case Course = 'course';

    /** Only users explicitly granted on the item. */
    case People = 'people';

    /** Only holders of a valid, unexpired share link. */
    case Link = 'link';

    public function getLabel(): string
    {
        return __('mari.access.'.$this->value);
    }

    public function getColor(): string
    {
        return match ($this) {
            self::Public => 'success',
            self::Members => 'info',
            self::Course, self::People => 'warning',
            self::Link => 'gray',
        };
    }

    /**
     * Levels that may appear in search results / listings for a viewer.
     * Restricted levels (course/people/link) are reachable by direct URL only
     * and still pass through ItemPolicy.
     *
     * @return list<string>
     */
    public static function listableFor(bool $authenticated): array
    {
        return $authenticated
            ? [self::Public->value, self::Members->value]
            : [self::Public->value];
    }
}
