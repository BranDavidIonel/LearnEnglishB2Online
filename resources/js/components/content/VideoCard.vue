<template>
    <div class="card video-card">
        <h3>{{ $t('🎬 Recommended video') }}</h3>
        <div v-if="playing" class="video-frame">
            <iframe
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
                @click="opened = true"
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
                <span>{{
                    $t('Stopped watching? Write how many minutes you watched:')
                }}</span>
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
                        ':xp XP for every minute, up to :max minutes at a time.',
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
import { defineComponent } from 'vue';
import { watchedVideo } from '@/api/progress';
import type { Video } from '@/types';
import { sfx } from '@/utils/sound';
import { toast } from '@/utils/toast';

// XP of a minute watched and the most minutes noted at a time (config/learning.php, xp.video_*).
const XP_PER_MINUTE = 2;
const MAX_MINUTES = 60;

// What the YouTube player may use, as in YouTube's own embed code.
const PERMISSIONS =
    'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';

/**
 * A unit's recommended video. Only the thumbnail is shown at first: the (privacy-enhanced)
 * YouTube player is loaded after a click, so nothing is sent to YouTube before that.
 * Once it plays (or is opened on YouTube), the learner notes the minutes watched when they
 * stop, and they count for today's XP.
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
            /** Minutes already noted for this video since the page opened. */
            watched: 0,
            saving: false,
            error: '',
            xpPerMinute: XP_PER_MINUTE,
            maxMinutes: MAX_MINUTES,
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

        embedUrl(): string {
            return `https://www.youtube-nocookie.com/embed/${this.video.youtubeId}?autoplay=1&rel=0&cc_load_policy=1&cc_lang_pref=en`;
        },

        thumbnailUrl(): string {
            return `https://i.ytimg.com/vi/${this.video.youtubeId}/hqdefault.jpg`;
        },

        watchUrl(): string {
            return `https://www.youtube.com/watch?v=${this.video.youtubeId}`;
        },
    },

    watch: {
        // Another unit's video: back to its thumbnail.
        'video.youtubeId'(): void {
            this.playing = false;
            this.opened = false;
            this.minutes = null;
            this.watched = 0;
            this.error = '';
        },

        minutes(): void {
            this.error = '';
        },
    },

    methods: {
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
    },
});
</script>
