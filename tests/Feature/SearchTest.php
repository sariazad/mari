<?php

namespace Tests\Feature;

use App\Enums\AccessLevel;
use App\Livewire\Portal\SearchPage;
use App\Models\Item;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Livewire\Livewire;
use Tests\TestCase;

class SearchTest extends TestCase
{
    use RefreshDatabase;

    public function test_arabic_variants_find_the_same_item(): void
    {
        Item::factory()->published()->access(AccessLevel::Public)->create([
            'title_ar' => 'حفلُ تخرّجِ الدفعةِ الأولى في جامعة الملك سعود',
        ]);

        foreach (['حفل تخرج', 'الدفعه الاولي', 'جامعة الملك', 'تخرّج'] as $query) {
            Livewire::test(SearchPage::class)
                ->set('query', $query)
                ->assertSee('حفلُ تخرّجِ الدفعةِ الأولى', escape: false);
        }
    }

    public function test_search_respects_access_and_publication(): void
    {
        Item::factory()->published()->access(AccessLevel::Members)->create(['title_ar' => 'محاضرة الأعضاء']);
        Item::factory()->access(AccessLevel::Public)->create(['title_ar' => 'محاضرة مسودة']);

        Livewire::test(SearchPage::class)
            ->set('query', 'محاضرة')
            ->assertDontSee('محاضرة الأعضاء')
            ->assertDontSee('محاضرة مسودة');

        Livewire::actingAs(User::factory()->create())
            ->test(SearchPage::class)
            ->set('query', 'محاضرة')
            ->assertSee('محاضرة الأعضاء')
            ->assertDontSee('محاضرة مسودة');
    }

    public function test_custom_field_values_are_searchable(): void
    {
        Item::factory()->published()->access(AccessLevel::Public)->create([
            'title_ar' => 'زيارة رسمية',
            'custom_fields' => ['category' => 'الزيارات الرسمية', 'tape_format' => 'U-matic'],
        ]);

        Livewire::test(SearchPage::class)->set('query', 'u-matic')->assertSee('زيارة رسمية');
    }
}
