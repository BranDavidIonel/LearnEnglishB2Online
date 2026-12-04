<?php

use App\Models\SpeakingRecording;
use App\Models\User;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Inertia\Testing\AssertableInertia as Assert;

beforeEach(function () {
    Storage::fake(SpeakingRecording::DISK);
    $this->user = User::factory()->create();
    $this->actingAs($this->user);
});

/** The start of a WebM file (EBML header, "webm" doc type), as Chrome records it. */
function webmFile(string $name = 'recording.webm'): UploadedFile
{
    $header = hex2bin('1a45dfa39f4286810142f7810142f2810442f381084282847765626d4287810442858102185380670100000000');

    return UploadedFile::fake()->createWithContent($name, $header.str_repeat("\0", 2000));
}

/** Sends a recording of a part, as the Speaking page does after "Stop". */
function sendRecording(int $part = 0, ?UploadedFile $file = null, string $test = 'pet-test1'): TestResponse
{
    return test()->post(route('api.cambridge.recordings.store', ['pet', $test]), [
        'part' => $part,
        'mime' => 'audio/webm',
        'duration_ms' => 83000,
        'transcript' => 'My name is Bran and I live in Romania.',
        'audio' => $file ?? webmFile(),
    ], ['Accept' => 'application/json']);
}

it('keeps every recording of a part on the server, the newest first on the page', function () {
    sendRecording(0)->assertOk()->assertJsonPath('recording.part', 0)->assertJsonPath('recording.ext', 'webm');
    sendRecording(0)->assertOk();
    sendRecording(2)->assertOk();

    expect(SpeakingRecording::query()->count())->toBe(3);
    $first = SpeakingRecording::query()->orderBy('id')->first();
    Storage::disk(SpeakingRecording::DISK)->assertExists($first->path);
    expect($first->path)->toStartWith('recordings/'.$this->user->id.'/')
        ->and($first->transcript)->toBe('My name is Bran and I live in Romania.')
        ->and($first->duration_ms)->toBe(83000);

    $this->get('/cambridge/pet/pet-test1/speaking')->assertOk()->assertInertia(fn (Assert $page) => $page
        ->component('cambridge/Speaking')
        ->has('recordings', 3)
        ->where('recordings.0.part', 2)
        ->where('recordings.2.id', $first->id)
        ->where('recordings.2.durationMs', 83000));

    $this->get('/cambridge/pet/pet-test2/speaking')->assertInertia(fn (Assert $page) => $page->has('recordings', 0));
});

it('plays and downloads a recording as audio, never as text', function () {
    $id = sendRecording(1)->json('recording.id');

    $play = $this->get(route('api.recordings.audio', $id))->assertOk()->assertHeader('Content-Type', 'audio/webm');
    expect($play->headers->get('Content-Disposition'))->toStartWith('inline; filename="pet-test1-part2-')->toEndWith('.webm"');

    $download = $this->get(route('api.recordings.audio', $id).'?download=1')->assertOk();
    expect($download->headers->get('Content-Disposition'))->toStartWith('attachment;');
});

it('deletes a recording with its file', function () {
    $id = sendRecording()->json('recording.id');
    $path = SpeakingRecording::query()->findOrFail($id)->path;

    $this->deleteJson(route('api.recordings.destroy', $id))->assertOk();

    expect(SpeakingRecording::query()->count())->toBe(0);
    Storage::disk(SpeakingRecording::DISK)->assertMissing($path);
});

it("keeps another learner's recordings out of reach", function () {
    $id = sendRecording()->json('recording.id');
    $this->actingAs(User::factory()->create());

    $this->get(route('api.recordings.audio', $id))->assertNotFound();
    $this->deleteJson(route('api.recordings.destroy', $id))->assertNotFound();
    $this->get('/cambridge/pet/pet-test1/speaking')->assertInertia(fn (Assert $page) => $page->has('recordings', 0));
    expect(SpeakingRecording::query()->count())->toBe(1);
});

it('refuses what is not a recording of a real part', function () {
    sendRecording(4)->assertUnprocessable()->assertJsonValidationErrors('part');
    sendRecording(0, UploadedFile::fake()->createWithContent('notes.webm', 'just some text'))->assertUnprocessable();
    sendRecording(0, null, 'pet-test9')->assertNotFound();

    expect(SpeakingRecording::query()->count())->toBe(0);
});

it('refuses a guest', function () {
    auth()->logout();

    $this->post(route('api.cambridge.recordings.store', ['pet', 'pet-test1']))->assertUnauthorized();
});

it('saves a transcript written later, only for the owner', function () {
    $id = sendRecording()->json('recording.id');

    $this->patchJson(route('api.recordings.update', $id), ['transcript' => '  I live in Bucharest.  ', 'duration_ms' => 5000])
        ->assertOk()->assertJsonPath('recording.transcript', 'I live in Bucharest.')
        ->assertJsonPath('recording.durationMs', 83000);

    $this->actingAs(User::factory()->create());
    $this->patchJson(route('api.recordings.update', $id), ['transcript' => 'x'])->assertNotFound();
    expect(SpeakingRecording::query()->findOrFail($id)->transcript)->toBe('I live in Bucharest.');
});

it('imports an audio file recorded elsewhere into a part', function () {
    $file = tempnam(sys_get_temp_dir(), 'rec');
    file_put_contents($file, webmFile()->getContent());

    $this->artisan('recordings:import', [
        'exam' => 'pet', 'test' => 'pet-test1', 'part' => 3, 'file' => $file,
        '--email' => $this->user->email, '--duration' => '88.4', '--at' => '2026-11-29 16:15',
    ])->assertSuccessful();

    $recording = SpeakingRecording::query()->sole();
    expect($recording->user_id)->toBe($this->user->id)
        ->and($recording->part)->toBe(2)
        ->and($recording->mime)->toBe('audio/webm')
        ->and($recording->duration_ms)->toBe(88400)
        ->and($recording->created_at->format('Y-m-d H:i'))->toBe('2026-11-29 16:15')
        ->and($recording->transcript)->toBeNull();
    Storage::disk(SpeakingRecording::DISK)->assertExists($recording->path);

    $this->artisan('recordings:import', ['exam' => 'pet', 'test' => 'pet-test1', 'part' => 5, 'file' => $file, '--email' => $this->user->email])->assertFailed();
    $this->artisan('recordings:import', ['exam' => 'pet', 'test' => 'pet-test1', 'part' => 1, 'file' => __FILE__, '--email' => $this->user->email])->assertFailed();
    expect(SpeakingRecording::query()->count())->toBe(1);
    unlink($file);
});
