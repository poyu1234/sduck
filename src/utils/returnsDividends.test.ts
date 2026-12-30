import { describe, it, expect } from 'vitest';
import { computePortfolio } from './portfolio';
import { contributions, inceptionWaterfall, periodReturns, waterfallBars } from './returnsBreakdown';
import {
    dividendStability, heldBefore, splitAdjustedPerShare, monthlyDividendBars, netPerShare, perShareByYear, projectDividends, receivedDividends, summarizeDividends,
} from './dividendAnalysis';
import type { Bond, Transaction } from '../types';

let seq = 0;
const tx = (p: Partial<Transaction> & Pick<Transaction, 'type' | 'ticker' | 'date' | 'price' | 'quantity'>): Transaction => ({
    id: `t${++seq}`, market: 'TW', fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: seq, ...p,
});
const fx = { USD: 32, JPY: 0.2 };
const NO_CASH = { TWD: 0, USD: 0, JPY: 0 };

describe('returns breakdown', () => {
    const trades = [
        tx({ type: 'BUY', ticker: 'AAA', date: '2025-01-02', price: 100, quantity: 10 }),
        tx({ type: 'BUY', ticker: 'BBB', date: '2025-01-02', price: 50, quantity: 10 }),
        tx({ type: 'SELL', ticker: 'BBB', date: '2026-03-01', price: 40, quantity: 10 }),
        tx({ type: 'BUY', ticker: 'UUU', market: 'US', date: '2025-06-01', price: 10, quantity: 10, exchangeRate: 30 }),
        tx({ type: 'DIVIDEND', ticker: 'AAA', date: '2026-02-01', price: 5, quantity: 10, tax: 2 }),
        tx({ type: 'BUY', ticker: 'AAA', date: '2026-05-01', price: 120, quantity: 5 }),
    ];
    const summary = computePortfolio({ transactions: trades, prices: { AAA: 130, UUU: 12 }, fx, cash: NO_CASH });

    it('adds up to the engine total since inception', () => {
        const steps = inceptionWaterfall(summary);
        const parts = steps.filter(s => s.key !== 'total').reduce((t, s) => t + s.value, 0);
        expect(parts).toBeCloseTo(summary.totalPLTWD, 6);
        expect(steps.find(s => s.key === 'fx')!.value).toBeCloseTo(10 * 10 * 2, 6); // UUU cost at 30, now 32
        expect(steps.find(s => s.key === 'dividends')!.value).toBe(48);
    });

    it('attributes P&L to each security, sold ones included', () => {
        const c = contributions(summary, trades);
        expect(c.map(r => r.ticker)).toEqual(['UUU', 'AAA', 'BBB']); // UUU 3,840 − 3,000; AAA 1,950 − 1,600 + 48
        expect(c.find(r => r.ticker === 'BBB')).toMatchObject({ realized: -100, held: false, total: -100 });
        expect(c.find(r => r.ticker === 'AAA')!.dividends).toBe(48);
        expect(c.reduce((t, r) => t + r.total, 0)).toBeCloseTo(summary.totalPLTWD, 6);
    });

    it('measures a period from start values, with the unrealized step as the remainder', () => {
        const r = periodReturns({
            trades, holdings: summary.holdings, realizedEvents: summary.realizedEvents,
            start: '2025-12-31', end: '2026-11-10', fx,
            startPrice: (_, t) => ({ AAA: 110, BBB: 45, UUU: 11 } as Record<string, number>)[t] ?? null,
            startFx: { USD: 31, JPY: 0.2 },
        });
        // AAA: 15×130 − 10×110 − 600 + 48 = 298; BBB: 0 − 450 + 400 = −50; UUU: 10×12×32 − 10×11×31 = 430
        expect(Object.fromEntries(r.byTicker.map(b => [b.ticker, b.total]))).toEqual({ AAA: 298, BBB: -50, UUU: 430 });
        const total = r.steps.find(s => s.key === 'total')!.value;
        expect(total).toBe(678);
        expect(r.steps.find(s => s.key === 'realized')!.value).toBe(-100);
        expect(r.steps.filter(s => s.key !== 'total').reduce((t, s) => t + s.value, 0)).toBeCloseTo(total, 9);
        const missing = periodReturns({ trades, holdings: summary.holdings, realizedEvents: [], start: '2025-12-31', end: '2026-11-10', fx, startPrice: () => null, startFx: fx });
        expect(missing.missing.sort()).toEqual(['AAA', 'BBB', 'UUU']);
    });

    it('stacks waterfall bars on an invisible base', () => {
        const bars = waterfallBars([
            { key: 'unrealized', label: 'u', value: 100 },
            { key: 'realized', label: 'r', value: -150 },
            { key: 'dividends', label: 'd', value: 20 },
            { key: 'total', label: 't', value: -30 },
        ]);
        expect(bars.map(b => [b.base, b.value])).toEqual([[0, 100], [-50, 150], [-50, 20], [-30, 30]]);
    });
});

describe('dividend analysis', () => {
    const trades = [
        tx({ type: 'BUY', ticker: 'AAA', date: '2024-01-02', price: 100, quantity: 100 }),
        tx({ type: 'DIVIDEND', ticker: 'AAA', date: '2026-03-15', price: 300, quantity: 1 }), // recorded as one lump sum
        tx({ type: 'BUY', ticker: 'AAA', date: '2026-06-01', price: 100, quantity: 100 }),
        tx({ type: 'BUY', ticker: 'UUU', market: 'US', date: '2025-01-02', price: 10, quantity: 10, exchangeRate: 30 }),
        tx({ type: 'BUY', ticker: 'NEW', date: '2026-10-01', price: 10, quantity: 10 }),
        tx({ type: 'BUY', ticker: 'BND', market: 'US', date: '2026-01-02', price: 1, quantity: 1000, exchangeRate: 31 }),
    ];
    const bond: Bond = { id: 'US:BND', market: 'US', ticker: 'BND', name: '', couponRate: 0.04, frequency: 2, maturity: '2030-06-30', dayCount: 'ACT/ACT', faceValue: 1000, note: '', createdAt: 0 } as Bond;
    const summary = computePortfolio({ transactions: trades, prices: { AAA: 110, UUU: 12, NEW: 10, BND: 1 }, fx, cash: NO_CASH });

    it('turns a lump-sum record into a per-share amount', () => {
        expect(heldBefore(trades, 'TW', 'AAA', '2026-03-15')).toBe(100);
        expect(netPerShare(trades, trades[1])).toBe(3);
    });

    it('projects announced events, last year again, annual rates and coupons', () => {
        const projected = projectDividends({
            trades, holdings: summary.holdings, fx, today: '2026-11-10', bonds: [bond],
            announced: [{ market: 'US', ticker: 'UUU', exDate: '2026-11-20', payDate: '2026-12-05', cashPerShare: 0.5 }],
            annualRate: { NEW: 1 },
        });
        const by = (t: string) => projected.filter(p => p.ticker === t);
        expect(by('AAA')).toEqual([expect.objectContaining({ date: '2027-03-15', amountTWD: 600, status: 'estimated' })]); // 3/share × 200 shares now
        expect(by('UUU')).toEqual([expect.objectContaining({ date: '2026-12-05', status: 'announced' })]);
        expect(by('UUU')[0].amountTWD).toBeCloseTo(0.5 * 10 * 0.7 * 32, 9); // no own record: 30% withholding
        expect(by('NEW')).toEqual([expect.objectContaining({ date: null, amountTWD: 10 })]);
        expect(by('BND').map(p => p.date)).toEqual(['2026-12-31', '2027-06-30']);
        expect(by('BND')[0].amountTWD).toBeCloseTo(0.02 * 1000 * 32, 9);

        const received = receivedDividends(trades, fx, new Set(['BND']));
        const s = summarizeDividends(projected, received, summary.holdings, '2026-11-10');
        expect(s.next12mTWD).toBeCloseTo(600 + 112 + 10 + 1280, 9);
        expect(s.trailing12mTWD).toBe(300);
        expect(s.contributors[0].ticker).toBe('BND');
        expect(s.currentYield).toBeCloseTo(s.next12mTWD / summary.holdings.reduce((t, h) => t + h.marketValueTWD, 0), 9);

        const bars = monthlyDividendBars(received, projected, '2026-11-10', 12, 12);
        expect(bars).toHaveLength(24);
        expect(bars.find(b => b.month === '2026-03')!.received).toBe(300);
        expect(bars.find(b => b.month === '2026-12')).toMatchObject({ announced: expect.any(Number) });
        expect(bars.find(b => b.month === '2026-12')!.announced).toBeCloseTo(112 + 640, 9);
    });

    it('rates steadiness from full calendar years', () => {
        const years = (m: Record<number, number>) => new Map(Object.entries(m).map(([y, v]) => [Number(y), v]));
        expect(dividendStability(years({ 2022: 1, 2023: 1.1, 2024: 1.2, 2025: 1.3, 2026: 0.1 }), '2026-11-10').stability).toBe('growing');
        expect(dividendStability(years({ 2023: 1, 2024: 1, 2025: 1 }), '2026-11-10').stability).toBe('stable');
        expect(dividendStability(years({ 2023: 1, 2024: 1, 2025: 0.5 }), '2026-11-10').stability).toBe('cut');
        expect(dividendStability(years({ 2021: 1, 2023: 1 }), '2026-11-10').stability).toBe('irregular');
        expect(dividendStability(years({ 2025: 1 }), '2026-11-10').stability).toBe('insufficient');
        expect(perShareByYear([{ date: '2025-01-01', perShare: 1 }, { date: '2025-07-01', perShare: 2 }]).get(2025)).toBe(3);
    });
});

describe('split-adjusted dividend history', () => {
    it('applies recorded splits and detects lasting jumps', () => {
        const items = [
            { date: '2024-03-05', perShare: 0.04 }, { date: '2024-06-05', perShare: 0.04 }, // before a 10:1 split
            { date: '2024-09-05', perShare: 0.01 }, { date: '2024-12-05', perShare: 0.01 },
            { date: '2025-03-05', perShare: 0.01 },
        ];
        // unrecorded, the 4x drop reads as a 4:1 split (a 10:1 split with a raise can't be told apart)
        const auto = splitAdjustedPerShare(items);
        expect(auto.map(i => i.perShare)).toEqual([0.01, 0.01, 0.01, 0.01, 0.01]);
        const recorded = splitAdjustedPerShare(items, d => (d < '2024-06-10' ? 10 : 1));
        expect(recorded[0].perShare).toBeCloseTo(0.004, 12);
        expect(recorded[2].perShare).toBe(0.01);
        // a one-off special dividend isn't a split
        expect(splitAdjustedPerShare([{ date: '2024-01-01', perShare: 1 }, { date: '2024-02-01', perShare: 5 }, { date: '2024-03-01', perShare: 1 }]).map(i => i.perShare)).toEqual([1, 5, 1]);
    });
});
