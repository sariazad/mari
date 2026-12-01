<?php

namespace Database\Seeders;

use App\Enums\AccessLevel;
use App\Models\Collection;
use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Str;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;

/**
 * Idempotent: safe to run on every deploy.
 */
class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();

        foreach ([User::ROLE_ADMIN, User::ROLE_EDITOR, User::ROLE_ARCHIVIST, User::ROLE_MEMBER] as $role) {
            Role::findOrCreate($role, 'web');
        }

        $this->seedAdmin();
        $this->seedCollections();
    }

    private function seedAdmin(): void
    {
        $email = (string) env('MARI_ADMIN_EMAIL', 'admin@ksu.edu.sa');
        $password = (string) env('MARI_ADMIN_PASSWORD', '');

        $admin = User::query()->where('email', $email)->first();

        if (! $admin) {
            if ($password === '') {
                $password = Str::password(16);
                $this->command?->warn("MARI_ADMIN_PASSWORD is empty — generated: {$password}");
            }

            $admin = User::query()->create([
                'name' => 'مدير المنصة',
                'email' => $email,
                'password' => $password,
                'locale' => 'ar',
            ]);
        }

        $admin->assignRole(User::ROLE_ADMIN);
    }

    private function seedCollections(): void
    {
        Collection::query()->firstOrCreate(['slug' => 'film-library'], [
            'name_ar' => 'المكتبة الفلمية',
            'name_en' => 'Film Library',
            'description_ar' => 'الأفلام والتسجيلات التاريخية لجامعة الملك سعود المحفوظة على أشرطة، وتُرقمن تباعًا.',
            'description_en' => "King Saud University's historical films and recordings on tape, being digitized progressively.",
            'default_access_level' => AccessLevel::Members,
            'sort' => 1,
            // Starting schema — edit the options in /admin to match the
            // catalogue's real categories and tape formats before importing.
            'field_schema' => [
                ['key' => 'category', 'label_ar' => 'التصنيف', 'label_en' => 'Category', 'type' => 'text', 'required' => false, 'filterable' => true],
                ['key' => 'tape_format', 'label_ar' => 'نوع الشريط', 'label_en' => 'Tape format', 'type' => 'text', 'required' => false, 'filterable' => true],
                ['key' => 'tape_number', 'label_ar' => 'رقم الشريط', 'label_en' => 'Tape number', 'type' => 'text', 'required' => false, 'filterable' => false],
                ['key' => 'production_year', 'label_ar' => 'سنة الإنتاج', 'label_en' => 'Production year', 'type' => 'year', 'required' => false, 'filterable' => true],
                ['key' => 'duration_minutes', 'label_ar' => 'المدة (دقيقة)', 'label_en' => 'Duration (min)', 'type' => 'number', 'required' => false, 'filterable' => false],
                ['key' => 'language', 'label_ar' => 'اللغة', 'label_en' => 'Language', 'type' => 'select', 'options' => ['العربية', 'الإنجليزية', 'أخرى'], 'required' => false, 'filterable' => true],
                ['key' => 'notes', 'label_ar' => 'ملاحظات', 'label_en' => 'Notes', 'type' => 'textarea', 'required' => false, 'filterable' => false],
            ],
        ]);

        Collection::query()->firstOrCreate(['slug' => 'lectures'], [
            'name_ar' => 'المحاضرات',
            'name_en' => 'Lectures',
            'default_access_level' => AccessLevel::Members,
            'sort' => 2,
            'field_schema' => [
                ['key' => 'speaker', 'label_ar' => 'المحاضر', 'label_en' => 'Speaker', 'type' => 'text', 'required' => false, 'filterable' => true],
                ['key' => 'college', 'label_ar' => 'الكلية', 'label_en' => 'College', 'type' => 'text', 'required' => false, 'filterable' => true],
                ['key' => 'recorded_on', 'label_ar' => 'تاريخ التسجيل', 'label_en' => 'Recorded on', 'type' => 'date', 'required' => false, 'filterable' => true],
            ],
        ]);

        Collection::query()->firstOrCreate(['slug' => 'events'], [
            'name_ar' => 'الفعاليات',
            'name_en' => 'Events',
            'default_access_level' => AccessLevel::Public,
            'sort' => 3,
            'field_schema' => [
                ['key' => 'venue', 'label_ar' => 'المكان', 'label_en' => 'Venue', 'type' => 'text', 'required' => false, 'filterable' => true],
                ['key' => 'event_date', 'label_ar' => 'تاريخ الفعالية', 'label_en' => 'Event date', 'type' => 'date', 'required' => false, 'filterable' => true],
            ],
        ]);
    }
}
