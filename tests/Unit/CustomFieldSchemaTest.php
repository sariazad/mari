<?php

namespace Tests\Unit;

use App\Support\CustomFieldSchema;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

class CustomFieldSchemaTest extends TestCase
{
    private function schema(): CustomFieldSchema
    {
        return CustomFieldSchema::fromArray([
            ['key' => 'tape_format', 'label_ar' => 'نوع الشريط', 'type' => 'select', 'options' => ['U-matic', 'Betacam'], 'required' => true],
            ['key' => 'production_year', 'label_ar' => 'سنة الإنتاج', 'type' => 'year'],
            ['key' => 'colour', 'label_ar' => 'ملون', 'type' => 'boolean'],
            ['key' => 'Bad Key!', 'label_ar' => 'ignored', 'type' => 'text'],
        ]);
    }

    public function test_invalid_keys_are_ignored(): void
    {
        $this->assertSame(['tape_format', 'production_year', 'colour'], array_column($this->schema()->fields(), 'key'));
    }

    public function test_values_are_validated_cast_and_unknown_keys_dropped(): void
    {
        $clean = $this->schema()->validate([
            'tape_format' => 'Betacam',
            'production_year' => '1985',
            'colour' => '1',
            'injected' => '<script>',
        ]);

        $this->assertSame(['tape_format' => 'Betacam', 'production_year' => 1985, 'colour' => true], $clean);
    }

    public function test_required_and_select_options_are_enforced(): void
    {
        try {
            $this->schema()->validate(['tape_format' => 'VHS', 'production_year' => '1700']);
            $this->fail('Expected validation to fail');
        } catch (ValidationException $e) {
            $this->assertArrayHasKey('custom_fields.tape_format', $e->errors());
            $this->assertArrayHasKey('custom_fields.production_year', $e->errors());
        }
    }
}
