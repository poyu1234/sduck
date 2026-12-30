import { describe, expect, it } from 'vitest';
import type { Transaction } from '../types';
import { equityCurve, equityStats, monthlyReturns, returnsByYear, securitiesInWindow, valuesOn, type EquityInput } from './equityCurve';
import { computePortfolio } from './portfolio';

let seq = 0;
const tx = (date: string, type: Transaction['type'], price: number, quantity: number, over: Partial<Transaction> = {}): Transaction => ({
    id: `t${++seq}`, date, type, market: 'TW', ticker: 'AAA', price, quantity, fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: seq, ...over,
});
const s = (...rows: [string, number][]) => rows.map(([date, close]) => ({ date, close }));
const run = (over: Partial<EquityInput>) => equityCurve({
    trades: [], series: {}, fxSeries: {}, prices: {}, fx: { USD: 32, JPY: 0.2 }, from: '2026-01-01', today: '2026-01-08', ...over,
});

describe('valuesOn', () => {
    it('carries a value over short gaps and draws a line over long ones', () => {
        const a = [{ date: '2026-01-02', v: 10 }, { date: '2026-01-05', v: 20 }, { date: '2026-02-04', v: 50 }];
        expect(valuesOn(a, ['2026-01-01', '2026-01-04', '2026-01-05', '2026-01-20', '2026-03-01'])).toEqual([10, 10, 20, 35, 50]);
        expect(valuesOn([], ['2026-01-01'])).toEqual([null]);
    });
});

describe('equityCurve', () => {
    it('takes deposits out of the return', () => {
        const { points } = run({
            trades: [tx('2026-01-05', 'BUY', 100, 10), tx('2026-01-07', 'BUY', 110, 90)],
            series: { 'TW:AAA': s(['2026-01-05', 100], ['2026-01-06', 110], ['2026-01-07', 110]) },
            prices: { AAA: 121 },
        });
        expect(points.map(p => p.date)).toEqual(['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08']);
        expect(points.map(p => Math.round(p.value))).toEqual([1000, 1100, 11000, 12100]);
        expect(points.map(p => p.twr.toFixed(4))).toEqual(['0.0000', '0.1000', '0.1000', '0.2100']);
        expect(points[3].invested).toBe(1000 + 9900);
        expect(points[3].pl).toBeCloseTo(1200, 6);
    });

    it('ends on the same P&L as the portfolio engine, foreign cash and dividends included', () => {
        const us = { market: 'US' as const, ticker: 'ZZZ', settlement: 'FOREIGN' as const };
        const trades = [
            tx('2025-12-01', 'BUY', 100, 10, { ...us, exchangeRate: 30, fee: 1 }),
            tx('2025-12-20', 'SELL', 120, 4, { ...us, exchangeRate: 31, tax: 2 }),
            tx('2026-01-05', 'DIVIDEND', 1, 6, { ...us, exchangeRate: 31.5 }),
            tx('2026-01-06', 'BUY', 50, 12, { ...us, ticker: 'YYY', exchangeRate: 32 }),
            tx('2026-01-06', 'BUY', 20, 1000), tx('2026-01-07', 'SELL', 22, 500, { fee: 20, tax: 33 }),
        ];
        const prices = { ZZZ: 130, YYY: 55, AAA: 21 };
        const fx = { USD: 33, JPY: 0.2 };
        const { points } = run({ trades, prices, fx, series: { 'US:ZZZ': s(['2026-01-02', 125], ['2026-01-05', 126]) } });
        const summary = computePortfolio({ transactions: trades, prices, fx, cash: { TWD: 0, USD: 0, JPY: 0 } });
        expect(points[points.length - 1].pl).toBeCloseTo(summary.totalPLTWD, 6);
        expect(points[0].date).toBe('2026-01-02');
    });

    it('puts the same money into the benchmark on the same days', () => {
        const { points } = run({
            trades: [tx('2026-01-05', 'BUY', 100, 10), tx('2026-01-06', 'BUY', 100, 10)],
            series: { 'TW:AAA': s(['2026-01-05', 100], ['2026-01-06', 100]) }, prices: { AAA: 100 },
            benchmark: { series: s(['2026-01-05', 10], ['2026-01-06', 20], ['2026-01-08', 40]), currency: 'TWD' },
        });
        // 100 units bought at 10, 50 more at 20, all worth 40 at the end
        expect(points.map(p => p.benchValue)).toEqual([1000, 3000, 6000]);
        expect(points[2].benchTwr).toBeCloseTo(3, 9);
        expect(equityStats(points)!.vsBenchmark).toBe(2000 - 6000);
    });

    it('draws a security without history between its trade prices and says so', () => {
        const { points, estimated } = run({ trades: [tx('2026-01-01', 'BUY', 100, 1), tx('2026-01-06', 'BUY', 130, 1, { ticker: 'BBB' })], prices: { AAA: 170, BBB: 130 }, today: '2026-01-15' });
        expect(estimated.sort()).toEqual(['AAA', 'BBB']);
        expect(points.find(p => p.date === '2026-01-06')!.value).toBeCloseTo(100 + 70 * 5 / 14 + 130, 6);
    });

    it('survives selling everything and starting over', () => {
        const { points } = run({
            trades: [tx('2026-01-02', 'BUY', 100, 10), tx('2026-01-05', 'SELL', 110, 10), tx('2026-01-07', 'BUY', 50, 10)],
            series: { 'TW:AAA': s(['2026-01-02', 100], ['2026-01-05', 111], ['2026-01-06', 60], ['2026-01-07', 50]) }, prices: { AAA: 55 },
        });
        expect(points.map(p => Math.round(p.value))).toEqual([1000, 0, 0, 500, 550]);
        expect(points[4].twr).toBeCloseTo(1.1 * 1.1 - 1, 9);
    });
});

describe('securitiesInWindow', () => {
    it('leaves out positions closed before the window', () => {
        const trades = [tx('2025-01-01', 'BUY', 1, 1, { ticker: 'OLD' }), tx('2025-02-01', 'SELL', 1, 1, { ticker: 'OLD' }), tx('2025-03-01', 'BUY', 1, 1, { ticker: 'KEPT' }), tx('2026-02-01', 'BUY', 1, 1, { ticker: 'NEW' })];
        expect(securitiesInWindow(trades, '2026-01-01').map(x => x.ticker)).toEqual(['KEPT', 'NEW']);
    });
});

describe('statistics', () => {
    it('chains months from the index', () => {
        const pts = [['2026-01-15', 0], ['2026-01-31', 0.1], ['2026-02-28', 0.21], ['2026-03-10', 0.089]].map(([date, twr]) => ({ date: String(date), twr: Number(twr) }));
        expect(monthlyReturns(pts).map(m => [m.month, Number(m.value.toFixed(4))])).toEqual([['2026-01', 0.1], ['2026-02', 0.1], ['2026-03', -0.1]]);
    });
    it('annualizes only after a year', () => {
        const p = (date: string, twr: number, drawdown = 0) => ({ date, twr, drawdown, value: 1, invested: 1, pl: 0, benchTwr: null, benchValue: null });
        expect(equityStats([p('2026-01-01', 0), p('2026-06-01', 0.2)])!.annualized).toBeNull();
        const two = equityStats([p('2024-01-01', 0), p('2025-01-01', -0.1, -0.1), p('2026-01-01', 0.21)])!;
        expect(two.annualized!).toBeCloseTo(0.1, 3);
        expect([two.maxDrawdown, two.maxDrawdownDate]).toEqual([-0.1, '2025-01-01']);
    });
});

describe('returnsByYear', () => {
    it('lays months out by year, newest first, and compounds the total', () => {
        const years = returnsByYear([{ month: '2025-12', value: 0.1 }, { month: '2026-01', value: 0.1 }, { month: '2026-02', value: -0.5 }]);
        expect(years.map(y => y.year)).toEqual(['2026', '2025']);
        expect(years[0].months.slice(0, 3)).toEqual([0.1, -0.5, null]);
        expect(years[0].total).toBeCloseTo(-0.45, 9);
        expect(years[1].months[11]).toBe(0.1);
    });
});
