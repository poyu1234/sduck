import { describe, it, expect } from 'vitest';
import { createLimiter, runPool } from './pool';

const tick = () => new Promise(r => setTimeout(r, 1));

describe('runPool', () => {
    it('processes every item with bounded parallelism', async () => {
        let active = 0, peak = 0;
        const seen: number[] = [];
        await runPool([1, 2, 3, 4, 5], 2, async (n) => {
            active++; peak = Math.max(peak, active);
            await tick();
            seen.push(n);
            active--;
        });
        expect(seen.sort()).toEqual([1, 2, 3, 4, 5]);
        expect(peak).toBe(2);
    });
});

describe('createLimiter', () => {
    it('caps concurrency across independent callers and returns results', async () => {
        const limit = createLimiter(3);
        let active = 0, peak = 0;
        const results = await Promise.all(Array.from({ length: 10 }, (_, i) => limit(async () => {
            active++; peak = Math.max(peak, active);
            await tick();
            active--;
            return i * 2;
        })));
        expect(peak).toBe(3);
        expect(results).toEqual(Array.from({ length: 10 }, (_, i) => i * 2));
    });

    it('releases the slot when a task throws', async () => {
        const limit = createLimiter(1);
        await expect(limit(async () => { throw new Error('x'); })).rejects.toThrow('x');
        expect(await limit(async () => 'ok')).toBe('ok');
    });
});
