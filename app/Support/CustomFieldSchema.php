<?php

namespace App\Support;

use App\Enums\CustomFieldType;
use Filament\Forms\Components\DatePicker;
use Filament\Forms\Components\Field;
use Filament\Forms\Components\Select;
use Filament\Forms\Components\Textarea;
use Filament\Forms\Components\TextInput;
use Filament\Forms\Components\Toggle;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Per-collection custom fields.
 *
 * Storage decision: items.custom_fields is a JSONB object keyed by field key,
 * with a GIN index; collections.field_schema holds the ordered definitions:
 *
 *   [{ "key": "tape_format", "label_ar": "نوع الشريط", "label_en": "Tape format",
 *      "type": "select", "options": ["U-matic", "Betacam"], "required": true,
 *      "filterable": true, "help_ar": null }]
 *
 * Values are validated against the schema on every write (Filament and API).
 */
final class CustomFieldSchema
{
    public const KEY_PATTERN = '/^[a-z][a-z0-9_]{0,47}$/';

    /** @param list<array<string, mixed>> $fields */
    private function __construct(private readonly array $fields) {}

    /** @param array<int, mixed> $definitions */
    public static function fromArray(array $definitions): self
    {
        $fields = [];

        foreach ($definitions as $definition) {
            if (! is_array($definition) || ! isset($definition['key']) || ! preg_match(self::KEY_PATTERN, (string) $definition['key'])) {
                continue;
            }

            $type = CustomFieldType::tryFrom((string) ($definition['type'] ?? 'text')) ?? CustomFieldType::Text;

            $fields[] = [
                'key' => (string) $definition['key'],
                'label_ar' => (string) ($definition['label_ar'] ?? $definition['key']),
                'label_en' => (string) ($definition['label_en'] ?? $definition['key']),
                'type' => $type,
                'options' => array_values(array_filter(array_map('strval', (array) ($definition['options'] ?? [])), fn ($o) => $o !== '')),
                'required' => (bool) ($definition['required'] ?? false),
                'filterable' => (bool) ($definition['filterable'] ?? false),
                'help_ar' => $definition['help_ar'] ?? null,
                'help_en' => $definition['help_en'] ?? null,
            ];
        }

        return new self($fields);
    }

    /** @return list<array<string, mixed>> */
    public function fields(): array
    {
        return $this->fields;
    }

    public function isEmpty(): bool
    {
        return $this->fields === [];
    }

    /** @return array<string, mixed>|null */
    public function field(string $key): ?array
    {
        foreach ($this->fields as $field) {
            if ($field['key'] === $key) {
                return $field;
            }
        }

        return null;
    }

    public function label(array $field, ?string $locale = null): string
    {
        $locale ??= app()->getLocale();

        return $locale === 'en' && $field['label_en'] !== '' ? $field['label_en'] : $field['label_ar'];
    }

    /**
     * Laravel validation rules keyed by field key.
     *
     * @return array<string, list<mixed>>
     */
    public function rules(): array
    {
        $rules = [];

        foreach ($this->fields as $field) {
            $base = $field['required'] ? ['required'] : ['nullable'];

            $rules[$field['key']] = array_merge($base, match ($field['type']) {
                CustomFieldType::Text => ['string', 'max:500'],
                CustomFieldType::Textarea => ['string', 'max:10000'],
                CustomFieldType::Number => ['numeric'],
                CustomFieldType::Date => ['date'],
                CustomFieldType::Year => ['integer', 'between:1800,2200'],
                CustomFieldType::Select => ['string', Rule::in($field['options'])],
                CustomFieldType::Boolean => ['boolean'],
            });
        }

        return $rules;
    }

    /**
     * Validates and casts values; unknown keys are dropped.
     *
     * @param  array<string, mixed>  $values
     * @return array<string, mixed>
     *
     * @throws ValidationException
     */
    public function validate(array $values): array
    {
        $validator = Validator::make($values, $this->rules());

        if ($validator->fails()) {
            throw ValidationException::withMessages(
                collect($validator->errors()->messages())
                    ->mapWithKeys(fn ($messages, $key) => ['custom_fields.'.$key => $messages])
                    ->all()
            );
        }

        $clean = [];
        foreach ($this->fields as $field) {
            $value = $values[$field['key']] ?? null;
            if ($value === null || $value === '') {
                continue;
            }

            $clean[$field['key']] = match ($field['type']) {
                CustomFieldType::Number => $value + 0,
                CustomFieldType::Year => (int) $value,
                CustomFieldType::Boolean => (bool) $value,
                CustomFieldType::Date => date('Y-m-d', strtotime((string) $value)),
                default => trim((string) $value),
            };
        }

        return $clean;
    }

    public function displayValue(array $field, mixed $value): string
    {
        if ($value === null || $value === '') {
            return '—';
        }

        return match ($field['type']) {
            CustomFieldType::Boolean => $value ? __('mari.common.yes') : __('mari.common.no'),
            CustomFieldType::Date => DualDate::format(new \DateTimeImmutable((string) $value)),
            default => (string) $value,
        };
    }

    /**
     * Filament form fields bound to custom_fields.{key}.
     *
     * @return list<Field>
     */
    public function formComponents(): array
    {
        $components = [];

        foreach ($this->fields as $field) {
            $name = 'custom_fields.'.$field['key'];
            $label = $this->label($field);
            $help = app()->getLocale() === 'en' ? ($field['help_en'] ?? null) : ($field['help_ar'] ?? null);

            $component = match ($field['type']) {
                CustomFieldType::Text => TextInput::make($name)->maxLength(500),
                CustomFieldType::Textarea => Textarea::make($name)->rows(3)->maxLength(10000)->columnSpanFull(),
                CustomFieldType::Number => TextInput::make($name)->numeric(),
                CustomFieldType::Year => TextInput::make($name)->integer()->minValue(1800)->maxValue(2200),
                CustomFieldType::Date => DatePicker::make($name)->native(false),
                CustomFieldType::Select => Select::make($name)->options(array_combine($field['options'], $field['options']) ?: [])->searchable(),
                CustomFieldType::Boolean => Toggle::make($name),
            };

            $component->label($label)->required($field['required']);

            if ($help) {
                $component->helperText($help);
            }

            $components[] = $component;
        }

        return $components;
    }
}
