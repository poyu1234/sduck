import { describe, it, expect } from 'vitest';
import type { Transaction } from '../types';
import type { Thesis } from '../types/strategy';
import { computePortfolio } from './portfolio';
import { performanceReview, periodStart } from './performanceReview';

let seq = 0;
const tx = (p: Partial<Transaction> & Pick<Transaction, 'type' | 'ticker' | 'date' | 'price' | 'quantity'>): Transaction => ({
    id: `t${++seq}`, market: 'TW', fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: seq, ...p,
});
const FX = { USD: 32, JPY: 0.2 };
const NO_CASH = { TWD: 0, USD: 0, JPY: 0 };

const thesis = (over: Partial<Thesis>): Thesis => ({
    id: 'th', market: 'TW', ticker: '1111', kind: 'growth', status: 'active', statement: 's', invalidation: 'i',
    reviewEveryDays: 30, reviews: [], createdAt: new Date('2026-01-01T12:00:00').getTime(), ...over,
});

describe('performanceReview', () => {
    const trades = [
        tx({ type: 'BUY', ticker: '1111', date: '2026-01-02', price: 100, quantity: 100, preTrade: { warnings: [] } }),
        tx({ type: 'BUY', ticker: '2222', date: '2026-01-03', price: 50, quantity: 100, preTrade: { warnings: ['no_thesis', 'position_weight'] } }),
        tx({ type: 'SELL', ticker: '1111', date: '2026-01-20', price: 130, quantity: 100 }), // +3000, closes 1111
        tx({ type: 'SELL', ticker: '2222', date: '2026-01-21', price: 40, quantity: 50 }),   // -500
        tx({ type: 'SELL', ticker: '2222', date: '2026-01-22', price: 60, quantity: 25 }),   // +250
        tx({ type: 'DIVIDEND', ticker: '2222', date: '2026-01-25', price: 1, quantity: 25 }),
    ];
    const { realizedEvents } = computePortfolio({ transactions: trades, prices: {}, fx: FX, cash: NO_CASH });
    const theses = [
        thesis({ id: 'a', ticker: '1111', status: 'closed', closedAt: '2026-01-20', outcome: { realizedPLTWD: 3000, dividendsTWD: 0, returnPct: 0.3, holdingDays: 18, xirr: null, mae: null, mfe: null, lessons: '照計畫' } }),
        thesis({ id: 'b', ticker: '3333', status: 'watching', nextReview: '2026-01-01', reviews: [{ date: '2026-01-15', verdict: 'OK', note: '' }] }),
    ];
    const r = performanceReview({ trades, realizedEvents, theses, fx: FX, from: '2026-01-01', to: '2026-01-31', sectorOf: t => (t === 'TW' ? 'Technology' : undefined) });

    it('computes win rate, expectancy and profit factor per sell', () => {
        expect(r.sells.count).toBe(3);
        expect(r.sells.wins).toBe(2);
        expect(r.sells.winRate).toBeCloseTo(2 / 3);
        expect(r.sells.totalTWD).toBeCloseTo(2750);
        expect(r.sells.expectancyTWD).toBeCloseTo(2750 / 3);
        expect(r.sells.profitFactor).toBeCloseTo(3250 / 500);
        expect(r.biggestWin?.ticker).toBe('1111');
        expect(r.biggestLoss?.plTWD).toBeCloseTo(-500);
        expect(r.dividendsTWD).toBeCloseTo(25);
    });

    it('groups by market, thesis kind and sector', () => {
        expect(r.byMarket).toHaveLength(1);
        expect(r.byKind.map(g => g.label).sort()).toEqual(['成長', '沒有論點'].sort());
        expect(r.bySector[0].key).toBe('Technology');
    });

    it('reports closed positions and process metrics', () => {
        expect(r.closedPositions).toHaveLength(1);
        expect(r.closedPositions[0]).toMatchObject({ ticker: '1111', holdingDays: 18, lessonsWritten: true, thesisKind: '成長' });
        expect(r.buys).toMatchObject({ count: 2, newPositions: 2, newWithThesis: 1, checked: 2, withWarnings: 1 });
        expect(r.buys.warningCounts).toEqual({ no_thesis: 1, position_weight: 1 });
        expect(r.warnedBuys[0]).toMatchObject({ ticker: '2222', laterRealizedTWD: -250 });
        expect(r.theses).toEqual({ open: 1, due: 1, overdue: 1, reviewsInPeriod: 1, closedInPeriod: 1, closedWithLessons: 1 });
    });

    it('periods end on the given day', () => {
        expect(periodStart('week', '2026-01-31')).toBe('2026-01-25');
        expect(periodStart('month', '2026-01-31')).toBe('2026-01-01');
    });
});
