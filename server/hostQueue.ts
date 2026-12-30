// ------------------------------------------------------------
// Per-host request queue for the market-API middleware.
//
// Upstreams ban bursts, so requests to one host are spaced out. What the
// user is waiting for (quotes) must not sit behind a year of calendar days
// or price history on the same host, so tasks carry a priority; equal
// priorities keep their order.
// ------------------------------------------------------------

export interface HostPolicy {
    /** Minimum ms between two request starts (or after the previous one finished when concurrency is 1) */
    gapMs: number;
    /** Requests in flight at once */
    concurrency?: number;
    /** Cap on request starts in any 60 s window (free tiers) */
    perMinute?: number;
}

/** 0 = the user is looking at it (quotes, FX), 1 = default, 2 = background (calendar, history backfill) */
export type Priority = 0 | 1 | 2;

interface Task { run: () => Promise<void>; priority: Priority; seq: number }

export class HostQueue {
    private waiting: Task[] = [];
    private active = 0;
    private nextStart = 0;
    private starts: number[] = [];
    private seq = 0;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private policy: HostPolicy;

    constructor(policy: HostPolicy) {
        this.policy = policy;
    }

    get size(): number { return this.waiting.length + this.active; }

    add<T>(run: () => Promise<T>, priority: Priority = 1): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            this.waiting.push({ run: () => run().then(resolve, reject), priority, seq: this.seq++ });
            this.waiting.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
            this.pump();
        });
    }

    private delay(now: number): number {
        const { perMinute } = this.policy;
        let at = this.nextStart;
        if (perMinute) {
            this.starts = this.starts.filter(t => now - t < 60_000);
            if (this.starts.length >= perMinute) at = Math.max(at, this.starts[this.starts.length - perMinute] + 60_000);
        }
        return Math.max(0, at - now);
    }

    private pump(): void {
        const { gapMs, concurrency = 1 } = this.policy;
        while (this.waiting.length > 0 && this.active < concurrency) {
            const now = Date.now();
            const wait = this.delay(now);
            if (wait > 0) {
                // Re-check when the slot opens: a more urgent task may have arrived by then
                this.timer ??= setTimeout(() => { this.timer = null; this.pump(); }, wait);
                return;
            }
            const task = this.waiting.shift()!;
            this.active++;
            this.nextStart = now + gapMs;
            this.starts.push(now);
            task.run().finally(() => {
                this.active--;
                if (concurrency === 1) this.nextStart = Date.now() + gapMs;
                this.pump();
            });
        }
    }
}

/**
 * How long to leave a host alone after consecutive 429s: 1 min, 5 min, then
 * 30 min. Yahoo's bans last hours, and asking every minute keeps them alive.
 */
export const cooldownMs = (strikes: number): number => [60_000, 5 * 60_000, 30 * 60_000][Math.min(Math.max(strikes, 1), 3) - 1];
