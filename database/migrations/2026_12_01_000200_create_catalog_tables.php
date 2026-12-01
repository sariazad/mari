<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Archival catalog: collections and items. An item is the catalog record and
 * may exist with no file at all (e.g. an undigitized tape).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('collections', function (Blueprint $table) {
            $table->id();
            $table->string('slug')->unique();
            $table->string('name_ar');
            $table->string('name_en')->nullable();
            $table->text('description_ar')->nullable();
            $table->text('description_en')->nullable();
            // Ordered list of custom-field definitions (see App\Support\CustomFieldSchema).
            $table->jsonb('field_schema')->default('[]');
            $table->string('default_access_level')->default('members');
            $table->boolean('is_listed')->default(true);
            $table->unsignedInteger('sort')->default(0);
            $table->timestamps();
        });

        Schema::create('items', function (Blueprint $table) {
            $table->ulid('id')->primary();
            $table->foreignId('collection_id')->constrained()->restrictOnDelete();
            $table->string('catalog_number')->nullable();
            $table->string('title_ar');
            $table->string('title_en')->nullable();
            $table->text('description_ar')->nullable();
            $table->text('description_en')->nullable();
            $table->jsonb('custom_fields')->default('{}');
            $table->string('rights_status')->default('unknown');
            $table->string('access_level')->default('members');
            $table->string('course_code')->nullable()->index();
            $table->string('workflow_state')->default('draft');
            $table->timestamp('published_at')->nullable();
            $table->timestamp('expires_at')->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();

            $table->unique(['collection_id', 'catalog_number']);
            $table->index(['workflow_state', 'published_at']);
            $table->index('access_level');
        });

        if (DB::getDriverName() === 'pgsql') {
            DB::statement('CREATE INDEX items_custom_fields_gin ON items USING GIN (custom_fields jsonb_path_ops)');
        }

        // access_level = people
        Schema::create('item_user', function (Blueprint $table) {
            $table->foreignUlid('item_id')->constrained()->cascadeOnDelete();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->timestamp('created_at')->useCurrent();
            $table->primary(['item_id', 'user_id']);
        });

        // access_level = course (filled by the LTI module in phase 4)
        Schema::create('course_memberships', function (Blueprint $table) {
            $table->id();
            $table->string('course_code');
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('role')->default('learner');
            $table->timestamps();
            $table->unique(['course_code', 'user_id']);
        });

        // access_level = link
        Schema::create('share_links', function (Blueprint $table) {
            $table->id();
            $table->foreignUlid('item_id')->constrained()->cascadeOnDelete();
            $table->string('token_hash', 64)->unique();
            $table->string('label')->nullable();
            $table->timestamp('expires_at');
            $table->timestamp('revoked_at')->nullable();
            $table->unsignedInteger('uses')->default(0);
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('share_links');
        Schema::dropIfExists('course_memberships');
        Schema::dropIfExists('item_user');
        Schema::dropIfExists('items');
        Schema::dropIfExists('collections');
    }
};
