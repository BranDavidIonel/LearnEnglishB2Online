// "Record yourself and listen back": works without any speech service.

import {
    claimMicrophone,
    isMobileDevice,
    microphoneInUse,
} from '@/utils/microphone';

// A recogniser that was just stopped needs a moment to give a phone's microphone back.
const HANDOVER_MS = 400;

/** True when this browser can record from the microphone. */
export function canRecord(): boolean {
    return (
        typeof navigator !== 'undefined' &&
        !!navigator.mediaDevices &&
        typeof window.MediaRecorder !== 'undefined'
    );
}

/** A finished recording. */
export interface RecordedAudio {
    blob: Blob;
    /** Object URL of the blob: whoever keeps it must URL.revokeObjectURL() it. */
    url: string;
    /** audio/webm, audio/ogg or audio/mp4 (without codecs). */
    mime: string;
    durationMs: number;
}

/** Voice at 48 kbit/s: clear speech, about 360 KB a minute (the server takes up to 2 MB). */
const VOICE_BITS_PER_SECOND = 48000;

/** The best audio type this browser records: Opus in WebM (Chrome), Ogg (Firefox), else MP4 (Safari). */
function preferredType(): string | undefined {
    const types = [
        'audio/webm;codecs=opus',
        'audio/ogg;codecs=opus',
        'audio/webm',
        'audio/mp4',
    ];

    return types.find(
        (type) =>
            typeof MediaRecorder.isTypeSupported === 'function' &&
            MediaRecorder.isTypeSupported(type),
    );
}

/** The type of a recording without its codecs; WebM audio is sometimes called video/webm. */
export function audioType(type: string): string {
    const bare = type.split(';')[0].trim().toLowerCase();

    if (bare === 'video/webm' || bare === '') {
        return 'audio/webm';
    }

    if (bare === 'video/mp4' || bare === 'audio/x-m4a') {
        return 'audio/mp4';
    }

    return bare;
}

export interface Recording {
    /** Ends the recording: onDone() then receives the audio. */
    stop: () => void;
    /** Ends the recording and throws it away (the component is going away). */
    cancel: () => void;
}

/**
 * Opens the microphone and records until stop() (or until maxMs, when given). onDone() receives
 * the audio with its real type, so a download is saved as .webm / .ogg / .m4a, not as .txt.
 * Rejects when the microphone cannot be opened (blocked, missing). On a phone or tablet a
 * recogniser that is listening is stopped first (see utils/microphone.ts).
 */
export async function startRecording(
    onDone: (audio: RecordedAudio) => void,
    maxMs = 0,
): Promise<Recording> {
    let stopNow = (): void => {};
    const phone = isMobileDevice();
    const handOver = phone && microphoneInUse();
    const release = claimMicrophone(() => stopNow());

    if (handOver) {
        await new Promise((resolve) => setTimeout(resolve, HANDOVER_MS));
    }

    let stream: MediaStream;

    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
        release();
        throw error;
    }

    const preferred = preferredType();
    let recorder: MediaRecorder;

    try {
        recorder = new MediaRecorder(stream, {
            ...(preferred ? { mimeType: preferred } : {}),
            audioBitsPerSecond: VOICE_BITS_PER_SECOND,
        });
    } catch {
        recorder = new MediaRecorder(stream);
    }

    const chunks: Blob[] = [];
    let keep = true;
    let began = Date.now();
    let limit: ReturnType<typeof setTimeout> | undefined;

    recorder.ondataavailable = (e) => {
        if (e.data.size) {
            chunks.push(e.data);
        }
    };
    recorder.onstop = () => {
        clearTimeout(limit);
        // Release the microphone: the browser stops showing it as in use.
        stream.getTracks().forEach((t) => t.stop());

        if (keep) {
            const mime = audioType(
                recorder.mimeType || chunks[0]?.type || preferred || '',
            );
            const blob = new Blob(chunks, { type: mime });
            onDone({
                blob,
                url: URL.createObjectURL(blob),
                mime,
                durationMs: Date.now() - began,
            });
        }
    };
    recorder.start();
    began = Date.now();

    const stop = (): void => {
        if (recorder.state === 'recording') {
            recorder.stop();

            // A phone's microphone is given back at once, so a recogniser can start right away
            // (the recorded audio still arrives in onstop).
            if (phone) {
                stream.getTracks().forEach((t) => t.stop());
            }
        }

        release();
    };
    stopNow = stop;

    if (maxMs > 0) {
        limit = setTimeout(stop, maxMs);
    }

    return {
        stop,
        cancel: () => {
            keep = false;
            stop();
        },
    };
}
