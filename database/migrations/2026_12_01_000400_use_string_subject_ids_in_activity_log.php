<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Audited models use two key types: bigint (collections, users) and ULID
 * (items, assets). nullableMorphs() created a bigint subject_id, which
 * rejects ULIDs. A varchar column holds both.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (DB::getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE activity_log ALTER COLUMN subject_id TYPE varchar(36) USING subject_id::varchar');

            return;
        }

        Schema::table('activity_log', function ($table) {
            $table->string('subject_id', 36)->nullable()->change();
        });
    }

    public function down(): void
    {
        // Not reversible once ULID subjects exist.
    }
};
