<?php

namespace Tests\Unit;

use App\Support\ArabicNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class ArabicNormalizerTest extends TestCase
{
    public static function cases(): array
    {
        return [
            'hamza on alef' => ['أحمد', 'احمد'],
            'hamza below alef' => ['إدارة', 'اداره'],
            'madda' => ['آداب', 'اداب'],
            'wasla' => ['ٱلعلم', 'العلم'],
            'taa marbuta' => ['جامعة', 'جامعه'],
            'alef maqsura' => ['مستشفى', 'مستشفي'],
            'tashkeel' => ['العِلْمُ نُورٌ', 'العلم نور'],
            'shadda + tanween' => ['محمّدٌ', 'محمد'],
            'tatweel' => ['جـــامعة', 'جامعه'],
            'arabic-indic digits' => ['حفل ١٤٠٥', 'حفل 1405'],
            'persian digits' => ['۱۹۸۵', '1985'],
            'latin lowercase + spaces' => ["  KSU   Film\tLibrary ", 'ksu film library'],
            'presentation forms (NFKC)' => ['ﻻ', 'لا'],
            'empty' => ['', ''],
        ];
    }

    #[DataProvider('cases')]
    public function test_normalizes(string $input, string $expected): void
    {
        $this->assertSame($expected, ArabicNormalizer::normalize($input));
    }

    public function test_query_and_document_forms_meet(): void
    {
        $document = ArabicNormalizer::normalize('حفلُ تخرّجِ الدفعةِ الأولى — جامعة الملك سعود');
        $query = ArabicNormalizer::normalize('حفل تخرج الدفعه الاولي');

        $this->assertStringContainsString($query, $document);
    }
}
