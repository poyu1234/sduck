import { describe, it, expect } from 'vitest';
import { adjustForSplits, adjustSeriesForSplits, formatRatio, pendingSplits, splitFactor, toCurrentShares } from './splits';
import { computePortfolio } from './portfolio';
import type { StockSplit, Transaction } from '../types';

const split = (date: string, ratio: number, over: Partial<StockSplit> = {}): StockSplit => ({
    id: `s${date}`, market: 'JP', ticker: '1321', date, ratio, note: '', createdAt: 0, ...over,
});
const tx = (id: string, over: Partial<Transaction>): Transaction => ({
    id, date: '2026-03-02', type: 'BUY', market: 'JP', ticker: '1321', price: 60000, quantity: 3,
    fee: 0, tax: 0, exchangeRate: 0.21, note: '', createdAt: Number(id.slice(1)), ...over,
});

describe('stock splits', () => {
    const splits = [split('2026-10-05', 100)];

    it('restates trades before the ex-date in new shares, not those on or after it', () => {
        expect(splitFactor(splits, 'JP', '1321', '2026-10-02')).toBe(100);
        expect(splitFactor(splits, 'JP', '1321', '2026-10-05')).toBe(1);
        expect(splitFactor(splits, 'US', '1321', '2026-01-01')).toBe(1);
        const t = toCurrentShares(tx('t1', {}), splits);
        expect([t.quantity, t.price]).toEqual([300, 600]);
        expect(t.quantity * t.price).toBe(3 * 60000); // amount unchanged
        const after = tx('t2', { date: '2026-10-06', price: 700, quantity: 10 });
        expect(toCurrentShares(after, splits)).toBe(after);
    });

    it('compounds several splits and handles reverse splits', () => {
        const two = [split('2025-01-01', 2), split('2026-01-01', 0.1, { id: 'b' })];
        expect(splitFactor(two, 'JP', '1321', '2024-06-01')).toBeCloseTo(0.2, 12);
    });

    it('keeps cost and fixes quantity / average cost in the portfolio', () => {
        const txs = [tx('t1', {}), tx('t2', { date: '2026-10-20', price: 650, quantity: 100 })];
        const s = computePortfolio({ transactions: adjustForSplits(txs, splits), prices: { '1321': 657 }, fx: { USD: 32, JPY: 0.21 }, cash: { TWD: 0, USD: 0, JPY: 0 } });
        const h = s.holdings[0];
        expect(h.quantity).toBe(400);
        expect(h.totalCost).toBe(180000 + 65000);
        expect(h.averageCost).toBeCloseTo(245000 / 400, 9);
        expect(h.marketValue).toBeCloseTo(400 * 657, 9);
    });

    it('suggests only unrecorded splits that hit an earlier position', () => {
        const detected = [
            { market: 'JP' as const, ticker: '1321', date: '2026-10-05', ratio: 100 },
            { market: 'JP' as const, ticker: '1321', date: '2020-01-01', ratio: 10 }, // before the first trade
        ];
        expect(pendingSplits(detected, [], [tx('t1', {})])).toEqual([detected[0]]);
        expect(pendingSplits(detected, splits, [tx('t1', {})])).toEqual([]);
    });

    it('formats ratios', () => {
        expect(formatRatio(100)).toBe('1→100');
        expect(formatRatio(0.1)).toBe('10→1');
    });
});

describe('price series and splits', () => {
    const raw = [
        { date: '2026-06-01', close: 200, open: 196, high: 204, low: 192, volume: 10 },
        { date: '2026-06-02', close: 202 },
        { date: '2026-06-03', close: 50.5, open: 50, high: 51, low: 49, volume: 40 },
    ];

    it('restates prices before the split when the series jumps by its ratio', () => {
        const out = adjustSeriesForSplits(raw, [{ date: '2026-06-03', ratio: 4 }]);
        expect(out[0]).toEqual({ date: '2026-06-01', close: 50, open: 49, high: 51, low: 48, volume: 40 });
        expect(out[1].close).toBe(50.5);
        expect(out[2]).toBe(raw[2]);
    });

    it('leaves a series that was already restated alone', () => {
        const restated = [{ date: '2026-06-02', close: 50 }, { date: '2026-06-03', close: 50.5 }];
        expect(adjustSeriesForSplits(restated, [{ date: '2026-06-03', ratio: 4 }])).toBe(restated);
        expect(adjustSeriesForSplits(raw, [{ date: '2026-01-01', ratio: 4 }])).toBe(raw);
    });
});
