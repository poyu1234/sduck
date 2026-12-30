import { describe, it, expect } from 'vitest';
import { applyDelta, cashDelta, cashEffect, mergeDeltas } from './cashEffect';
import type { Transaction } from '../types';

const tx = (over: Partial<Transaction>): Transaction => ({
    id: 'x', date: '2026-11-03', type: 'BUY', market: 'US', ticker: 'AAPL', price: 100, quantity: 10,
    fee: 1, tax: 0, exchangeRate: 32, note: '', createdAt: 1, cashApplied: true, ...over,
});

describe('cashEffect', () => {
    it('moves TWD cash for TW trades and TWD-settled foreign trades', () => {
        expect(cashEffect(tx({ market: 'TW', ticker: '2330', price: 1000, quantity: 10, fee: 20, exchangeRate: 1 })))
            .toEqual({ key: 'cash_twd', amount: -10020 });
        expect(cashEffect(tx({ settlement: 'TWD' }))).toEqual({ key: 'cash_twd', amount: -1001 * 32 });
        expect(cashEffect(tx({}))).toEqual({ key: 'cash_twd', amount: -1001 * 32 }); // older records: TWD
    });

    it('moves the foreign balance for foreign-settled trades', () => {
        expect(cashEffect(tx({ settlement: 'FOREIGN', type: 'SELL', tax: 2 }))).toEqual({ key: 'cash_usd', amount: 1000 - 1 - 2 });
        expect(cashEffect(tx({ settlement: 'FOREIGN', market: 'JP', ticker: '7203', type: 'DIVIDEND', price: 50, quantity: 100, fee: 0 })))
            .toEqual({ key: 'cash_jpy', amount: 5000 });
    });
});

describe('cashDelta', () => {
    it('applies a new trade, reverses a deleted one, and nets an edit', () => {
        const t = tx({ settlement: 'FOREIGN' });
        expect(cashDelta(null, t)).toEqual({ cash_usd: -1001 });
        expect(cashDelta(t, null)).toEqual({ cash_usd: 1001 });
        expect(cashDelta(t, { ...t, quantity: 12 })).toEqual({ cash_usd: -200 });
        // switching settlement moves the money between accounts
        expect(cashDelta(t, { ...t, settlement: 'TWD' })).toEqual({ cash_usd: 1001, cash_twd: -1001 * 32 });
    });

    it('never touches cash for trades that did not move it', () => {
        expect(cashDelta(tx({ cashApplied: false }), null)).toEqual({});
        expect(cashDelta(null, tx({ cashApplied: undefined }))).toEqual({});
        expect(cashDelta(tx({}), tx({}))).toEqual({});
    });

    it('merges and rounds', () => {
        expect(mergeDeltas([{ cash_twd: 1 }, { cash_twd: 2, cash_usd: 3 }])).toEqual({ cash_twd: 3, cash_usd: 3 });
        expect(applyDelta(0.1, 0.2)).toBe(0.3);
    });
});

describe('cashEffect — bonds', () => {
    it('pays accrued interest on a buy and receives it on a sell', () => {
        const bond = { ticker: 'US912828XX', price: 0.985, quantity: 10000, fee: 0, accruedInterest: 100, settlement: 'FOREIGN' as const };
        expect(cashEffect(tx(bond))).toEqual({ key: 'cash_usd', amount: -(9850 + 100) });
        expect(cashEffect(tx({ ...bond, type: 'SELL' }))!.amount).toBeCloseTo(9850 + 100, 9);
        // a coupon carries no accrued interest even if the field is set
        expect(cashEffect(tx({ ...bond, type: 'DIVIDEND', price: 0.02 }))!.amount).toBeCloseTo(200, 9);
    });
});
