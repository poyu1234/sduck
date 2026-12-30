import { describe, it, expect } from 'vitest';
import { aggregateBars, hasCandles, bollinger, epsOnDates, rsiSeries, sliceRange, smaSeries, tradeMarkers, trendChannel } from './chartIndicators';
import { rsi } from './technical';
import type { Transaction } from '../types';

const closes = Array.from({ length: 60 }, (_, i) => 100 + 10 * Math.sin(i / 4) + i * 0.5);

describe('moving averages and bands', () => {
    it('averages the last n closes', () => {
        expect(smaSeries([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
        expect(smaSeries([1, 2], 5)).toEqual([null, null]);
    });

    it('puts Bollinger bands k deviations around the average', () => {
        const b = bollinger([1, 3, 1, 3], 2, 2);
        expect(b[0].mid).toBeNull();
        expect(b[1]).toEqual({ mid: 2, upper: 4, lower: 0 });
    });

    it('matches the snapshot RSI at the last point', () => {
        const series = rsiSeries(closes, 14);
        expect(series[13]).toBeNull();
        expect(series[59]).toBeCloseTo(rsi(closes, 14)!, 9);
        expect(rsiSeries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], 14)[15]).toBe(100);
    });
});

describe('trend channel', () => {
    it('recovers a constant growth rate', () => {
        const growth = Array.from({ length: 252 }, (_, i) => 100 * Math.pow(1.2, i / 252));
        const t = trendChannel(growth)!;
        expect(t.annualized).toBeCloseTo(0.2, 6);
        expect(t.line[0]).toBeCloseTo(100, 6);
        expect(t.upper[10]).toBeCloseTo(t.line[10], 6); // no residuals
        expect(trendChannel([1, 2, 3])).toBeNull();
    });
});

describe('markers', () => {
    const dates = ['2026-01-05', '2026-01-06', '2026-01-08', '2026-01-09'];
    let seq = 0;
    const tx = (p: Partial<Transaction>): Transaction => ({ id: `t${++seq}`, market: 'TW', ticker: 'AAA', type: 'BUY', date: '2026-01-05', price: 10, quantity: 1, fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: seq, ...p });

    it('merges same-day fills and snaps to the next trading day', () => {
        const m = tradeMarkers([
            tx({ date: '2026-01-06', price: 10, quantity: 100 }),
            tx({ date: '2026-01-06', price: 12, quantity: 300 }),
            tx({ date: '2026-01-07', type: 'SELL', price: 15, quantity: 50 }), // holiday → the 8th
            tx({ date: '2025-12-01' }), tx({ ticker: 'BBB' }), tx({ type: 'DIVIDEND' }),
        ], 'AAA', 'TW', dates);
        expect(m).toEqual([
            { date: '2026-01-06', price: 11.5, quantity: 400, type: 'BUY' },
            { date: '2026-01-08', price: 15, quantity: 50, type: 'SELL' },
        ]);
    });

    it('places quarterly EPS and slices a range', () => {
        expect([...epsOnDates([{ date: '2026-01-07', eps: 2 }, { date: '2025-09-30', eps: 1 }], dates)]).toEqual([['2026-01-08', 2]]);
        const series = dates.map((date, i) => ({ date, close: i }));
        expect(sliceRange(series, 2).map(p => p.date)).toEqual(['2026-01-08', '2026-01-09']);
        expect(sliceRange(series, null)).toBe(series);
    });
});

describe('weekly and monthly bars', () => {
    const bar = (date: string, open: number, high: number, low: number, close: number, volume = 10) => ({ date, open, high, low, close, volume });
    it('takes first open, extremes, last close and summed volume', () => {
        // Thu, Fri | Mon, Tue (new week, new year inside the same week as Thu)
        const days = [bar('2025-12-31', 10, 12, 9, 11), bar('2026-01-02', 11, 15, 10, 14), bar('2026-01-05', 14, 14, 8, 9), { date: '2026-01-06', close: 7 }];
        expect(aggregateBars(days, 'week')).toEqual([bar('2026-01-02', 10, 15, 9, 14, 20), bar('2026-01-06', 14, 14, 7, 7, 10)]);
        expect(aggregateBars(days, 'month').map(b => [b.date, b.close])).toEqual([['2025-12-31', 11], ['2026-01-06', 7]]);
        expect(aggregateBars(days, 'day')).toBe(days);
        expect(days[0]).toEqual(bar('2025-12-31', 10, 12, 9, 11)); // input untouched
    });
    it('needs OHLC on most days for candles', () => {
        expect(hasCandles([bar('2026-01-02', 1, 1, 1, 1)])).toBe(true);
        expect(hasCandles([{ date: '2026-01-02', close: 1 }, bar('2026-01-05', 1, 1, 1, 1)])).toBe(false);
        expect(hasCandles([])).toBe(false);
    });
});
