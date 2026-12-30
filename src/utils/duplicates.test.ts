import { describe, it, expect } from 'vitest';
import { findDuplicateGroups, findDuplicates, tradeKey } from './duplicates';
import type { Transaction } from '../types';

const tx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
    id, date: '2026-11-03', type: 'BUY', market: 'TW', ticker: '2330', price: 1000, quantity: 100,
    fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: Number(id.replace(/\D/g, '')) || 0, ...over,
});

describe('duplicate trades', () => {
    it('matches on date, type, market, ticker, price and quantity only', () => {
        expect(tradeKey(tx('a', { ticker: ' aapl ', market: 'US' }))).toBe(tradeKey(tx('b', { ticker: 'AAPL', market: 'US' })));
        const trades = [tx('1'), tx('2', { fee: 20, note: '不同備註' }), tx('3', { quantity: 50 })];
        expect(findDuplicates(trades, tx('new')).map(t => t.id)).toEqual(['1', '2']);
    });

    it('ignores the row being edited', () => {
        expect(findDuplicates([tx('1')], tx('1'), '1')).toEqual([]);
    });

    it('groups duplicates, newest date first', () => {
        const trades = [
            tx('1', { date: '2026-01-05' }), tx('4'), tx('2', { date: '2026-01-05' }), tx('3'), tx('5', { ticker: '0050' }),
        ];
        expect(findDuplicateGroups(trades).map(g => g.map(t => t.id))).toEqual([['3', '4'], ['1', '2']]);
    });
});
