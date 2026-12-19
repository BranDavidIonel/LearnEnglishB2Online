// How long a video was watched, to fill in the minutes for the XP by itself: the YouTube
// player embedded in the page says when it plays and when it stops (the messages its
// IFrame API uses, with enablejsapi=1), and a clock adds up the time it was playing.

/** States of the YouTube player, as its IFrame API numbers them. */
export const PLAYER = {
    unstarted: -1,
    ended: 0,
    playing: 1,
    paused: 2,
    buffering: 3,
    cued: 5,
} as const;

/** Under this many seconds nothing is filled in: a video started by mistake. */
export const MIN_SECONDS = 30;

/** Adds up the time between start() and stop(), as often as they come; Date.now() by default. */
export class PlayClock {
    private since: number | null = null;
    private counted = 0;

    constructor(private readonly now: () => number = () => Date.now()) {}

    get running(): boolean {
        return this.since !== null;
    }

    start(): void {
        this.since ??= this.now();
    }

    stop(): void {
        if (this.since !== null) {
            this.counted += this.now() - this.since;
            this.since = null;
        }
    }

    /** Whole seconds counted, the running stretch included. */
    seconds(): number {
        const running = this.since === null ? 0 : this.now() - this.since;

        return Math.floor((this.counted + running) / 1000);
    }

    /** Starts again from zero (after the minutes were saved); a running clock keeps running. */
    reset(): void {
        this.counted = 0;
        this.since = this.since === null ? null : this.now();
    }
}

/** The minutes to fill in for these seconds: rounded, 1 to max; null under MIN_SECONDS. */
export function minutesOf(seconds: number, max: number): number | null {
    if (seconds < MIN_SECONDS) {
        return null;
    }

    return Math.min(max, Math.max(1, Math.round(seconds / 60)));
}

/** "12 min 5 s", "40 s". */
export function duration(seconds: number): string {
    const min = Math.floor(seconds / 60);
    const sec = seconds % 60;

    return min ? `${min} min ${sec} s` : `${sec} s`;
}

/**
 * The player state carried by a message of the YouTube iframe ({event: "onStateChange",
 * info: 1} or {event: "infoDelivery", info: {playerState: 1, …}}, as a JSON string); null
 * for any other message.
 */
export function playerState(data: unknown): number | null {
    let message: unknown = data;

    if (typeof data === 'string') {
        try {
            message = JSON.parse(data);
        } catch {
            return null;
        }
    }

    if (!message || typeof message !== 'object') {
        return null;
    }

    const { event, info } = message as { event?: unknown; info?: unknown };

    if (event === 'onStateChange' && typeof info === 'number') {
        return info;
    }

    if (event === 'infoDelivery' && info && typeof info === 'object') {
        const state = (info as { playerState?: unknown }).playerState;

        return typeof state === 'number' ? state : null;
    }

    return null;
}

/** How often, and how many times, the page says it is listening until the player answers. */
const HELLO_EVERY = 250;
const HELLO_TRIES = 40;

let nextId = 1;

/**
 * Listens to the state of an embedded YouTube player (its URL has enablejsapi=1): the page
 * says it is listening, the player then sends its state on every change. Returns a function
 * that stops listening.
 */
export function watchPlayer(
    iframe: HTMLIFrameElement,
    onState: (state: number) => void,
): () => void {
    const id = nextId++;
    const target = new URL(iframe.src).origin;
    let answered = false;
    let tries = 0;

    const post = (message: Record<string, unknown>): void => {
        iframe.contentWindow?.postMessage(
            JSON.stringify({ ...message, id, channel: 'widget' }),
            target,
        );
    };

    const onMessage = (event: MessageEvent): void => {
        if (event.source !== iframe.contentWindow || event.origin !== target) {
            return;
        }

        if (!answered) {
            answered = true;
            post({
                event: 'command',
                func: 'addEventListener',
                args: ['onStateChange'],
            });
        }

        const state = playerState(event.data);

        if (state !== null) {
            onState(state);
        }
    };

    window.addEventListener('message', onMessage);

    const hello = setInterval(() => {
        if (answered || ++tries > HELLO_TRIES) {
            clearInterval(hello);

            return;
        }

        post({ event: 'listening' });
    }, HELLO_EVERY);

    return () => {
        clearInterval(hello);
        window.removeEventListener('message', onMessage);
    };
}
