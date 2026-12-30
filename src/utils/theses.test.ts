import { describe, it, expect } from 'vitest';
import type { Transaction } from '../types';
import { computePortfolio } from './portfolio';
import { positionCycles } from './positionCycles';
import {
    addDays, canTransition, closeOutcome, dueTheses, maeMfe, newThesis, openThesisFor,
    reviewThesis, thesisResult, transitionThesis,
} from './theses';

let seq = 0;
const tx = (p: Partial<Transaction> & Pick<Transaction, 'type' | 'ticker' | 'date' | 'price' | 'quantity'>): Transaction => ({
    id: `t${++seq}`, market: 'TW', fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: seq, ...p,
});
const FX = { USD: 32, JPY: 0.2 };
const NO_CASH = { TWD: 0, USD: 0, JPY: 0 };
const base = { market: 'TW' as const, ticker: '1234', kind: 'dividend' as const, statement: '配息穩定', invalidation: '連兩年減配' };

describe('thesis lifecycle', () => {
    it('only moves forward', () => {
        expect(canTransition('idea', 'active')).toBe(true);
        expect(canTransition('active', 'watching')).toBe(false);
        expect(canTransition('closed', 'active')).toBe(false);
    });

    it('creates with the kind default cadence and opens on active', () => {
        const t = newThesis({ ...base, status: 'active' }, { id: 'a', today: '2026-01-10', now: 1 });
        expect(t.reviewEveryDays).toBe(90);
        expect(t.nextReview).toBe('2026-04-10');
        expect(t.openedAt).toBe('2026-01-10');
        expect(t.ticker).toBe('1234');
    });

    it('closing sets closedAt and clears the review; backwards throws', () => {
        const t = transitionThesis(newThesis(base, { id: 'a', today: '2026-01-10' }), 'active', '2026-01-12');
        expect(t.openedAt).toBe('2026-01-12');
        const closed = transitionThesis(t, 'closed', '2026-03-01');
        expect(closed.closedAt).toBe('2026-03-01');
        expect(closed.nextReview).toBeUndefined();
        expect(() => transitionThesis(closed, 'active', '2026-03-02')).toThrow();
    });

    it('a worrying review comes back within two weeks', () => {
        const t = newThesis(base, { id: 'a', today: '2026-01-10' });
        expect(reviewThesis(t, { date: '2026-02-01', verdict: 'OK' }).nextReview).toBe('2026-05-02');
        const warned = reviewThesis(t, { date: '2026-02-01', verdict: 'WARN', note: ' 營收下滑 ' });
        expect(warned.nextReview).toBe('2026-02-15');
        expect(warned.reviews).toEqual([{ date: '2026-02-01', verdict: 'WARN', note: '營收下滑' }]);
    });

    it('lists due theses, oldest first, and finds the open one', () => {
        const a = { ...newThesis(base, { id: 'a', today: '2026-01-01' }), nextReview: '2026-02-01' };
        const b = { ...newThesis({ ...base, ticker: '5678' }, { id: 'b', today: '2026-01-01' }), nextReview: '2026-01-15' };
        const c = transitionThesis(transitionThesis({ ...b, id: 'c' }, 'active', '2026-01-02'), 'closed', '2026-01-03');
        expect(dueTheses([a, b, c], '2026-02-01').map(t => t.id)).toEqual(['b', 'a']);
        expect(openThesisFor([c, a], 'TW', '1234')?.id).toBe('a');
        expect(openThesisFor([c], 'TW', '5678')).toBeUndefined();
        expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    });
});

describe('thesis results come from the trades', () => {
    const trades = [
        tx({ type: 'BUY', ticker: '1234', date: '2026-01-05', price: 100, quantity: 1000 }),
        tx({ type: 'DIVIDEND', ticker: '1234', date: '2026-02-10', price: 2, quantity: 1000 }),
        tx({ type: 'SELL', ticker: '1234', date: '2026-03-05', price: 110, quantity: 1000 }),
    ];
    const { realizedEvents } = computePortfolio({ transactions: trades, prices: {}, fx: FX, cash: NO_CASH });
    const thesis = { ...newThesis({ ...base, status: 'active' }, { id: 'a', today: '2026-01-05' }) };

    it('sums the sells and dividends inside the window', () => {
        const r = thesisResult(thesis, trades, realizedEvents, FX, '2026-03-10');
        expect(r.realizedPLTWD).toBeCloseTo(10000);
        expect(r.dividendsTWD).toBeCloseTo(2000);
        expect(r.returnPct).toBeCloseTo(0.12);
        expect(r.shares).toBe(0);
    });

    it('builds the outcome with holding days, XIRR and MAE / MFE', () => {
        const series = [{ date: '2026-01-05', close: 100 }, { date: '2026-02-01', close: 90 }, { date: '2026-03-01', close: 115 }];
        const o = closeOutcome(thesis, { trades, realizedEvents, fx: FX, closeDate: '2026-03-05', lessons: ' 太早賣 ', series, averageCost: 100 });
        expect(o.holdingDays).toBe(59);
        expect(o.xirr).toBeGreaterThan(0.5);
        expect(o.mae).toBeCloseTo(-0.1);
        expect(o.mfe).toBeCloseTo(0.15);
        expect(o.lessons).toBe('太早賣');
        expect(maeMfe(undefined, 100, { from: '2026-01-01', to: '2026-02-01' })).toEqual({ mae: null, mfe: null });
    });

    it('tracks position cycles from 0 shares back to 0', () => {
        const more = [...trades, tx({ type: 'BUY', ticker: '1234', date: '2026-04-01', price: 90, quantity: 500 })];
        const cycles = positionCycles(more, realizedEvents, FX);
        expect(cycles).toHaveLength(2);
        expect(cycles[0]).toMatchObject({ start: '2026-01-05', end: '2026-03-05', buys: 1, sells: 1 });
        expect(cycles[0].dividendsTWD).toBeCloseTo(2000);
        expect(cycles[1].end).toBeUndefined();
    });
});
