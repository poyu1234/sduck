import { describe, it, expect } from 'vitest';
import { hashKey, hydratePersistCache, persistExpire, persistFresh, persistGet, persistSet, pruneEntries, resultCache } from './persistCache';

describe('persistent cache without IndexedDB (node)', () => {
    it('works as a plain in-memory cache', async () => {
        await hydratePersistCache();
        persistSet('api:series:AAA:1y', [1, 2, 3], 1000);
        expect(persistFresh('api:series:AAA:1y', 500, 1400)).toEqual([1, 2, 3]);
        expect(persistFresh('api:series:AAA:1y', 500, 1600)).toBeUndefined();
        expect(persistGet('api:series:AAA:1y')?.data).toEqual([1, 2, 3]); // stale copy stays for fallbacks
        persistExpire('api:');
        expect(persistGet('api:series:AAA:1y')?.timestamp).toBe(0);
    });

    it('keeps computed results by signature', () => {
        const cache = resultCache<{ v: number }>('test', 60_000);
        const signature = JSON.stringify({ holdings: ['AAA', 'BBB'], bucket: 1 });
        expect(cache.has(signature)).toBe(false);
        cache.set(signature, { v: 1 });
        expect(cache.get(signature)).toEqual({ v: 1 });
        expect(cache.has(signature.replace('BBB', 'CCC'))).toBe(false);
    });

    it('hashes long signatures to short distinct keys', () => {
        const a = hashKey('x'.repeat(5000) + 'a');
        const b = hashKey('x'.repeat(5000) + 'b');
        expect(a).not.toBe(b);
        expect(a.length).toBeLessThan(24);
        expect(hashKey('same')).toBe(hashKey('same'));
    });
});

describe('pruneEntries', () => {
    it('drops old entries and anything past the cap, oldest first', () => {
        const now = 100 * 86400000;
        const entries: [string, { timestamp: number }][] = [
            ['old', { timestamp: now - 20 * 86400000 }],
            ['a', { timestamp: now - 3 }], ['b', { timestamp: now - 2 }], ['c', { timestamp: now - 1 }],
        ];
        const { keep, drop } = pruneEntries(entries, now, 14 * 86400000, 2);
        expect(keep.map(([k]) => k)).toEqual(['c', 'b']);
        expect(drop.sort()).toEqual(['a', 'old']);
    });
});
