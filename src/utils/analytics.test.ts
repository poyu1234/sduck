import { describe, it, expect } from 'vitest';
import { calculatePeriodStats, getStackedChartData } from './analytics';
import { computePortfolio } from './portfolio';
import type { Transaction } from '../types';

let seq = 0;
const tx = (p: Partial<Transaction> & Pick<Transaction, 'type' | 'ticker' | 'date' | 'price' | 'quantity'>): Transaction => ({
    id: `t${++seq}`, market: 'TW', fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: seq, ...p,
});

const fx = { USD: 32, JPY: 0.2 };
const txs = [
    tx({ type: 'BUY', ticker: '2330', date: '2026-01-02', price: 100, quantity: 10 }),
    tx({ type: 'SELL', ticker: '2330', date: '2026-02-01', price: 120, quantity: 5 }),
    tx({ type: 'SELL', ticker: '2330', date: '2026-03-01', price: 130, quantity: 5 }),
    tx({ type: 'DIVIDEND', ticker: '2330', date: '2026-02-15', price: 2, quantity: 10, fee: 1 }),
    tx({ type: 'DIVIDEND', market: 'US', ticker: 'KO', date: '2026-03-01', price: 1, quantity: 10, exchangeRate: 30 }),
];
const { realizedEvents } = computePortfolio({ transactions: txs, prices: {}, fx, cash: { TWD: 0, USD: 0, JPY: 0 } });

describe('calculatePeriodStats', () => {
    it('includes both boundary days', () => {
        const s = calculatePeriodStats(txs, realizedEvents, fx, '2026-02-01', '2026-03-01');
        expect(s.realizedPL).toBe(100 + 150);
        expect(s.dividends).toBe(19 + 300);
    });

    it('excludes events outside the range', () => {
        const s = calculatePeriodStats(txs, realizedEvents, fx, '2026-02-02', '2026-02-28');
        expect(s.realizedPL).toBe(0);
        expect(s.dividends).toBe(19);
    });
});

describe('getStackedChartData', () => {
    it('tracks TWD cost per ticker over time, one point per date', () => {
        const data = getStackedChartData(txs, fx);
        expect(data[0]).toMatchObject({ date: '2026-01-02', '2330': 1000 });
        expect(data.find(p => p.date === '2026-02-01')).toMatchObject({ '2330': 500 });
        expect(new Set(data.map(p => p.date)).size).toBe(data.length);
    });
});
