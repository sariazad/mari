<?php

namespace App\Support;

use Normalizer;

/**
 * Arabic text normalization used identically at index time and query time,
 * so "إدارة", "اداره" and "الإدارةُ" all meet in the middle.
 *
 *  - Unicode NFKC (folds presentation forms ﻻ ﺍ … to base letters)
 *  - strip tashkeel / Quranic annotation marks and tatweel (ـ)
 *  - أ إ آ ٱ → ا,  ة → ه,  ى → ي
 *  - Arabic-Indic and Persian digits → ASCII
 *  - lower-case Latin, collapse whitespace
 */
final class ArabicNormalizer
{
    private const LETTERS = [
        'أ' => 'ا', 'إ' => 'ا', 'آ' => 'ا', 'ٱ' => 'ا',
        'ة' => 'ه',
        'ى' => 'ي',
    ];

    private const DIGITS = [
        '٠' => '0', '١' => '1', '٢' => '2', '٣' => '3', '٤' => '4',
        '٥' => '5', '٦' => '6', '٧' => '7', '٨' => '8', '٩' => '9',
        '۰' => '0', '۱' => '1', '۲' => '2', '۳' => '3', '۴' => '4',
        '۵' => '5', '۶' => '6', '۷' => '7', '۸' => '8', '۹' => '9',
    ];

    public static function normalize(?string $text): string
    {
        if ($text === null || $text === '') {
            return '';
        }

        if (class_exists(Normalizer::class)) {
            $text = Normalizer::normalize($text, Normalizer::FORM_KC) ?: $text;
        }

        // Harakat, superscript alef, Quranic marks.
        $text = preg_replace('/[\x{0610}-\x{061A}\x{064B}-\x{065F}\x{0670}\x{06D6}-\x{06ED}]/u', '', $text) ?? $text;

        // Tatweel.
        $text = str_replace("\u{0640}", '', $text);

        $text = strtr($text, self::LETTERS);
        $text = strtr($text, self::DIGITS);

        $text = mb_strtolower($text, 'UTF-8');
        $text = preg_replace('/\s+/u', ' ', $text) ?? $text;

        return trim($text);
    }
}
