import { describe, expect, it } from 'vitest';
import type { Transaction } from '../types';
import { findLikelyDuplicates, matchStatement } from './statementMatch';

let n = 0;
const t = (o: Partial<Transaction> = {}): Transaction => ({ id: `t${++n}`, date: '2026-07-01', type: 'BUY', market: 'TW', ticker: '1111', price: 50, quantity: 1000, fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: n, ...o });
const statuses = (rows: Transaction[], recorded: Transaction[]) => matchStatement(rows, recorded).map(m => m.status);

describe('statement rows against recorded trades', () => {
    it('finds identical, shifted and rounded ones, and leaves the rest new', () => {
        const recorded = [t(), t({ ticker: '2222', date: '2026-07-06' }), t({ ticker: '3333', price: 50.4 })];
        expect(statuses([
            t(),
            t({ ticker: '2222', date: '2026-07-08' }),
            t({ ticker: '3333', price: 50.35 }),
            t({ ticker: '4444' }),
            t({ type: 'SELL' }),
            t({ quantity: 2000 }),
            t({ date: '2026-08-01' }),
        ], recorded)).toEqual(['duplicate', 'likely', 'likely', 'new', 'new', 'new', 'new']);
    });

    it('lets one recorded trade answer for one row', () => {
        const recorded = [t({ date: '2026-07-01' })];
        const rows = [t({ date: '2026-07-01' }), t({ date: '2026-07-02' })];
        expect(statuses(rows, recorded)).toEqual(['duplicate', 'new']);
    });

    it('flags a row printed twice in the statement', () => {
        expect(statuses([t(), t()], [])).toEqual(['new', 'repeated']);
        expect(statuses([t(), t()], [t()])).toEqual(['duplicate', 'repeated']);
        expect(statuses([t(), t()], [t(), t()])).toEqual(['duplicate', 'duplicate']);
    });

    it('matches fills with the trade they add up to, both ways', () => {
        const fills = [t({ quantity: 600, price: 50 }), t({ quantity: 400, price: 50.2 })];
        const whole = t({ price: 50.08 });
        expect(matchStatement(fills, [whole])).toEqual([{ status: 'likely', matches: [whole] }, { status: 'likely', matches: [whole] }]);
        expect(matchStatement([whole], fills)[0]).toEqual({ status: 'likely', matches: fills });
    });

    it('compares dividends by their total, across the ex-date and the payment date', () => {
        const recorded = [t({ type: 'DIVIDEND', date: '2026-07-01', price: 2, quantity: 1000 })];
        expect(statuses([t({ type: 'DIVIDEND', date: '2026-08-05', price: 2000, quantity: 1 })], recorded)).toEqual(['likely']);
        expect(statuses([t({ type: 'DIVIDEND', date: '2026-08-05', price: 3, quantity: 1000 })], recorded)).toEqual(['new']);
    });
});

it('lists recorded trades entered twice in different words, not monthly buys', () => {
    const a = t({ date: '2026-07-01' }), b = t({ date: '2026-07-03', price: 50.1 });
    expect(findLikelyDuplicates([a, b, t({ date: '2026-08-03' }), t({ ticker: '2222' })])).toEqual([[a, b]]);
    // Identical ones are the other list's
    expect(findLikelyDuplicates([t(), t()])).toEqual([]);
});
