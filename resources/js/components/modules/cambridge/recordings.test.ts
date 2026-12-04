import { describe, expect, it } from 'vitest';
import {
    aiReport,
    clock,
    extensionOf,
    fileBase,
} from '@/components/modules/cambridge/recordings';
import { encodeWav } from '@/utils/audio-file';

const task = {
    title: 'Part 1 — Interview',
    infoRo: '',
    prompts: ["What's your name?", 'Do you work or are you a student?'],
    usefulPhrases: [],
    model: 'My name is **Ana** and I live in Cluj.',
};

describe('recording files', () => {
    it('names a recording after the test, the part and the time, with the real extension', () => {
        expect(fileBase('pet-test1', 0, '2026-12-04T14:32:00')).toBe(
            'pet-test1-part1-2026-12-04_14-32',
        );
        expect(extensionOf('audio/mp4')).toBe('m4a');
        expect(extensionOf('audio/ogg')).toBe('ogg');
        expect(clock(83000)).toBe('1:23');
    });

    it('writes a WAV header a player understands', async () => {
        const wav = encodeWav(new Float32Array([0, 1, -1]), 16000);
        const view = new DataView(await wav.arrayBuffer());
        const text = (at: number): string =>
            String.fromCharCode(
                ...Array.from({ length: 4 }, (_, i) => view.getUint8(at + i)),
            );

        expect(wav.type).toBe('audio/wav');
        expect(text(0)).toBe('RIFF');
        expect(text(8)).toBe('WAVE');
        expect(view.getUint32(24, true)).toBe(16000);
        expect(view.getUint32(40, true)).toBe(6);
        expect(view.getInt16(46, true)).toBe(0x7fff);
    });

    it('gives an AI the questions, the transcript and what to assess', () => {
        const text = aiReport(
            {
                examName: 'B1 Preliminary (PET)',
                testName: 'Mock test 1',
                testId: 'pet-test1',
                locale: 'ro',
            },
            [
                {
                    part: 0,
                    task,
                    transcript: 'my name is bran i live in bucharest',
                    durationMs: 61000,
                    createdAt: '2026-12-04T14:32:00',
                    audioName: 'pet-test1-part1-2026-12-04_14-32.webm',
                },
            ],
        );

        expect(text).toContain('## Part 1 — Interview');
        expect(text).toContain("- What's your name?");
        expect(text).toContain('> my name is bran i live in bucharest');
        expect(text).toContain('My name is Ana and I live in Cluj.');
        expect(text).toContain('Grammar and Vocabulary');
        expect(text).toContain('explanations in Romanian');
    });
});
