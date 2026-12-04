<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\SpeakingRecording;
use App\Models\User;
use App\Services\Content\ContentRepository;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

/**
 * The learner's recordings of the Cambridge Speaking parts: kept on the server after every
 * "Stop", listed on the page, played and downloaded from here, deleted by the learner.
 * A recording is not progress: the answers carry no learner summary.
 */
class RecordingController extends Controller
{
    /** At most this many recordings per learner, so the disk cannot fill up. */
    public const MAX_PER_USER = 300;

    public function __construct(private readonly ContentRepository $content) {}

    public function store(Request $request, string $exam, string $test): JsonResponse
    {
        $tasks = $this->tasks($exam, $test);

        $data = $request->validate([
            'part' => ['required', 'integer', 'min:0', 'max:'.(count($tasks) - 1)],
            // The upload limit of PHP decides first; 10 MB is far more than 4 minutes of voice.
            'audio' => ['required', 'file', 'max:10240'],
            'mime' => ['required', 'string', Rule::in(array_keys(SpeakingRecording::TYPES))],
            'duration_ms' => ['nullable', 'integer', 'min:0', 'max:3600000'],
            'transcript' => ['nullable', 'string', 'max:20000'],
        ]);

        $user = $this->learner($request);
        abort_if(
            SpeakingRecording::query()->where('user_id', $user->id)->count() >= self::MAX_PER_USER,
            422,
            __('You have too many recordings. Delete some old ones first.'),
        );

        // The file's own bytes must be audio (WebM, Ogg or MP4), whatever the browser called it.
        abort_unless($this->isAudio((string) $request->file('audio')->getRealPath()), 422, __('The recording is not an audio file.'));

        $ext = SpeakingRecording::TYPES[$data['mime']];
        $path = $request->file('audio')->storeAs('recordings/'.$user->id, Str::uuid().'.'.$ext, SpeakingRecording::DISK);
        abort_if($path === false, 500);

        $recording = new SpeakingRecording([
            'exam' => $exam,
            'test' => $test,
            'part' => (int) $data['part'],
            'path' => $path,
            'mime' => $data['mime'],
            'size' => (int) $request->file('audio')->getSize(),
            'duration_ms' => $data['duration_ms'] ?? null,
            'transcript' => trim((string) ($data['transcript'] ?? '')) ?: null,
        ]);
        $recording->user()->associate($user);
        $recording->save();

        return response()->json(['recording' => $recording->toPage()]);
    }

    /** The audio, for the player (with seeking) and for the download (?download=1). */
    public function audio(Request $request, SpeakingRecording $recording): BinaryFileResponse
    {
        $this->ensureOwner($request, $recording);
        $disk = Storage::disk(SpeakingRecording::DISK);
        abort_unless($disk->exists($recording->path), 404);

        $name = sprintf('%s-part%d-%s.%s', $recording->test, $recording->part + 1, $recording->created_at->format('Y-m-d_H-i'), $recording->extension());

        return response()->file($disk->path($recording->path), [
            'Content-Type' => $recording->mime,
            'Content-Disposition' => ($request->boolean('download') ? 'attachment' : 'inline').'; filename="'.$name.'"',
            'Cache-Control' => 'private, max-age=86400',
        ]);
    }

    public function destroy(Request $request, SpeakingRecording $recording): JsonResponse
    {
        $this->ensureOwner($request, $recording);
        $recording->delete();

        return response()->json(['deleted' => true]);
    }

    /**
     * The parts of the Speaking paper of a test; an exam or a test that is not in the content is a 404.
     *
     * @return list<array<string, mixed>>
     */
    private function tasks(string $exam, string $test): array
    {
        foreach ($this->content->cambridgeExam($exam)['tests'] ?? [] as $item) {
            if (($item['id'] ?? null) === $test) {
                return array_values($item['speaking']['tasks'] ?? []);
            }
        }

        abort(404);
    }

    /** The first bytes of a WebM / Matroska (EBML), Ogg or MP4 ("ftyp") file. */
    private function isAudio(string $path): bool
    {
        $head = (string) @file_get_contents($path, false, null, 0, 12);

        return str_starts_with($head, "\x1A\x45\xDF\xA3")
            || str_starts_with($head, 'OggS')
            || substr($head, 4, 4) === 'ftyp';
    }

    /** Someone else's recording is a 404, as if it did not exist. */
    private function ensureOwner(Request $request, SpeakingRecording $recording): void
    {
        abort_unless($recording->user_id === $this->learner($request)->id, 404);
    }

    private function learner(Request $request): User
    {
        /** @var User */
        return $request->user();
    }
}
