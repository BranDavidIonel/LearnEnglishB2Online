<?php

namespace App\Models;

use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * One recording of a Cambridge Speaking part. Deleting the row deletes the audio file.
 *
 * @property int $id
 * @property int $user_id
 * @property string $exam
 * @property string $test
 * @property int $part
 * @property string $path
 * @property string $mime
 * @property int $size
 * @property int|null $duration_ms
 * @property string|null $transcript
 * @property CarbonImmutable $created_at
 */
#[Fillable(['exam', 'test', 'part', 'path', 'mime', 'size', 'duration_ms', 'transcript'])]
class SpeakingRecording extends Model
{
    /** Where the audio files are, on the local (private) disk. */
    public const DISK = 'local';

    /** The audio types a browser records, with the extension of their files. */
    public const TYPES = [
        'audio/webm' => 'webm',
        'audio/ogg' => 'ogg',
        'audio/mp4' => 'm4a',
    ];

    /**
     * Copies an audio file to the learner's recordings and keeps its row.
     *
     * @param  array{duration_ms?: int|null, transcript?: string|null, created_at?: CarbonImmutable|null}  $extra
     */
    public static function keep(User $user, string $exam, string $test, int $part, string $file, string $mime, array $extra = []): self
    {
        $path = 'recordings/'.$user->id.'/'.Str::uuid().'.'.(self::TYPES[$mime] ?? 'webm');
        $stream = fopen($file, 'rb');
        $stored = $stream !== false && Storage::disk(self::DISK)->writeStream($path, $stream);

        if (is_resource($stream)) {
            fclose($stream);
        }

        if (! $stored) {
            throw new \RuntimeException("The recording could not be stored at {$path}.");
        }

        $recording = new self([
            'exam' => $exam,
            'test' => $test,
            'part' => $part,
            'path' => $path,
            'mime' => $mime,
            'size' => (int) filesize($file),
            'duration_ms' => $extra['duration_ms'] ?? null,
            'transcript' => trim((string) ($extra['transcript'] ?? '')) ?: null,
        ]);
        $recording->user()->associate($user);

        if (isset($extra['created_at'])) {
            $recording->created_at = $extra['created_at'];
        }

        $recording->save();

        return $recording;
    }

    /** True when the file starts like WebM / Matroska (EBML), Ogg or MP4 ("ftyp"). */
    public static function isAudioFile(string $path): bool
    {
        $head = (string) @file_get_contents($path, false, null, 0, 12);

        return str_starts_with($head, "\x1A\x45\xDF\xA3")
            || str_starts_with($head, 'OggS')
            || substr($head, 4, 4) === 'ftyp';
    }

    protected static function booted(): void
    {
        static::deleted(function (SpeakingRecording $recording): void {
            Storage::disk(self::DISK)->delete($recording->path);
        });
    }

    protected function casts(): array
    {
        return [
            'part' => 'integer',
            'size' => 'integer',
            'duration_ms' => 'integer',
        ];
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** The extension of the audio file (webm, ogg, m4a). */
    public function extension(): string
    {
        return self::TYPES[$this->mime] ?? 'webm';
    }

    /**
     * What the page shows.
     *
     * @return array{id: int, part: int, mime: string, ext: string, size: int, durationMs: int|null, transcript: string, createdAt: string, url: string}
     */
    public function toPage(): array
    {
        return [
            'id' => $this->id,
            'part' => $this->part,
            'mime' => $this->mime,
            'ext' => $this->extension(),
            'size' => $this->size,
            'durationMs' => $this->duration_ms,
            'transcript' => (string) $this->transcript,
            'createdAt' => $this->created_at->toIso8601String(),
            'url' => route('api.recordings.audio', $this->id),
        ];
    }
}
