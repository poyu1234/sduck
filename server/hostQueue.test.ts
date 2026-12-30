import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cooldownMs, HostQueue } from './hostQueue';

describe('HostQueue', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    const task = (log: string[], name: string, ms = 10) => () => new Promise<string>(resolve => {
        log.push(name);
        setTimeout(() => resolve(name), ms);
    });

    it('runs urgent tasks before background ones already waiting', async () => {
        const q = new HostQueue({ gapMs: 100 });
        const log: string[] = [];
        void q.add(task(log, 'first'), 2);
        void q.add(task(log, 'calendar'), 2);
        void q.add(task(log, 'history'), 1);
        void q.add(task(log, 'quote'), 0);
        await vi.advanceTimersByTimeAsync(1000);
        expect(log).toEqual(['first', 'quote', 'history', 'calendar']);
    });

    it('keeps the gap after each request when serial', async () => {
        const q = new HostQueue({ gapMs: 100 });
        const starts: number[] = [];
        const t0 = Date.now();
        for (let i = 0; i < 3; i++) void q.add(async () => { starts.push(Date.now() - t0); await new Promise(r => setTimeout(r, 50)); });
        await vi.advanceTimersByTimeAsync(1000);
        expect(starts).toEqual([0, 150, 300]);
    });

    it('overlaps requests up to the concurrency, still spacing the starts', async () => {
        const q = new HostQueue({ gapMs: 20, concurrency: 2 });
        const starts: number[] = [];
        const t0 = Date.now();
        for (let i = 0; i < 3; i++) void q.add(async () => { starts.push(Date.now() - t0); await new Promise(r => setTimeout(r, 100)); });
        await vi.advanceTimersByTimeAsync(1000);
        expect(starts).toEqual([0, 20, 100]);
    });

    it('holds back once the per-minute cap is reached', async () => {
        const q = new HostQueue({ gapMs: 0, perMinute: 2 });
        const starts: number[] = [];
        const t0 = Date.now();
        for (let i = 0; i < 3; i++) void q.add(async () => { starts.push(Date.now() - t0); });
        await vi.advanceTimersByTimeAsync(61_000);
        expect(starts[1]).toBeLessThan(100);
        expect(starts[2]).toBeGreaterThanOrEqual(60_000);
    });

    it('passes results and errors through and keeps going after a failure', async () => {
        const q = new HostQueue({ gapMs: 0 });
        const bad = q.add(async () => { throw new Error('boom'); });
        const good = q.add(async () => 7);
        await expect(bad).rejects.toThrow('boom');
        await vi.advanceTimersByTimeAsync(10);
        await expect(good).resolves.toBe(7);
        expect(q.size).toBe(0);
    });

    it('backs off longer on repeated 429s', () => {
        expect([1, 2, 3, 9].map(cooldownMs)).toEqual([60_000, 300_000, 1_800_000, 1_800_000]);
    });
});
