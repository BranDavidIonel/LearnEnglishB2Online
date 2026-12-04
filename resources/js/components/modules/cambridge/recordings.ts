// The recordings of the Speaking parts: their shape, their file names and the Markdown file that
// asks an AI (Claude, ChatGPT…) to assess an answer. An AI chat reads text, not sound: the file
// carries the questions, the transcript of the answer and what to assess.
import { reactive } from 'vue';
import { store as storeRoute } from '@/routes/api/cambridge/recordings';
import { destroy, update } from '@/routes/api/recordings';
import type { SpeakingTask } from '@/types';
import { send, upload } from '@/utils/http';
import type { RecordedAudio } from '@/utils/recording';

/** A recording kept on the server (SpeakingRecording::toPage). */
export interface SavedRecording {
    id: number;
    /** The part of the paper, from 0. */
    part: number;
    mime: string;
    /** webm, ogg or m4a. */
    ext: string;
    size: number;
    durationMs: number | null;
    transcript: string;
    /** ISO 8601. */
    createdAt: string;
    /** The audio (add ?download=1 to download it). */
    url: string;
}

/** A recording the server has not taken yet (no connection): kept here, sent again on request. */
export interface UnsavedRecording {
    key: string;
    part: number;
    blob: Blob;
    url: string;
    mime: string;
    durationMs: number;
    transcript: string;
    createdAt: string;
    saving: boolean;
}

/** What an AI file needs to know about the test. */
export interface ReportContext {
    examName: string;
    testName: string;
    testId: string;
    /** "ro" asks for the explanations in Romanian. */
    locale: string;
}

/** What an AI file needs to know about one recording. */
export interface ReportTake {
    part: number;
    task: SpeakingTask;
    transcript: string;
    durationMs: number | null;
    createdAt: string;
    /** The name of the audio file, when the learner saves it next to the text. */
    audioName: string;
}

const EXTENSIONS: Record<string, string> = {
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/mp4': 'm4a',
};

export function extensionOf(mime: string): string {
    return EXTENSIONS[mime] ?? 'webm';
}

/** "2026-12-04_14-32" in the learner's time. */
export function stamp(iso: string): string {
    const d = new Date(iso);
    const two = (n: number): string => String(n).padStart(2, '0');

    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}`;
}

/** "pet-test1-part1-2026-12-04_14-32" (no extension). */
export function fileBase(testId: string, part: number, iso: string): string {
    return `${testId}-part${part + 1}-${stamp(iso)}`;
}

/** "1:23". */
export function clock(ms: number | null): string {
    if (ms === null) {
        return '–';
    }

    const seconds = Math.round(ms / 1000);

    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Strips the **bold** marks of the course texts. */
const plain = (text: string): string => text.replace(/\*\*/g, '');

function takeSection(take: ReportTake): string {
    const lines = [
        `## ${take.task.title}`,
        '',
        `Recorded: ${stamp(take.createdAt)
            .replace('_', ' ')
            .replace(
                /-(\d\d)$/,
                ':$1',
            )} · Length: ${clock(take.durationMs)} · Audio file: \`${take.audioName}\``,
        '',
        '### What the examiner asked',
        '',
        ...take.task.prompts.map((prompt) => `- ${plain(prompt)}`),
        '',
    ];

    if (take.task.sceneRo) {
        lines.push(
            `The photo (described in Romanian): ${plain(take.task.sceneRo)}`,
            '',
        );
    }

    lines.push('### My answer (automatic transcript)', '');

    if (take.transcript.trim()) {
        lines.push(`> ${take.transcript.trim()}`, '');
    } else {
        lines.push(
            `_No transcript: speech recognition was not available while I recorded. If you can listen to audio, the recording is \`${take.audioName}\`; otherwise ask me to type my answer._`,
            '',
        );
    }

    lines.push(
        '### Model answer from the course (for comparison only)',
        '',
        `> ${plain(take.task.model).replace(/\n+/g, ' ')}`,
        '',
    );

    return lines.join('\n');
}

/** The Markdown file for an AI: one or more recorded parts and the assessment asked for. */
export function aiReport(context: ReportContext, takes: ReportTake[]): string {
    const language =
        context.locale === 'ro'
            ? 'Write your explanations in Romanian; keep every English example, correction and the improved answer in English.'
            : 'Write your explanations in English.';

    return [
        `# Speaking practice · ${context.examName} · ${context.testName}`,
        '',
        `I am practising the Speaking paper of ${context.examName} on my own. Below is ${takes.length === 1 ? 'my answer to one part' : `my latest answer to each of ${takes.length} parts`}, as the browser's speech recognition wrote it down.`,
        '',
        '**About the transcript:** it was made automatically. A word that looks wrong or out of place may be a word I pronounced unclearly — treat those as possible pronunciation problems, not as my word choice. There is no punctuation from me: judge the sentences, not the commas.',
        '',
        ...takes.map(takeSection),
        '## What I would like from you',
        '',
        `Act as a Cambridge examiner for ${context.examName}. For each part:`,
        '',
        '1. Give a mark from 0 to 5 for **Grammar and Vocabulary**, **Discourse Management** and **Pronunciation** (only as far as the transcript lets you guess it), with one sentence explaining each mark.',
        '2. List my mistakes in a table: what I said → the correct form → a short reason.',
        '3. Did I answer every question, with a reason or an example, and was the answer long enough for this part?',
        '4. Rewrite my answer at the level of the exam, keeping as much of what I said as possible, and mark the words you changed in **bold**.',
        '5. Finish with the three things I should practise first.',
        '',
        language,
        '',
    ].join('\n');
}

export interface RecordingStore {
    saved: SavedRecording[];
    unsaved: UnsavedRecording[];
}

/**
 * The recordings of one test's Speaking paper, shared by all its parts (the parts' tabs come and
 * go, the recordings stay). A new recording is sent to the server at once; when that fails it
 * stays here, playable and downloadable, until it is sent again or thrown away.
 */
export function recordingStore(
    exam: string,
    test: string,
    saved: SavedRecording[],
) {
    const state = reactive<RecordingStore>({ saved: [...saved], unsaved: [] });

    async function push(key: string): Promise<boolean> {
        const item = state.unsaved.find((x) => x.key === key);

        if (!item || item.saving) {
            return false;
        }

        item.saving = true;
        const form = new FormData();
        form.append('part', String(item.part));
        form.append('mime', item.mime);
        form.append('duration_ms', String(Math.round(item.durationMs)));
        form.append('transcript', item.transcript);
        form.append('audio', item.blob, `recording.${extensionOf(item.mime)}`);

        try {
            const answer = await upload<{ recording: SavedRecording }>(
                storeRoute({ exam, test }),
                form,
            );
            state.saved.unshift(answer.recording);
            state.unsaved = state.unsaved.filter((x) => x.key !== key);
            URL.revokeObjectURL(item.url);

            return true;
        } catch {
            item.saving = false;

            return false;
        }
    }

    return {
        state,

        /** Keeps a new recording and sends it; resolves true once the server has it. */
        add(
            part: number,
            audio: RecordedAudio,
            transcript: string,
        ): Promise<boolean> {
            const key = `u${Date.now()}`;
            state.unsaved.unshift({
                key,
                part,
                blob: audio.blob,
                url: audio.url,
                mime: audio.mime,
                durationMs: audio.durationMs,
                transcript,
                createdAt: new Date().toISOString(),
                saving: false,
            });

            return push(key);
        },

        retry: push,

        /** Saves the transcript written later for a recording ("Transcribe"). */
        async setTranscript(
            id: number,
            transcript: string,
            durationMs: number,
        ): Promise<void> {
            const answer = await send<{ recording: SavedRecording }>(
                update(id),
                {
                    transcript,
                    duration_ms: Math.round(durationMs) || null,
                },
            );
            state.saved = state.saved.map((x) =>
                x.id === id ? answer.recording : x,
            );
        },

        /** Deletes a recording from the server. */
        async remove(id: number): Promise<void> {
            await send(destroy(id));
            state.saved = state.saved.filter((x) => x.id !== id);
        },

        /** Throws away a recording the server never got. */
        discard(key: string): void {
            const item = state.unsaved.find((x) => x.key === key);

            if (item) {
                URL.revokeObjectURL(item.url);
            }

            state.unsaved = state.unsaved.filter((x) => x.key !== key);
        },

        /** Frees the audio of the recordings that were never sent (the page goes away). */
        release(): void {
            state.unsaved.forEach((x) => URL.revokeObjectURL(x.url));
        },
    };
}

export type Recordings = ReturnType<typeof recordingStore>;
