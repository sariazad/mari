<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Physical/digital files attached to items and everything derived from them.
 * Storage keys are always ULID-based, never derived from user input.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('assets', function (Blueprint $table) {
            $table->ulid('id')->primary();
            $table->foreignUlid('item_id')->constrained()->cascadeOnDelete();
            $table->string('label')->nullable();            // e.g. "Tape A"
            $table->unsignedSmallInteger('position')->default(0);
            $table->string('state')->default('uploaded')->index();
            $table->text('failure_reason')->nullable();
            $table->unsignedInteger('attempts')->default(0);

            // Source (in the originals bucket)
            $table->string('source_key')->nullable();
            $table->string('original_filename')->nullable();
            $table->string('mime_type')->nullable();
            $table->unsignedBigInteger('size_bytes')->nullable();
            $table->char('sha256', 64)->nullable()->index();

            // Probe results
            $table->jsonb('probe')->nullable();
            $table->decimal('duration_seconds', 12, 3)->nullable();
            $table->unsignedInteger('width')->nullable();
            $table->unsignedInteger('height')->nullable();
            $table->decimal('display_aspect', 8, 5)->nullable();
            $table->decimal('frame_rate', 8, 3)->nullable();
            $table->boolean('is_interlaced')->default(false);
            $table->boolean('has_video')->default(true);
            $table->boolean('has_audio')->default(true);

            // Packaged output (in the renditions bucket, under {asset ulid}/)
            $table->string('hls_manifest')->nullable();     // cmaf/master.m3u8
            $table->string('dash_manifest')->nullable();    // cmaf/manifest.mpd
            $table->string('poster_path')->nullable();      // thumbs/poster.jpg
            $table->timestamp('playable_at')->nullable();
            $table->timestamp('ready_at')->nullable();

            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();

            $table->index(['item_id', 'position']);
        });

        Schema::create('asset_state_transitions', function (Blueprint $table) {
            $table->id();
            $table->foreignUlid('asset_id')->constrained()->cascadeOnDelete();
            $table->string('from_state')->nullable();
            $table->string('to_state');
            $table->text('reason')->nullable();
            $table->timestamp('created_at')->useCurrent();
            $table->index(['asset_id', 'id']);
        });

        Schema::create('renditions', function (Blueprint $table) {
            $table->id();
            $table->foreignUlid('asset_id')->constrained()->cascadeOnDelete();
            $table->unsignedSmallInteger('height');
            $table->unsignedSmallInteger('width');
            $table->unsignedInteger('video_kbps');
            $table->unsignedInteger('audio_kbps')->default(0);
            $table->string('encoder')->nullable();          // h264_nvenc | libx264
            $table->string('state')->default('pending');
            $table->unsignedTinyInteger('progress')->default(0);
            $table->string('intermediate_key')->nullable(); // deleted after packaging
            $table->text('error')->nullable();
            $table->timestamps();
            $table->unique(['asset_id', 'height']);
        });

        Schema::create('thumbnails', function (Blueprint $table) {
            $table->id();
            $table->foreignUlid('asset_id')->constrained()->cascadeOnDelete();
            $table->string('path');                         // relative to {asset ulid}/
            $table->decimal('at_seconds', 12, 3);
            $table->unsignedSmallInteger('width');
            $table->unsignedSmallInteger('height');
            $table->boolean('is_poster')->default(false);
            $table->timestamps();
        });

        Schema::create('sprites', function (Blueprint $table) {
            $table->id();
            $table->foreignUlid('asset_id')->unique()->constrained()->cascadeOnDelete();
            $table->string('image_path');
            $table->string('vtt_path');
            $table->unsignedSmallInteger('interval_seconds');
            $table->unsignedSmallInteger('columns');
            $table->unsignedSmallInteger('rows');
            $table->unsignedSmallInteger('tile_width');
            $table->unsignedSmallInteger('tile_height');
            $table->timestamps();
        });

        Schema::create('upload_tickets', function (Blueprint $table) {
            $table->id();
            $table->string('token_hash', 64)->unique();
            $table->ulid('asset_id')->unique();             // pre-allocated asset id
            $table->foreignUlid('item_id')->constrained()->cascadeOnDelete();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('label')->nullable();
            $table->string('original_filename')->nullable();
            $table->unsignedBigInteger('declared_size')->nullable();
            $table->timestamp('expires_at');
            $table->timestamp('started_at')->nullable();
            $table->timestamp('consumed_at')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('upload_tickets');
        Schema::dropIfExists('sprites');
        Schema::dropIfExists('thumbnails');
        Schema::dropIfExists('renditions');
        Schema::dropIfExists('asset_state_transitions');
        Schema::dropIfExists('assets');
    }
};
