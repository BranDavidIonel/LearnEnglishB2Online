<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The learner's own recordings of the Cambridge Speaking parts: every recording is kept
 * (a new one never replaces the old ones) until the learner deletes it. The audio file is
 * on the local disk (storage/app/private/recordings/{user}/), the row says where.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('speaking_recordings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('exam', 10);
            $table->string('test', 20);
            // The part of the Speaking paper, from 0 (Part 1).
            $table->unsignedTinyInteger('part');
            $table->string('path');
            // The audio type without codecs: audio/webm, audio/ogg, audio/mp4.
            $table->string('mime', 20);
            $table->unsignedInteger('size');
            $table->unsignedInteger('duration_ms')->nullable();
            // What the browser's speech recognition heard while recording (may be empty).
            $table->text('transcript')->nullable();
            $table->timestamps();
            $table->index(['user_id', 'exam', 'test']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('speaking_recordings');
    }
};
