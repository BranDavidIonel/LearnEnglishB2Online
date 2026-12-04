<?php

namespace App\Console\Commands;

use App\Models\SpeakingRecording;
use App\Models\User;
use App\Services\Content\ContentRepository;
use Carbon\CarbonImmutable;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;

/**
 * Adds an audio file recorded elsewhere (an old download, a phone's voice recorder) to the
 * recordings of a Cambridge Speaking part, as if it had been recorded on the page.
 * The file is copied; "Transcribe" on the page writes down its words later.
 */
#[Signature('recordings:import {exam : pet or fce} {test : e.g. pet-test1} {part : 1 to 4} {file : A WebM, Ogg or M4A file} {--email= : The account (default: the admin of config/learning.php)} {--duration= : Length in seconds} {--at= : When it was recorded, e.g. "2026-11-29 16:12"} {--transcript= : What was said, when known}')]
#[Description('Add an audio file to the recordings of a Cambridge Speaking part')]
class ImportRecording extends Command
{
    public function handle(ContentRepository $content): int
    {
        $email = (string) ($this->option('email') ?: config('learning.admin.email'));
        $user = User::query()->where('email', $email)->first();
        $exam = (string) $this->argument('exam');
        $test = (string) $this->argument('test');
        $part = (int) $this->argument('part') - 1;
        $file = (string) $this->argument('file');

        if ($user === null) {
            $this->error("No account with the email {$email}.");

            return self::FAILURE;
        }

        $tasks = null;

        foreach ($content->cambridgeExam($exam)['tests'] ?? [] as $item) {
            if (($item['id'] ?? null) === $test) {
                $tasks = $item['speaking']['tasks'] ?? null;
            }
        }

        if ($tasks === null) {
            $this->error("No Speaking paper for {$exam} / {$test}.");

            return self::FAILURE;
        }

        if ($part < 0 || $part >= count($tasks)) {
            $this->error('The part must be from 1 to '.count($tasks).'.');

            return self::FAILURE;
        }

        if (! is_file($file) || ! SpeakingRecording::isAudioFile($file)) {
            $this->error("Not a WebM, Ogg or MP4 audio file: {$file}");

            return self::FAILURE;
        }

        $head = (string) file_get_contents($file, false, null, 0, 12);
        $mime = str_starts_with($head, 'OggS') ? 'audio/ogg' : (substr($head, 4, 4) === 'ftyp' ? 'audio/mp4' : 'audio/webm');
        $seconds = $this->option('duration');
        $at = $this->option('at');

        $recording = SpeakingRecording::keep($user, $exam, $test, $part, $file, $mime, [
            'duration_ms' => is_numeric($seconds) ? (int) round((float) $seconds * 1000) : null,
            'transcript' => $this->option('transcript') !== null ? (string) $this->option('transcript') : null,
            'created_at' => is_string($at) && $at !== '' ? CarbonImmutable::parse($at) : null,
        ]);

        $this->info("Recording #{$recording->id} added to {$test}, part ".($part + 1)." ({$mime}, {$recording->size} bytes).");

        return self::SUCCESS;
    }
}
