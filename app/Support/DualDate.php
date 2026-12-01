<?php

namespace App\Support;

use DateTimeInterface;
use IntlDateFormatter;

/**
 * Hijri (Umm al-Qura) + Gregorian date rendering, e.g.
 *   "10 جمادى الآخرة 1448 هـ · 1 ديسمبر 2026"
 */
final class DualDate
{
    public static function format(?DateTimeInterface $date, ?string $locale = null, bool $withTime = false): string
    {
        if ($date === null) {
            return '';
        }

        return self::hijri($date, $locale, $withTime).' · '.self::gregorian($date, $locale, $withTime);
    }

    public static function hijri(DateTimeInterface $date, ?string $locale = null, bool $withTime = false): string
    {
        $locale ??= app()->getLocale();
        $icu = ($locale === 'ar' ? 'ar_SA' : 'en_GB').'@calendar=islamic-umalqura;numbers=latn';

        return self::formatter($icu, IntlDateFormatter::TRADITIONAL, $withTime)->format($date) ?: '';
    }

    public static function gregorian(DateTimeInterface $date, ?string $locale = null, bool $withTime = false): string
    {
        $locale ??= app()->getLocale();
        $icu = ($locale === 'ar' ? 'ar_SA' : 'en_GB').'@calendar=gregorian;numbers=latn';

        return self::formatter($icu, IntlDateFormatter::GREGORIAN, $withTime)->format($date) ?: '';
    }

    private static function formatter(string $icu, int $calendar, bool $withTime): IntlDateFormatter
    {
        return new IntlDateFormatter(
            $icu,
            IntlDateFormatter::LONG,
            $withTime ? IntlDateFormatter::SHORT : IntlDateFormatter::NONE,
            config('app.timezone'),
            $calendar,
        );
    }
}
