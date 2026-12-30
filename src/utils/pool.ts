/** Run `worker` over `items` with at most `limit` in flight; resolves when all finish. */
export async function runPool<T>(items: T[], limit: number, worker: (item: T, index: number) => Promise<void>): Promise<void> {
    let next = 0;
    const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const i = next++;
            await worker(items[i], i);
        }
    });
    await Promise.all(lanes);
}

/** Shared concurrency limit: `limit(fn)` runs fn once fewer than `max` are active. */
export function createLimiter(max: number) {
    let active = 0;
    const waiting: (() => void)[] = [];
    return async function limit<T>(fn: () => Promise<T>): Promise<T> {
        if (active >= max) await new Promise<void>(resolve => waiting.push(resolve));
        active++;
        try {
            return await fn();
        } finally {
            active--;
            waiting.shift()?.();
        }
    };
}
