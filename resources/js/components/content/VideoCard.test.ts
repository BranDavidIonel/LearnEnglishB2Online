// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { watchedVideo } from '@/api/progress';
import { trans } from '@/i18n';
import type { Replacements } from '@/i18n';
import { toast } from '@/utils/toast';
import VideoCard from './VideoCard.vue';

vi.mock('@/api/progress', () => ({ watchedVideo: vi.fn() }));
vi.mock('@/utils/sound', () => ({ sfx: vi.fn() }));
vi.mock('@/utils/toast', () => ({ toast: vi.fn() }));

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

afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.clearAllMocks();
});

describe('VideoCard minutes watched', () => {
    it('asks for the minutes only once the video was started', async () => {
        const page = card();
        expect(page.find('form.video-minutes').exists()).toBe(false);

        await page.find('.video-thumb').trigger('click');
        expect(page.find('form.video-minutes').text()).toContain(
            'Stopped watching? Write how many minutes you watched:',
        );
    });

    it('also asks after the video was opened on YouTube', async () => {
        const page = card();

        await page.find('a[target="_blank"]').trigger('click');
        expect(page.find('form.video-minutes').exists()).toBe(true);
    });

    it('saves the minutes for today’s XP: 2 XP a minute', async () => {
        vi.mocked(watchedVideo).mockResolvedValue({ xp: 24 } as never);
        const page = card();
        await page.find('.video-thumb').trigger('click');

        await page.find('input[type="number"]').setValue('12');
        expect(page.find('button[type="submit"]').text()).toBe('Add 24 XP ⚡');

        await page.find('form').trigger('submit');
        await flushPromises();

        expect(watchedVideo).toHaveBeenCalledWith(12);
        expect(toast).toHaveBeenCalledWith('+24 XP ⚡');
        expect(page.find('form').text()).toContain(
            '12 min watched today with this video · +24 XP ⚡',
        );
        expect(
            (page.find('input[type="number"]').element as HTMLInputElement)
                .value,
        ).toBe('');
    });

    it('refuses minutes out of 1..60 without calling the server', async () => {
        const page = card();
        await page.find('.video-thumb').trigger('click');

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
        await page.find('.video-thumb').trigger('click');

        await page.find('input[type="number"]').setValue('5');
        await page.find('form').trigger('submit');
        await flushPromises();

        expect(page.find('.field-error').text()).toContain(
            'The minutes were not saved.',
        );
        expect(toast).not.toHaveBeenCalled();
    });
});
