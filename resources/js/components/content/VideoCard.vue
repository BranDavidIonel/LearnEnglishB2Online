<template>
    <div class="card video-card">
        <h3>{{ $t('🎬 Recommended video') }}</h3>
        <div v-if="playing" class="video-frame">
            <iframe
                ref="player"
                :src="embedUrl"
                :allow="permissions"
                allowfullscreen
                referrerpolicy="strict-origin-when-cross-origin"
                :title="video.title"
            />
        </div>
        <div v-else class="video-thumb" @click="playing = true">
            <img :src="thumbnailUrl" :alt="video.title" loading="lazy" />
            <span class="play">▶</span>
        </div>
        <div class="row between wrap">
            <span>{{ video.title }}</span>
            <a
                :href="watchUrl"
                target="_blank"
                rel="noopener"
                @click="openOnYoutube"
            >
                {{ $t('Open on YouTube ↗') }}
            </a>
        </div>
        <form
            v-if="playing || opened"
            class="video-minutes"
            novalidate
            @submit.prevent="saveMinutes"
        >
            <label class="field">
                <span>{{ $t('Minutes you watched:') }}</span>
                <span class="row wrap">
                    <input
                        v-model.number="minutes"
                        type="number"
                        class="input"
                        :class="{ wrong: error }"
                        :min="1"
                        :max="maxMinutes"
                        inputmode="numeric"
                        :placeholder="$t('minutes')"
                        @input="edited = true"
                    />
                    <button
                        type="submit"
                        class="btn primary"
                        :disabled="saving || !validMinutes"
                    >
                        {{
                            $t('Add :xp XP ⚡', {
                                xp: validMinutes ? minutesXp : 0,
                            })
                        }}
                    </button>
                </span>
            </label>
            <p v-if="error" class="field-error">{{ error }}</p>
            <p v-else-if="counting" class="muted">
                {{ $t('⏱️ Counting while the video plays…') }}
            </p>
            <p v-else-if="counted >= minSeconds" class="muted">
                {{
                    opened && !playing
                        ? $t(
                              '⏱️ From opening YouTube until you came back: :time. Change it if it is not right.',
                              { time: countedText },
                          )
                        : $t(
                              '⏱️ Played from play to stop: :time. Change it if it is not right.',
                              { time: countedText },
                          )
                }}
            </p>
            <p v-else-if="watched" class="muted">
                {{
                    $t(
                        ':minutes min watched today with this video · +:xp XP ⚡',
                        {
                            minutes: watched,
                            xp: watched * xpPerMinute,
                        },
                    )
                }}
            </p>
            <p v-else class="muted">
                {{
                    $t(
                        'The minutes are filled in when you stop the video. :xp XP for every minute, up to :max minutes at a time.',
                        {
                            xp: xpPerMinute,
                            max: maxMinutes,
                        },
                    )
                }}
            </p>
        </form>
    </div>
</template>

<script lang="ts">
import type { PropType } from 'vue';
import { defineComponent, markRaw } from 'vue';
import { watchedVideo } from '@/api/progress';
import type { Video } from '@/types';
import { sfx } from '@/utils/sound';
import { toast } from '@/utils/toast';
import {
    duration,
    MIN_SECONDS,
    minutesOf,
    PLAYER,
    PlayClock,
    watchPlayer,
} from '@/utils/videoTime';

// XP of a minute watched and the most minutes noted at a time (config/learning.php, xp.video_*).
const XP_PER_MINUTE = 2;
const MAX_MINUTES = 60;

// What the YouTube player may use, as in YouTube's own embed code.
const PERMISSIONS =
    'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';

/**
 * A unit's recommended video. Only the thumbnail is shown at first: the (privacy-enhanced)
 * YouTube player is loaded after a click, so nothing is sent to YouTube before that.
 *
 * The minutes watched count for today's XP. A clock runs while the player plays and stops
 * when it is paused or ends, and the minutes are filled in from it (the learner can change
 * them); opened on YouTube instead, the time until the learner comes back to the page is
 * counted. Closing the card (the Videos window, another page) with counted minutes not
 * saved yet saves them.
 */
export default defineComponent({
    name: 'VideoCard',

    props: {
        video: { type: Object as PropType<Video>, required: true },
    },

    data() {
        return {
            playing: false,
            /** Opened on YouTube instead of here. */
            opened: false,
            permissions: PERMISSIONS,
            minutes: null as number | null,
            /** The learner typed the minutes: the clock no longer fills them in. */
            edited: false,
            /** Seconds counted by the clocks at the last stop, not saved yet. */
            counted: 0,
            /** The player is playing (the clock runs). */
            counting: false,
            /** Minutes already noted for this video since the page opened. */
            watched: 0,
            saving: false,
            error: '',
            xpPerMinute: XP_PER_MINUTE,
            maxMinutes: MAX_MINUTES,
            minSeconds: MIN_SECONDS,
            /** Time the embedded player played. */
            playClock: markRaw(new PlayClock()),
            /** Time away on YouTube, from the click until the page is seen again. */
            awayClock: markRaw(new PlayClock()),
            stopListening: null as (() => void) | null,
        };
    },

    computed: {
        validMinutes(): boolean {
            return (
                Number.isInteger(this.minutes) &&
                (this.minutes ?? 0) >= 1 &&
                (this.minutes ?? 0) <= MAX_MINUTES
            );
        },

        minutesXp(): number {
            return (this.minutes ?? 0) * XP_PER_MINUTE;
        },

        countedText(): string {
            return duration(this.counted);
        },

        embedUrl(): string {
            const origin =
                typeof window === 'undefined'
                    ? ''
                    : `&origin=${encodeURIComponent(window.location.origin)}`;

            return `https://www.youtube-nocookie.com/embed/${this.video.youtubeId}?autoplay=1&rel=0&cc_load_policy=1&cc_lang_pref=en&enablejsapi=1${origin}`;
        },

        thumbnailUrl(): string {
            return `https://i.ytimg.com/vi/${this.video.youtubeId}/hqdefault.jpg`;
        },

        watchUrl(): string {
            return `https://www.youtube.com/watch?v=${this.video.youtubeId}`;
        },
    },

    watch: {
        // Another unit's video: what was counted for this one is kept, then back to the thumbnail.
        'video.youtubeId'(): void {
            this.keepCounted();
            this.stopListening?.();
            this.stopListening = null;
            this.playClock = markRaw(new PlayClock());
            this.awayClock = markRaw(new PlayClock());
            this.playing = false;
            this.opened = false;
            this.minutes = null;
            this.edited = false;
            this.counted = 0;
            this.counting = false;
            this.watched = 0;
            this.error = '';
        },

        playing(now: boolean): void {
            if (now) {
                void this.$nextTick(() => this.listen());
            }
        },

        minutes(): void {
            this.error = '';
        },
    },

    mounted() {
        document.addEventListener('visibilitychange', this.onVisible);
        window.addEventListener('focus', this.onVisible);
    },

    beforeUnmount() {
        document.removeEventListener('visibilitychange', this.onVisible);
        window.removeEventListener('focus', this.onVisible);
        this.stopListening?.();
        this.keepCounted();
    },

    methods: {
        /** Follows the embedded player: the clock runs while it plays. */
        listen(): void {
            const iframe = this.$refs.player as HTMLIFrameElement | undefined;

            if (!iframe) {
                return;
            }

            this.stopListening?.();
            this.stopListening = watchPlayer(iframe, (state) =>
                this.onPlayer(state),
            );
        },

        onPlayer(state: number): void {
            if (state === PLAYER.playing || state === PLAYER.buffering) {
                this.playClock.start();
                this.counting = true;
                this.awayClock.stop();

                return;
            }

            if (this.playClock.running) {
                this.playClock.stop();
                this.counting = false;
                this.fillIn();
            }
        },

        openOnYoutube(): void {
            this.opened = true;
            this.playClock.stop();
            this.counting = false;
            this.awayClock.start();
        },

        /** Back on the page after YouTube: the time away is the time watched. */
        onVisible(): void {
            if (
                document.visibilityState !== 'visible' ||
                !this.awayClock.running
            ) {
                return;
            }

            this.awayClock.stop();
            this.fillIn();
        },

        /** The minutes from the clocks, unless the learner typed their own. */
        fillIn(): void {
            this.counted = this.playClock.seconds() + this.awayClock.seconds();
            const minutes = minutesOf(this.counted, MAX_MINUTES);

            if (minutes !== null && !this.edited) {
                this.minutes = minutes;
            }
        },

        async saveMinutes(): Promise<void> {
            if (!this.validMinutes || this.saving) {
                this.error = this.$t(
                    'Write a number of minutes from 1 to :max.',
                    {
                        max: MAX_MINUTES,
                    },
                );

                return;
            }

            const minutes = this.minutes ?? 0;
            this.saving = true;

            try {
                const answer = await watchedVideo(minutes);
                this.watched += minutes;
                this.minutes = null;
                this.edited = false;
                this.counted = 0;
                this.playClock.reset();
                this.awayClock.reset();
                sfx('ok');
                toast(`+${answer.xp} XP ⚡`);
            } catch {
                this.error = this.$t(
                    'The minutes were not saved. Check the connection and try again.',
                );
            } finally {
                this.saving = false;
            }
        },

        /** Leaving the video with minutes counted (or typed) and not saved: they are saved now. */
        keepCounted(): void {
            if (this.saving || !(this.playing || this.opened)) {
                return;
            }

            this.playClock.stop();
            this.awayClock.stop();
            this.fillIn();

            if (
                !this.validMinutes ||
                (!this.edited && this.counted < MIN_SECONDS)
            ) {
                return;
            }

            const minutes = this.minutes ?? 0;
            void watchedVideo(minutes)
                .then((answer) =>
                    toast(
                        this.$t('Video saved: :minutes min · +:xp XP ⚡', {
                            minutes,
                            xp: answer.xp,
                        }),
                    ),
                )
                .catch(() => null);
        },
    },
});
</script>
