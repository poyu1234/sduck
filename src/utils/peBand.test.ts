import { describe, it, expect } from 'vitest';
import { computePEBand, percentile, FIXED_MULTIPLES } from './peBand';

const days = (n: number, start = Date.UTC(2025, 0, 1)) =>
    Array.from({ length: n }, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));

// Four quarters of EPS 1 before the price window → TTM 4 throughout
const EPS = [
    { date: '2024-03-31', eps: 1 }, { date: '2024-06-30', eps: 1 },
    { date: '2024-09-30', eps: 1 }, { date: '2024-12-31', eps: 1 },
];

describe('percentile', () => {
    it('interpolates linearly', () => {
        expect(percentile([1, 2, 3, 4, 5], 0.5)).toBe(3);
        expect(percentile([0, 10], 0.25)).toBe(2.5);
    });
});

describe('computePEBand', () => {
    it('derives multiples from the stock’s own P/E distribution', () => {
        // Prices 40..139 with TTM 4 → P/E 10..34.75, evenly spread
        const prices = days(100).map((date, i) => ({ date, close: 40 + i }));
        const r = computePEBand(prices, EPS);
        expect(r.mode).toBe('historical');
        expect(r.multiples[2]).toBeCloseTo((40 + 49.5) / 4, 1); // median P/E
        expect(r.multiples[0]).toBeLessThan(r.multiples[4]);
        expect(r.rows[0].bands[2]).toBeCloseTo(4 * r.multiples[2], 9);
        expect(r.currentPE).toBeCloseTo(139 / 4, 9);
        expect(r.currentPercentile).toBe(1);
    });

    it('falls back to fixed multiples with too few points', () => {
        const prices = days(30).map((date, i) => ({ date, close: 50 + i }));
        const r = computePEBand(prices, EPS);
        expect(r.mode).toBe('fixed');
        expect(r.multiples).toEqual(FIXED_MULTIPLES);
        expect(r.currentPercentile).toBeNull();
    });

    it('uses a constant TTM band without quarterly history', () => {
        const prices = days(100).map(date => ({ date, close: 100 }));
        const r = computePEBand(prices, [], 5);
        expect(r.mode).toBe('estimated');
        expect(r.multiples).toEqual(FIXED_MULTIPLES);
        expect(r.rows[0].bands[0]).toBe(50);
    });

    it('returns no rows when there is no usable EPS', () => {
        expect(computePEBand(days(5).map(date => ({ date, close: 1 })), [], null).rows).toEqual([]);
    });

    it('nulls bands where TTM EPS is negative', () => {
        const losses = EPS.map(e => ({ ...e, eps: -1 }));
        const r = computePEBand(days(10).map(date => ({ date, close: 10 })), losses);
        expect(r.rows[0].bands.every(b => b === null)).toBe(true);
        expect(r.currentPE).toBeNull();
    });
});
