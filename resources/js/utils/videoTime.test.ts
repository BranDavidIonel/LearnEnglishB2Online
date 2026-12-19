import { describe, expect, it } from 'vite-plus/test';
import { duration, minutesOf, playerState, PlayClock } from './videoTime';

describe('PlayClock', () => {
    it('adds up the stretches between start and stop', () => {
        let now = 0;
        const clock = new PlayClock(() => now);

        clock.start();
        now = 90_000;
        clock.start(); // already running: nothing changes
        now = 120_000;
        clock.stop();
        now = 500_000; // stopped: not counted
        clock.stop();
        clock.start();
        now = 530_500;

        expect(clock.running).toBe(true);
        expect(clock.seconds()).toBe(150);

        clock.reset();
        now = 540_500;
        expect(clock.seconds()).toBe(10);
    });
});

describe('minutesOf', () => {
    it('rounds to whole minutes, at least 1 and at most the cap, nothing under 30 s', () => {
        expect(minutesOf(29, 60)).toBeNull();
        expect(minutesOf(30, 60)).toBe(1);
        expect(minutesOf(149, 60)).toBe(2);
        expect(minutesOf(150, 60)).toBe(3);
        expect(minutesOf(3 * 3600, 60)).toBe(60);
    });
});

describe('duration', () => {
    it('reads as minutes and seconds', () => {
        expect(duration(40)).toBe('40 s');
        expect(duration(740)).toBe('12 min 20 s');
    });
});

describe('playerState', () => {
    it('reads the state from the messages of the YouTube player', () => {
        expect(playerState('{"event":"onStateChange","info":2}')).toBe(2);
        expect(
            playerState(
                '{"event":"infoDelivery","info":{"playerState":1,"currentTime":12.5}}',
            ),
        ).toBe(1);
        expect(playerState({ event: 'onStateChange', info: 0 })).toBe(0);
    });

    it('ignores any other message', () => {
        expect(playerState('{"event":"onReady"}')).toBeNull();
        expect(
            playerState('{"event":"infoDelivery","info":{"volume":50}}'),
        ).toBeNull();
        expect(playerState('not json')).toBeNull();
        expect(playerState(null)).toBeNull();
    });
});
