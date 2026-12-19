// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vite-plus/test';
import { watchedVideo } from '@/api/progress';
import { trans } from '@/i18n';
import type { Replacements } from '@/i18n';
import { toast } from '@/utils/toast';
import { PLAYER, watchPlayer } from '@/utils/videoTime';
import VideoCard from './VideoCard.vue';

vi.mock('@/api/progress', () => ({ watchedVideo: vi.fn() }));
vi.mock('@/utils/sound', () => ({ sfx: vi.fn() }));
vi.mock('@/utils/toast', () => ({ toast: vi.fn() }));
vi.mock('@/utils/videoTime', async (original) => ({
    ...(await original<typeof import('@/utils/videoTime')>()),
    watchPlayer: vi.fn(() => () => undefined),
}));

const global = {
    mocks: {
        $t: (key: string, replacements?: Replacements) =>
            trans(key, replacements, 'en'),
    },
};

const video = { youtubeId: 'abc123', title: 'Conditionals in 5 minutes' };

let wrapper: VueWrapper | null = null;

function card(): VueWrapper {
    wrapper = mount(VideoCard, { props: { video }, global });

    return wrapper;
}

/** Starts the embedded player; returns what the player "says" to the card. */
async function play(page: VueWrapper): Promise<(state: number) => void> {
    await page.find('.video-thumb').trigger('click');
    await flushPromises();

    const call = vi.mocked(watchPlayer).mock.calls.at(-1);

    if (!call) {
        throw new Error('the card does not listen to the player');
    }

    return call[1];
}

function minutesField(page: VueWrapper): HTMLInputElement {
    return page.find('input[type="number"]').element as HTMLInputElement;
}

function setVisibility(state: DocumentVisibilityState): void {
    Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => state,
    });
    document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00Z'));
    vi.mocked(watchedVideo).mockResolvedValue({ xp: 24 } as never);
});

afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.useRealTimers();
    vi.clearAllMocks();
    setVisibility('visible');
});

describe('VideoCard minutes watched', () => {
    it('asks for the minutes only once the video was started, and follows the player', async () => {
        const page = card();
        expect(page.find('form.video-minutes').exists()).toBe(false);

        await play(page);
        expect(page.find('form.video-minutes').text()).toContain(
            'Minutes you watched:',
        );
        expect(watchPlayer).toHaveBeenCalledWith(
            page.find('iframe').element,
            expect.any(Function),
        );
        expect(page.find('iframe').attributes('src')).toContain(
            'enablejsapi=1',
        );
    });

    it('fills in the minutes played from play to stop, pauses left out', async () => {
        const page = card();
        const player = await play(page);

        player(PLAYER.playing);
        await flushPromises();
        expect(page.text()).toContain('Counting while the video plays');

        vi.advanceTimersByTime(7 * 60_000);
        player(PLAYER.paused);
        vi.advanceTimersByTime(30 * 60_000); // paused: not counted
        player(PLAYER.playing);
        vi.advanceTimersByTime(5 * 60_000 + 20_000);
        player(PLAYER.ended);
        await flushPromises();

        expect(minutesField(page).value).toBe('12');
        expect(page.text()).toContain('Played from play to stop: 12 min 20 s');
        expect(page.find('button[type="submit"]').text()).toBe('Add 24 XP ⚡');
    });

    it('fills in nothing for a video stopped within 30 seconds', async () => {
        const page = card();
        const player = await play(page);

        player(PLAYER.playing);
        vi.advanceTimersByTime(20_000);
        player(PLAYER.paused);
        await flushPromises();

        expect(minutesField(page).value).toBe('');
    });

    it('keeps the minutes the learner typed', async () => {
        const page = card();
        const player = await play(page);

        await page.find('input[type="number"]').setValue('4');
        player(PLAYER.playing);
        vi.advanceTimersByTime(9 * 60_000);
        player(PLAYER.paused);
        await flushPromises();

        expect(minutesField(page).value).toBe('4');
    });

    it('saves the minutes for today’s XP and counts again from zero', async () => {
        const page = card();
        const player = await play(page);

        player(PLAYER.playing);
        vi.advanceTimersByTime(12 * 60_000);
        player(PLAYER.paused);
        await flushPromises();
        await page.find('form').trigger('submit');
        await flushPromises();

        expect(watchedVideo).toHaveBeenCalledWith(12);
        expect(toast).toHaveBeenCalledWith('+24 XP ⚡');
        expect(page.find('form').text()).toContain(
            '12 min watched today with this video · +24 XP ⚡',
        );
        expect(minutesField(page).value).toBe('');

        player(PLAYER.playing);
        vi.advanceTimersByTime(3 * 60_000);
        player(PLAYER.paused);
        await flushPromises();
        expect(minutesField(page).value).toBe('3');
    });

    it('saves the counted minutes by itself when the video is closed without saving', async () => {
        const page = card();
        const player = await play(page);

        player(PLAYER.playing);
        vi.advanceTimersByTime(8 * 60_000 + 40_000);
        page.unmount();
        wrapper = null;
        await flushPromises();

        expect(watchedVideo).toHaveBeenCalledWith(9);
        expect(toast).toHaveBeenCalledWith('Video saved: 9 min · +24 XP ⚡');
    });

    it('saves nothing on closing when nothing was counted', async () => {
        const page = card();
        await play(page);
        page.unmount();
        wrapper = null;
        await flushPromises();

        expect(watchedVideo).not.toHaveBeenCalled();
    });

    it('counts the time away on YouTube until the page is seen again', async () => {
        const page = card();

        const link = page.find('a[target="_blank"]');
        // The click opens YouTube in a new tab: not in the test.
        link.element.addEventListener('click', (event) =>
            event.preventDefault(),
        );
        await link.trigger('click');
        setVisibility('hidden');
        vi.advanceTimersByTime(15 * 60_000 + 10_000);
        setVisibility('visible');
        await flushPromises();

        expect(minutesField(page).value).toBe('15');
        expect(page.text()).toContain(
            'From opening YouTube until you came back: 15 min 10 s',
        );
    });

    it('refuses minutes out of 1..60 without calling the server', async () => {
        const page = card();
        await play(page);

        await page.find('input[type="number"]').setValue('75');
        expect(
            page.find('button[type="submit"]').attributes('disabled'),
        ).toBeDefined();

        await page.find('form').trigger('submit');
        expect(watchedVideo).not.toHaveBeenCalled();
        expect(page.find('.field-error').text()).toBe(
            'Write a number of minutes from 1 to 60.',
        );
    });

    it('says so when the server did not take the minutes', async () => {
        vi.mocked(watchedVideo).mockRejectedValue(new Error('offline'));
        const page = card();
        await play(page);

        await page.find('input[type="number"]').setValue('5');
        await page.find('form').trigger('submit');
        await flushPromises();

        expect(page.find('.field-error').text()).toContain(
            'The minutes were not saved.',
        );
        expect(toast).not.toHaveBeenCalled();
    });
});
