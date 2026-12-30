import { describe, it, expect } from 'vitest';
import { computeBacktest, computeStockRisk, type Series } from './riskMetrics';

const dates = (n: number) =>
    Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10));

/** Series from a list of daily returns, starting at `start`. */
const fromReturns = (rets: number[], start = 100): Series => {
    const d = dates(rets.length + 1);
    let v = start;
    return d.map((date, i) => {
        if (i > 0) v *= 1 + rets[i - 1];
        return { date, close: v };
    });
};

const MARKET = Array.from({ length: 60 }, (_, i) => Math.sin(i) * 0.01 + 0.0005);

describe('computeStockRisk', () => {
    it('recovers beta and zero alpha for a levered copy of the market', () => {
        const r = computeStockRisk(fromReturns(MARKET.map(x => 2 * x)), fromReturns(MARKET), 0)!;
        expect(r.beta).toBeCloseTo(2, 9);
        expect(r.alpha).toBeCloseTo(0, 9);
        expect(r.annVol).toBeGreaterThan(0);
    });

    it('reports a positive alpha for a constant daily edge', () => {
        const r = computeStockRisk(fromReturns(MARKET.map(x => x + 0.001)), fromReturns(MARKET), 0)!;
        expect(r.beta).toBeCloseTo(1, 9);
        expect(r.alpha).toBeCloseTo(0.252, 6);
    });

    it('needs enough overlapping points', () => {
        expect(computeStockRisk(fromReturns(MARKET.slice(0, 10)), fromReturns(MARKET), 0)).toBeNull();
    });
});

describe('computeBacktest', () => {
    const flat = (n: number, v: number): Series => dates(n).map(date => ({ date, close: v }));

    it('converts foreign assets to TWD so FX moves show up in returns', () => {
        // USD asset flat at 100 while USD/TWD rises 30 → 33 (+10%)
        const fxSeries = dates(11).map((date, i) => ({ date, close: 30 + 0.3 * i }));
        const r = computeBacktest({
            assets: [{ series: flat(11, 100), weight: 1, currency: 'USD' }],
            benchmark: { series: flat(11, 1000), currency: 'TWD' },
            fx: { USD: fxSeries },
            riskFree: 0,
        })!;
        expect(r.fxApplied).toBe(true);
        expect(r.history[r.history.length - 1].portfolio).toBeCloseTo(10, 6);
        expect(r.history[r.history.length - 1].benchmark).toBeCloseTo(0, 9);
    });

    it('weights assets by the given weights and forward-fills holiday gaps', () => {
        const a: Series = [{ date: dates(3)[0], close: 100 }, { date: dates(3)[2], close: 110 }]; // missing day 2
        const b = flat(3, 50);
        const r = computeBacktest({
            assets: [{ series: a, weight: 3, currency: 'TWD' }, { series: b, weight: 1, currency: 'TWD' }],
            benchmark: { series: flat(3, 1), currency: 'TWD' },
            fx: {},
            riskFree: 0,
        })!;
        expect(r.history).toHaveLength(3);
        expect(r.history[2].portfolio).toBeCloseTo(7.5, 9); // 0.75 × 10%
        expect(r.maxDrawdown).toBe(0);
    });

    it('keeps the full window when an asset lists partway through', () => {
        // a: +1%/day for 10 days; b only trades from day 5, flat
        const a = fromReturns(Array(10).fill(0.01));
        const b = flat(11, 20).slice(5);
        const r = computeBacktest({
            assets: [{ series: a, weight: 1, currency: 'TWD' }, { series: b, weight: 1, currency: 'TWD' }],
            benchmark: { series: flat(11, 1), currency: 'TWD' },
            fx: {},
            riskFree: 0,
        })!;
        expect(r.history).toHaveLength(11);
        expect(r.lateStart).toEqual([{ index: 1, from: dates(11)[5] }]);
        // days 1–5: a alone (+1%); days 6–10: half a, half flat b (+0.5%)
        expect(r.history[10].portfolio).toBeCloseTo((1.01 ** 5 * 1.005 ** 5 - 1) * 100, 9);
    });

    it('flags when a needed FX series is missing', () => {
        const r = computeBacktest({
            assets: [{ series: flat(5, 1), weight: 1, currency: 'JPY' }],
            benchmark: { series: flat(5, 1), currency: 'TWD' },
            fx: {},
            riskFree: 0,
        })!;
        expect(r.fxApplied).toBe(false);
    });

    it('returns null without data', () => {
        expect(computeBacktest({ assets: [], benchmark: { series: flat(5, 1), currency: 'TWD' }, fx: {}, riskFree: 0 })).toBeNull();
    });
});
