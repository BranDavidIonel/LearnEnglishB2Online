<template>
    <div>
        <div class="row wrap">
            <button
                type="button"
                class="btn"
                :class="{ rec: recording !== null }"
                :disabled="starting"
                @click="toggle"
            >
                {{
                    recording
                        ? $t('⏹ Stop recording')
                        : takes.length
                          ? $t('🎙 Record again')
                          : $t('🎙 Record yourself')
                }}
            </button>
            <span v-if="recording" class="muted small">
                🔴 {{ clock(elapsed) }} / {{ clock(maxMs) }}
                <template v-if="transcribing">
                    · {{ $t('the words are written down too') }}
                </template>
            </span>
        </div>

        <p v-if="!takes.length" class="muted small">
            {{
                $t(
                    'Every recording is saved when you stop it, and the earlier ones stay in the list below.',
                )
            }}
        </p>

        <ul v-else class="takes">
            <li v-for="take in takes" :key="take.key" class="take">
                <div class="row between wrap">
                    <strong class="small">
                        {{ when(take.createdAt) }} ·
                        {{ clock(take.durationMs) }}
                    </strong>
                    <span v-if="take.unsaved" class="small warn-text">
                        {{
                            take.unsaved.saving
                                ? $t('Saving…')
                                : $t('⚠ Not saved on the server yet')
                        }}
                    </span>
                    <span v-else class="small muted">✓ {{ $t('Saved') }}</span>
                </div>
                <audio controls preload="metadata" :src="take.src" />
                <details v-if="take.transcript" class="small">
                    <summary>{{ $t('📝 What the app heard') }}</summary>
                    <p>{{ take.transcript }}</p>
                </details>
                <div
                    v-if="transcribingKey === take.key"
                    class="row wrap actions small"
                >
                    <span>
                        📝 {{ $t('Writing down your words…') }}
                        {{ clock(progress) }} /
                        {{ clock(take.durationMs ?? total) }}
                    </span>
                    <button
                        type="button"
                        class="btn small"
                        @click="fileTranscription?.stop()"
                    >
                        ⏹ {{ $t('Stop') }}
                    </button>
                </div>
                <div class="row wrap actions">
                    <button
                        v-if="
                            take.id !== null &&
                            canTranscribeFile &&
                            !transcribingKey
                        "
                        type="button"
                        class="btn small"
                        :class="{ success: !take.transcript }"
                        :title="
                            $t(
                                'Plays the recording to the speech recognition and saves the words it hears. It takes as long as the recording.',
                            )
                        "
                        @click="transcribeTake(take)"
                    >
                        📝
                        {{
                            take.transcript
                                ? $t('Transcribe again')
                                : $t('Transcribe')
                        }}
                    </button>
                    <button
                        v-if="take.unsaved && !take.unsaved.saving"
                        type="button"
                        class="btn small success"
                        @click="retry(take.unsaved.key)"
                    >
                        {{ $t('↻ Try saving again') }}
                    </button>
                    <button
                        type="button"
                        class="btn small"
                        @click="downloadOriginal(take)"
                    >
                        ⬇ {{ $t('Audio') }} (.{{ take.ext }})
                    </button>
                    <button
                        type="button"
                        class="btn small"
                        :disabled="busy === take.key"
                        @click="downloadWav(take)"
                    >
                        ⬇ WAV
                    </button>
                    <button
                        type="button"
                        class="btn small"
                        :title="
                            $t(
                                'A text file with the questions and what you said, to give to Claude or ChatGPT for an assessment',
                            )
                        "
                        @click="downloadAi(take)"
                    >
                        🤖 {{ $t('For AI review') }} (.md)
                    </button>
                    <button
                        type="button"
                        class="btn small danger"
                        @click="remove(take)"
                    >
                        🗑 {{ $t('Delete') }}
                    </button>
                </div>
            </li>
        </ul>
    </div>
</template>

<script lang="ts">
import type { PropType } from 'vue';
import { defineComponent } from 'vue';
import { getLocale } from '@/i18n';
import type {
    ReportContext,
    Recordings,
    UnsavedRecording,
} from '@/components/modules/cambridge/recordings';
import {
    aiReport,
    clock,
    extensionOf,
    fileBase,
} from '@/components/modules/cambridge/recordings';
import type { SpeakingTask } from '@/types';
import { saveFile, toWav } from '@/utils/audio-file';
import type { Transcribing } from '@/utils/recognition';
import type { FileTranscription } from '@/utils/recognition';
import {
    canTranscribe,
    canTranscribeFile,
    isMicError,
    micError,
    transcribe,
    transcribeFile,
} from '@/utils/recognition';
import type { RecordedAudio, Recording } from '@/utils/recording';
import { startRecording } from '@/utils/recording';
import { toast } from '@/utils/toast';

/** A recording of the list, saved or not yet. */
interface Take {
    key: string;
    id: number | null;
    unsaved: UnsavedRecording | null;
    src: string;
    ext: string;
    durationMs: number | null;
    transcript: string;
    createdAt: string;
}

/** Four minutes: longer than any part of the exam, and under the server's upload limit. */
const MAX_MS = 4 * 60 * 1000;

/**
 * The learner's recordings of one Speaking part: record (saved on the server at "Stop"), every
 * earlier recording kept in a list to play, download or delete. Downloads: the audio as recorded,
 * a WAV, and a text file for an AI assessment.
 */
export default defineComponent({
    name: 'SpeakingRecordings',

    props: {
        store: { type: Object as PropType<Recordings>, required: true },
        part: { type: Number, required: true },
        task: { type: Object as PropType<SpeakingTask>, required: true },
        context: {
            type: Object as PropType<Omit<ReportContext, 'locale'>>,
            required: true,
        },
    },

    data() {
        return {
            recording: null as Recording | null,
            transcriber: null as Transcribing | null,
            transcribing: false,
            starting: false,
            began: 0,
            elapsed: 0,
            timer: undefined as ReturnType<typeof setInterval> | undefined,
            busy: '',
            // The recording whose words are being written down, its progress and its length.
            transcribingKey: '',
            fileTranscription: null as FileTranscription | null,
            progress: 0,
            total: 0,
            canTranscribeFile: canTranscribeFile(),
            alive: true,
            maxMs: MAX_MS,
        };
    },

    computed: {
        takes(): Take[] {
            const { saved, unsaved } = this.store.state;
            const fresh: Take[] = unsaved
                .filter((x) => x.part === this.part)
                .map((x) => ({
                    key: x.key,
                    id: null,
                    unsaved: x,
                    src: x.url,
                    ext: extensionOf(x.mime),
                    durationMs: x.durationMs,
                    transcript: x.transcript,
                    createdAt: x.createdAt,
                }));
            const kept: Take[] = saved
                .filter((x) => x.part === this.part)
                .map((x) => ({
                    key: `s${x.id}`,
                    id: x.id,
                    unsaved: null,
                    src: x.url,
                    ext: x.ext,
                    durationMs: x.durationMs,
                    transcript: x.transcript,
                    createdAt: x.createdAt,
                }));

            return [...fresh, ...kept];
        },
    },

    beforeUnmount() {
        this.alive = false;
        // Leaving the part (another tab) ends the recording, which is still kept and saved.
        this.recording?.stop();
        // A transcript being written ends too; what was heard so far is still saved.
        this.fileTranscription?.stop();
        clearInterval(this.timer);
    },

    methods: {
        clock,

        when(iso: string): string {
            return new Date(iso).toLocaleString(getLocale(), {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
            });
        },

        async toggle(): Promise<void> {
            if (this.recording) {
                this.recording.stop();

                return;
            }

            this.starting = true;

            try {
                const recording = await startRecording(this.finished, MAX_MS);

                if (!this.alive) {
                    recording.cancel();

                    return;
                }

                this.recording = recording;
                this.transcribing = canTranscribe();
                this.transcriber = this.transcribing ? transcribe() : null;
                this.began = Date.now();
                this.elapsed = 0;
                this.timer = setInterval(() => {
                    this.elapsed = Date.now() - this.began;
                }, 500);
            } catch {
                toast(micError('not-allowed').text, 'warn');
            } finally {
                this.starting = false;
            }
        },

        async finished(audio: RecordedAudio): Promise<void> {
            clearInterval(this.timer);
            const transcript = this.transcriber?.stop() ?? '';
            this.transcriber = null;
            this.recording = null;

            if (!(await this.store.add(this.part, audio, transcript))) {
                toast(
                    this.$t(
                        'The recording could not be saved on the server. It is kept on this page: try again or download it.',
                    ),
                    'warn',
                );
            }
        },

        async retry(key: string): Promise<void> {
            if (await this.store.retry(key)) {
                toast(this.$t('Recording saved ✓'));
            } else {
                toast(
                    this.$t(
                        'The recording could not be saved on the server. It is kept on this page: try again or download it.',
                    ),
                    'warn',
                );
            }
        },

        name(take: Take, ext: string): string {
            return `${fileBase(this.context.testId, this.part, take.createdAt)}.${ext}`;
        },

        async audioOf(take: Take): Promise<Blob> {
            if (take.unsaved) {
                return take.unsaved.blob;
            }

            const response = await fetch(take.src, {
                credentials: 'same-origin',
            });

            if (!response.ok) {
                throw new Error(`Audio ${response.status}`);
            }

            return response.blob();
        },

        downloadOriginal(take: Take): void {
            if (take.unsaved) {
                saveFile(take.unsaved.blob, this.name(take, take.ext));

                return;
            }

            // The server sends it as an attachment with its real name and type.
            const link = document.createElement('a');
            link.href = `${take.src}?download=1`;
            link.download = this.name(take, take.ext);
            document.body.append(link);
            link.click();
            link.remove();
        },

        async downloadWav(take: Take): Promise<void> {
            this.busy = take.key;

            try {
                saveFile(
                    await toWav(await this.audioOf(take)),
                    this.name(take, 'wav'),
                );
            } catch {
                toast(
                    this.$t(
                        'This browser could not convert the recording to WAV. Download the audio as it was recorded.',
                    ),
                    'warn',
                );
            } finally {
                this.busy = '';
            }
        },

        downloadAi(take: Take): void {
            const text = aiReport({ ...this.context, locale: getLocale() }, [
                {
                    part: this.part,
                    task: this.task,
                    transcript: take.transcript,
                    durationMs: take.durationMs,
                    createdAt: take.createdAt,
                    audioName: this.name(take, take.ext),
                },
            ]);
            saveFile(
                new Blob([text], { type: 'text/markdown;charset=utf-8' }),
                `${this.name(take, 'md').replace(/\.md$/, '')}-for-ai.md`,
            );

            if (!take.transcript) {
                toast(
                    this.$t(
                        'This recording has no transcript (speech recognition was not available), so the AI file has only the questions. Give the AI the audio file too, if it can listen.',
                    ),
                    'warn',
                );
            }
        },

        async transcribeTake(take: Take): Promise<void> {
            this.transcribingKey = take.key;
            this.progress = 0;
            this.total = 0;

            try {
                const audio = await this.audioOf(take);
                const job = transcribeFile(audio, (ms) => {
                    this.progress = ms;
                    this.total = job.durationMs();
                });
                this.fileTranscription = job;
                const text = await job.done;

                if (!text) {
                    toast(
                        this.$t(
                            'No English words were recognised in this recording.',
                        ),
                        'warn',
                    );

                    return;
                }

                await this.store.setTranscript(
                    take.id as number,
                    text,
                    job.durationMs(),
                );
                toast(this.$t('Transcript saved ✓'));
            } catch (error) {
                toast(
                    isMicError(error)
                        ? error.text
                        : this.$t(
                              'The words of this recording could not be written down.',
                          ),
                    'warn',
                );
            } finally {
                this.transcribingKey = '';
                this.fileTranscription = null;
            }
        },

        async remove(take: Take): Promise<void> {
            if (
                !window.confirm(
                    this.$t(
                        'Delete this recording? It cannot be brought back.',
                    ),
                )
            ) {
                return;
            }

            if (take.unsaved) {
                this.store.discard(take.unsaved.key);

                return;
            }

            try {
                await this.store.remove(take.id as number);
            } catch {
                // send() has already told the learner.
            }
        },
    },
});
</script>

<style scoped>
.takes {
    list-style: none;
    margin: 12px 0 0;
    padding: 0;
    display: grid;
    gap: 10px;
}

.take {
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px 12px;
    display: grid;
    gap: 8px;
}

.take audio {
    width: 100%;
    max-width: 420px;
    height: 36px;
}

.actions {
    gap: 6px;
}

.warn-text {
    color: var(--warn);
}
</style>
