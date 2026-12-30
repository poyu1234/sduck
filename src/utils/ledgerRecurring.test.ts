import { describe, it, expect } from 'vitest';
import {
    monthlyEquivalentTWD, nextOccurrence, occurrenceAt, occurrencesBetween, pendingRecurring, recurringEntries, recurringSummary, scheduleLabel, splitShares,
} from './ledgerRecurring';
import type { LedgerRecurring } from '../types/ledger';

const rule = (over: Partial<LedgerRecurring> = {}): LedgerRecurring => ({
    id: 'r1', name: '串流訂閱', type: 'expense', amount: 390, currency: 'TWD', accountId: 'card', category: '訂閱', subcategory: '', note: '',
    excludeFromBudget: false, frequency: 'monthly', interval: 1, startDate: '2026-01-31', shares: [], active: true, createdAt: 0, ...over,
});
const fx = { USD: 32, JPY: 0.2 };

describe('schedule', () => {
    it('keeps the day of month, clamped to the month end', () => {
        const r = rule();
        expect([0, 1, 2, 3].map(k => occurrenceAt(r, k))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
        expect(occurrenceAt(rule({ startDate: '2024-02-29', frequency: 'yearly' }), 1)).toBe('2025-02-28');
        expect(occurrenceAt(rule({ startDate: '2026-11-06', frequency: 'weekly', interval: 2 }), 2)).toBe('2026-12-04');
        expect(occurrenceAt(rule({ startDate: '2026-11-05', interval: 3 }), 1)).toBe('2027-02-05');
    });

    it('lists occurrences in a window and stops at the end date', () => {
        const r = rule({ startDate: '2026-08-05', endDate: '2026-10-31' });
        expect(occurrencesBetween(r, undefined, '2026-12-31')).toEqual(['2026-08-05', '2026-09-05', '2026-10-05']);
        expect(occurrencesBetween(r, '2026-08-05', '2026-09-30')).toEqual(['2026-09-05']);
        expect(nextOccurrence(r, '2026-09-05')).toBe('2026-10-05');
        expect(nextOccurrence(r, '2026-10-05')).toBeNull();
    });

    it('describes itself', () => {
        expect(scheduleLabel(rule({ startDate: '2026-11-05' }))).toBe('每月 5 日');
        expect(scheduleLabel(rule({ startDate: '2026-11-06', frequency: 'weekly', interval: 2 }))).toBe('每 2 週週五');
        expect(scheduleLabel(rule({ startDate: '2026-03-15', frequency: 'yearly' }))).toBe('每年 3/15');
    });
});

describe('what is due', () => {
    it('asks about every occurrence after the last answered one, up to today', () => {
        const salary = rule({ id: 'pay', name: '薪資', type: 'income', amount: 50000, startDate: '2026-08-05', lastDate: '2026-09-05' });
        const paused = rule({ id: 'off', startDate: '2026-01-01', active: false });
        const future = rule({ id: 'later', startDate: '2026-12-01' });
        const due = pendingRecurring([salary, paused, future], '2026-11-05');
        expect(due.map(p => [p.rule.id, p.date])).toEqual([['pay', '2026-10-05'], ['pay', '2026-11-05']]);
        expect(pendingRecurring([{ ...salary, lastDate: '2026-11-05' }], '2026-11-30')).toEqual([]);
    });

    it('only asks about the latest few of a long-neglected rule', () => {
        const due = pendingRecurring([rule({ startDate: '2024-01-05' })], '2026-11-05');
        expect(due).toHaveLength(6);
        expect(due[due.length - 1].date).toBe('2026-11-05');
    });
});

describe('recording', () => {
    let n = 0;
    const id = () => `e${++n}`;

    it('records income as one entry', () => {
        const [e, ...rest] = recurringEntries(rule({ type: 'income', name: '薪資', amount: 50000, category: '薪資', accountId: 'bank' }), '2026-11-05', { id, now: 1, amount: 52000 });
        expect(rest).toHaveLength(0);
        expect(e).toMatchObject({ type: 'income', amount: 52000, accountId: 'bank', time: '2026-11-05 12:00:00', category: '薪資', note: '薪資', importKey: 'recurring:r1:2026-11-05:0' });
    });

    it('splits a shared subscription into my expense and what the others owe', () => {
        const shared = rule({ amount: 390, shares: [{ name: '小明', amount: 130 }, { name: '小華', amount: 130 }, { name: '', amount: 50 }] });
        expect(splitShares(shared, 390)).toEqual({ shares: [{ name: '小明', amount: 130 }, { name: '小華', amount: 130 }], mine: 130 });
        const entries = recurringEntries(shared, '2026-11-30', { id, now: 10 });
        expect(entries.map(e => [e.type, e.amount, e.counterparty])).toEqual([['expense', 130, ''], ['lend', 130, '小明'], ['lend', 130, '小華']]);
        expect(entries.every(e => e.accountId === 'card')).toBe(true);
        expect(new Set(entries.map(e => e.importKey)).size).toBe(3);
        // paying only for others leaves no expense of my own
        expect(recurringEntries(rule({ amount: 100, shares: [{ name: '小明', amount: 100 }] }), '2026-11-30', { id, now: 1 }).map(e => e.type)).toEqual(['lend']);
    });

    it('carries the exchange rate for foreign amounts', () => {
        const [e] = recurringEntries(rule({ currency: 'USD', amount: 10 }), '2026-11-30', { id, now: 1, exchangeRate: 32 });
        expect(e).toMatchObject({ currency: 'USD', exchangeRate: 32, excludeFromBudget: false });
    });
});

describe('monthly totals', () => {
    it('converts every schedule to a month and counts only my own part', () => {
        expect(monthlyEquivalentTWD(rule({ amount: 1200, frequency: 'yearly' }), fx)).toBe(100);
        expect(monthlyEquivalentTWD(rule({ amount: 300, interval: 3 }), fx)).toBe(100);
        expect(monthlyEquivalentTWD(rule({ amount: 10, currency: 'USD' }), fx)).toBe(320);
        expect(monthlyEquivalentTWD(rule({ amount: 390, shares: [{ name: '小明', amount: 260 }] }), fx)).toBe(130);
        const s = recurringSummary([
            rule({ type: 'income', amount: 50000 }), rule({ amount: 15000 }), rule({ amount: 999, active: false }), rule({ amount: 500, endDate: '2026-01-01' }),
        ], fx, '2026-11-05');
        expect(s).toEqual({ incomeTWD: 50000, expenseTWD: 15000, count: 2 });
    });
});
