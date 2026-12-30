import { describe, it, expect } from 'vitest';
import { biggestCategoryChanges, biggestExpenses, categoryTrends, monthAnalysis, previousMonthsStats } from './ledgerAnalysis';
import { monthStats } from './ledger';
import type { LedgerBudget, LedgerEntry } from '../types/ledger';

const fx = { USD: 32, JPY: 0.2 };
let seq = 0;
const entry = (over: Partial<LedgerEntry> & Pick<LedgerEntry, 'type' | 'amount'>): LedgerEntry => ({
    id: `e${++seq}`, time: '2026-11-05 12:00:00', fee: 0, currency: 'TWD', category: '', subcategory: '', counterparty: '',
    note: '', excludeFromBudget: false, createdAt: seq, ...over,
});

const entries: LedgerEntry[] = [
    // 2026-11
    entry({ type: 'expense', amount: 300, category: '餐飲', subcategory: '午餐' }),
    entry({ type: 'expense', amount: 200, category: '餐飲', subcategory: '晚餐' }),
    entry({ type: 'expense', amount: 100, category: '餐飲', subcategory: '午餐' }),
    entry({ type: 'expense', amount: 8000, category: '居住', subcategory: '房租', excludeFromBudget: true }),
    entry({ type: 'expense', amount: 50, currency: 'USD', exchangeRate: 30, category: '娛樂' }), // 1500 TWD at its own rate
    entry({ type: 'transfer', amount: 1000, fee: 15, toAmount: 985, accountId: 'a', toAccountId: 'b' }),
    entry({ type: 'writeoff', amount: 120, counterparty: '小華' }), // what they owed becomes my spending
    entry({ type: 'income', amount: 40000, category: '薪資' }),
    entry({ type: 'income', amount: 2000, category: '獎金' }),
    entry({ type: 'transfer', amount: 5000, accountId: 'a', toAccountId: 'stock:TW', investment: true }), // buying stock
    entry({ type: 'income', amount: 900, category: '股利', investment: true }),
    entry({ type: 'save', amount: 1000, piggyBankId: 'p' }),
    // 2026-10
    entry({ time: '2026-10-10 09:00:00', type: 'expense', amount: 900, category: '餐飲' }),
    entry({ time: '2026-10-11 09:00:00', type: 'expense', amount: 3000, category: '交通' }),
    entry({ time: '2026-10-25 09:00:00', type: 'income', amount: 40000, category: '薪資' }),
    // 2026-09, 2026-08
    entry({ time: '2026-09-10 09:00:00', type: 'expense', amount: 600, category: '餐飲' }),
    entry({ time: '2026-08-10 09:00:00', type: 'expense', amount: 300, category: '餐飲' }),
    // across the year boundary
    entry({ time: '2025-12-31 23:59:59', type: 'expense', amount: 700, category: '餐飲' }),
    entry({ time: '2026-01-01 00:00:00', type: 'expense', amount: 400, category: '餐飲' }),
];

describe('category trends', () => {
    it('groups spending by category and subcategory, with last month and the 3-month average', () => {
        const trends = categoryTrends(entries, fx, '2026-11');
        expect(trends.map(t => t.category)).toEqual(['居住', '娛樂', '餐飲', '分攤', '手續費']);
        const food = trends.find(t => t.category === '餐飲')!;
        expect(food).toMatchObject({ spent: 600, count: 3, previousMonth: 900, avgOfPrevious3Months: (900 + 600 + 300) / 3 });
        expect(food.subcategories).toEqual([{ subcategory: '午餐', spent: 400, count: 2 }, { subcategory: '晚餐', spent: 200, count: 1 }]);
        const total = 600 + 8000 + 1500 + 15 + 120;
        expect(food.share).toBeCloseTo(600 / total);
        expect(trends.find(t => t.category === '手續費')!.subcategories).toEqual([{ subcategory: '', spent: 15, count: 1 }]);
        // excluded from the budget: still spending, but not budget spending
        expect(trends.find(t => t.category === '居住')).toMatchObject({ spent: 8000, budgetSpent: 0 });
    });

    it('compares across the year boundary', () => {
        const jan = categoryTrends(entries, fx, '2026-01');
        expect(jan).toHaveLength(1);
        expect(jan[0]).toMatchObject({ category: '餐飲', spent: 400, previousMonth: 700, avgOfPrevious3Months: 700 / 3 });
        expect(previousMonthsStats(entries, fx, '2026-01').map(m => m.month)).toEqual(['2025-12', '2025-11', '2025-10']);
    });
});

describe('biggest changes', () => {
    it('ranks categories by the move against the 3-month average, including ones that stopped', () => {
        const stats = monthStats(entries, fx, '2026-11');
        const changes = biggestCategoryChanges(stats, previousMonthsStats(entries, fx, '2026-11'), 10);
        expect(changes[0]).toMatchObject({ category: '居住', delta: 8000, ratio: null });
        const transport = changes.find(c => c.category === '交通')!;
        expect(transport).toMatchObject({ spent: 0, previousMonth: 3000, delta: -1000, ratio: -1 });
        expect(changes.map(c => c.category)).toEqual(['居住', '娛樂', '交通', '分攤', '手續費']);
        // 餐飲 is right at its average (600 vs 1800 / 3): no move to report
        expect(changes.find(c => c.category === '餐飲')).toBeUndefined();
    });

    it('has nothing to compare without earlier spending', () => {
        expect(biggestCategoryChanges(monthStats(entries, fx, '2025-12'), previousMonthsStats(entries, fx, '2025-12'))).toEqual([]);
    });
});

describe('biggest expenses', () => {
    it('lists the largest spending in TWD, counting only the fee of a transfer and skipping investment flows', () => {
        const list = biggestExpenses(entries, fx, '2026-11', 10);
        expect(list.map(x => x.spentTWD)).toEqual([8000, 1500, 300, 200, 120, 100, 15]);
        expect(biggestExpenses(entries, fx, '2026-11', 2)).toHaveLength(2);
    });
});

describe('month analysis', () => {
    const budgets: LedgerBudget[] = [
        { id: 'b1', category: '', amount: 5000, createdAt: 0 },
        { id: 'b2', category: '居住', amount: 1000, createdAt: 0 },
    ];

    it('sums income, spending, net and saving rate without investment flows', () => {
        const a = monthAnalysis(entries, fx, '2026-11', budgets);
        const spent = 600 + 8000 + 1500 + 15 + 120;
        expect(a.spent).toBe(spent);
        expect(a.income).toBe(42000);
        expect(a.net).toBe(42000 - spent);
        expect(a.savingRate).toBeCloseTo((42000 - spent) / 42000);
        expect(a.excludedFromBudget).toBe(8000);
        expect(a.previous).toEqual({ month: '2026-10', income: 40000, spent: 3900, net: 36100 });
        expect(a.average3.spent).toBeCloseTo((3900 + 600 + 300) / 3);
        expect(a.incomeCategories).toEqual([
            { category: '薪資', income: 40000, share: 40000 / 42000 },
            { category: '獎金', income: 2000, share: 2000 / 42000 },
        ]);
    });

    it('compares budgets with budget-counted spending only', () => {
        const a = monthAnalysis(entries, fx, '2026-11', budgets);
        expect(a.budgets.find(b => b.category === '')!.spent).toBe(600 + 1500 + 15 + 120);
        expect(a.budgets.find(b => b.category === '居住')!.spent).toBe(0);
    });

    it('builds a 12-month trend ending at the month, across years', () => {
        const a = monthAnalysis(entries, fx, '2026-02');
        expect(a.trend).toHaveLength(12);
        expect(a.trend[0].month).toBe('2025-03');
        expect(a.trend.at(-1)!.month).toBe('2026-02');
        expect(a.trend.find(r => r.month === '2025-12')).toEqual({ month: '2025-12', income: 0, spent: 700, net: -700 });
    });

    it('handles an empty month', () => {
        const a = monthAnalysis([], fx, '2026-11', budgets);
        expect(a).toMatchObject({ spent: 0, income: 0, net: 0, savingRate: null, categories: [], changes: [], biggest: [] });
        expect(a.budgets[0]).toMatchObject({ category: '', spent: 0, remaining: 5000 });
    });
});
