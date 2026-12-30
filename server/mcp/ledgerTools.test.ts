import { describe, it, expect } from 'vitest';
import { openDatabase } from '../db/schema';
import { applyBatch, readSnapshot, ValidationError } from '../db/store';
import { addTrades, portfolioSummary, setCash } from './tools';
import { addLedgerEntries, deleteLedgerEntry, ledgerAccountsTool, ledgerChecksTool, ledgerDebtsTool, ledgerMonth, ledgerOverview, ledgerRecurringTool, listLedgerEntries, updateLedgerEntry } from './ledgerTools';

const NOW = '2026-11-10 12:00:00';

function seeded() {
    const db = openDatabase(':memory:');
    applyBatch(db, {
        baseRev: 0,
        settings: { fx_usd: 32, prices: { '2330': 1100 } },
        ledgerAccounts: { upsert: [
            { id: 'cash', name: '現金', type: 'cash', currency: 'TWD', openingBalance: 2000, archived: false, sortOrder: 0, note: '', createdAt: 0 },
            { id: 'card', name: '信用卡A', type: 'credit_card', currency: 'TWD', openingBalance: 0, archived: false, sortOrder: 1, note: '', createdAt: 0 },
            { id: 'tw', name: '台股', type: 'investment', currency: 'TWD', openingBalance: 999999, linkedMarket: 'TW', archived: false, sortOrder: 2, note: '', createdAt: 0 },
        ] },
        ledgerBudgets: { upsert: [{ id: 'b', category: '', amount: 10000, createdAt: 0 }] },
    });
    addTrades(db, [{ date: '2026-02-01', type: 'BUY', market: 'TW', ticker: '2330', price: 1000, quantity: 10 }], '2026-11-10', { adjustCash: false });
    addLedgerEntries(db, [
        { time: '2026-11-02 12:00:00', type: 'expense', amount: 300, account: '現金', category: 'eat' },
        { time: '2026-11-03 12:00:00', type: 'expense', amount: 1200, account: '信用卡A', category: 'shop', note: '鞋' },
        { time: '2026-10-03 12:00:00', type: 'expense', amount: 500, account: '現金', category: 'eat' },
        { time: '2026-11-04 12:00:00', type: 'lend', amount: 400, account: '現金', counterparty: '小明' },
    ]);
    return db;
}

describe('MCP ledger tools', () => {
    it('reports net worth with the stock portfolio instead of the linked account', () => {
        const o = ledgerOverview(seeded(), NOW);
        expect(o.netWorth.stocks).toBe(11000);
        // the unpaid 1200 on the card is shown but not in the total
        expect(o.netWorth.creditCards).toBe(-1200);
        expect(o.netWorth.total).toBe(2000 - 300 - 500 - 400 + 400 + 11000);
        expect(o.thisMonth).toMatchObject({ month: '2026-11', spent: 1500 });
        expect(o.thisMonth.budgets[0]).toMatchObject({ category: '(overall)', remaining: 8500 });
    });

    it('analyses a month against the previous ones', () => {
        const m = ledgerMonth(seeded(), { month: '2026-11' });
        expect(m.byCategory.find(c => c.category === 'eat')).toMatchObject({ spent: 300, previousMonth: 500 });
        expect(m.biggestExpenses[0]).toMatchObject({ category: 'shop', amountTWD: 1200, account: '信用卡A' });
        expect(() => ledgerMonth(seeded(), { month: '2026-1' })).toThrow(ValidationError);
    });

    it('lists, updates and deletes entries by account name', () => {
        const db = seeded();
        const list = listLedgerEntries(db, { account: '現金' });
        expect(list.total).toBe(3);
        const id = listLedgerEntries(db, { query: '鞋' }).entries[0].id;
        expect(updateLedgerEntry(db, id, { amount: 1000 }).after.amount).toBe(1000);
        deleteLedgerEntry(db, id);
        expect(listLedgerEntries(db, { query: '鞋' }).total).toBe(0);
        expect(() => addLedgerEntries(db, [{ type: 'expense', amount: 1, account: '不存在' }])).toThrow(/no account/);
        expect(() => addLedgerEntries(db, [{ type: 'lend', amount: 1, account: '現金' }])).toThrow(/counterparty/);
    });

    it('shows balances, debts and checks', () => {
        const db = seeded();
        expect(ledgerAccountsTool(db).accounts.find(a => a.name === '信用卡A')).toMatchObject({ balance: -1200 });
        expect(ledgerAccountsTool(db).accounts.find(a => a.name === '台股')!.valuedAtStockMarketTWD).toBe(11000);
        expect(ledgerDebtsTool(db).counterparties).toMatchObject([{ name: '小明', balance: 400 }]);
        expect(Array.isArray(ledgerChecksTool(db, NOW).issues)).toBe(true);
    });

    it('shows a trade settled from a ledger account as investment cash, and rejects a wrong-currency account', () => {
        const db = seeded();
        addTrades(db, [{ date: '2026-11-05', type: 'BUY', market: 'TW', ticker: '2330', price: 1000, quantity: 2, fee: 20, settlementAccount: '現金' }], '2026-11-10', { adjustCash: false });
        expect(ledgerAccountsTool(db).accounts.find(a => a.name === '現金')).toMatchObject({ balance: 2000 - 300 - 500 - 400 - 2020 });
        const synced = listLedgerEntries(db, { query: '2330' }).entries[0];
        expect(synced).toMatchObject({ type: 'transfer', account: '現金', toAccount: '台股', amountTWD: 2020, investmentFlow: true });
        expect(synced.fromStockTrade).toBeTruthy();
        // buying stock is not spending
        expect(ledgerMonth(db, { month: '2026-11' }).spent).toBe(1500);
        expect(() => updateLedgerEntry(db, synced.id, { amount: 1 })).toThrow(/stock trade/);
        expect(() => addTrades(db, [{ date: '2026-11-05', type: 'BUY', market: 'US', ticker: 'AAPL', price: 200, quantity: 1, exchangeRate: 31, settlement: 'FOREIGN', settlementAccount: '現金' }], '2026-11-10'))
            .toThrow(/can't settle a USD trade/);
    });

    it('uses ledger cash + bank accounts as the source of truth for investment cash and syncs both ways', () => {
        const db = seeded();
        // Initial cash account balance: 2000 - 300 - 500 - 400 = 800
        expect(portfolioSummary(db).cash.byCurrency.TWD).toBe(800);

        // Adding a trade with adjustCash (default true) auto-binds to default TWD account ('現金') and deducts from ledger + investment cash
        const { added } = addTrades(db, [{ date: '2026-11-05', type: 'BUY', market: 'TW', ticker: '2330', price: 100, quantity: 2, fee: 5 }], '2026-11-10');
        expect(added[0].settlementAccountId).toBe('cash');
        expect(ledgerAccountsTool(db).accounts.find(a => a.name === '現金')).toMatchObject({ balance: 800 - 205 });
        expect(portfolioSummary(db).cash.byCurrency.TWD).toBe(595);
        expect(readSnapshot(db).settings.cash_twd).toBe(595);

        // Adding an income or adjust entry in ledger mode updates investment cash and settings.cash_twd
        addLedgerEntries(db, [{ time: '2026-11-06 10:00:00', type: 'income', amount: 1000, account: '現金', category: 'salary' }]);
        expect(portfolioSummary(db).cash.byCurrency.TWD).toBe(1595);
        expect(readSnapshot(db).settings.cash_twd).toBe(1595);

        // Ledger-sourced cash is read-only for set_cash: corrections go on a ledger account
        expect(() => setCash(db, { currency: 'TWD', amount: 2000 })).toThrow(/cannot be set directly/);
        expect(portfolioSummary(db).cash.byCurrency.TWD).toBe(1595);

        // No USD cash / bank account: a USD-settled trade has nowhere to settle and moves nothing
        const usd = addTrades(db, [{ date: '2026-11-09', type: 'BUY', market: 'US', ticker: 'AAPL', price: 200, quantity: 1, settlement: 'FOREIGN' }], '2026-11-10').added[0];
        expect(usd.settlementAccountId).toBeUndefined();
        expect(usd.cashApplied).toBe(false);
    });

    it('stores fixed income / expenses and reports what is due', () => {
        const db = seeded();
        const base = { currency: 'TWD', category: '', subcategory: '', note: '', excludeFromBudget: false, frequency: 'monthly', interval: 1, active: true, createdAt: 0 } as const;
        applyBatch(db, {
            baseRev: readSnapshot(db).rev,
            ledgerRecurring: { upsert: [
                { ...base, id: 'pay', name: '薪資', type: 'income', amount: 50000, accountId: 'cash', startDate: '2026-08-05', lastDate: '2026-10-05', shares: [] },
                { ...base, id: 'sub', name: '串流訂閱', type: 'expense', amount: 390, accountId: 'card', startDate: '2026-11-20', shares: [{ name: '小明', amount: 260 }] },
            ] },
        });
        const stored = readSnapshot(db).ledgerRecurring;
        expect(stored.find(r => r.id === 'sub')).toMatchObject({ shares: [{ name: '小明', amount: 260 }], active: true, excludeFromBudget: false });
        expect(stored.find(r => r.id === 'sub')).not.toHaveProperty('lastDate');

        const out = ledgerRecurringTool(db, NOW);
        expect(out.due).toEqual([{ name: '薪資', date: '2026-11-05', type: 'income', amount: 50000, currency: 'TWD' }]);
        expect(out.monthlyIncomeTWD).toBe(50000);
        expect(out.monthlyExpenseTWD).toBe(130);
        expect(out.rules.find(r => r.id === 'sub')).toMatchObject({ schedule: '每月 20 日', account: '信用卡A', ownShare: 130, next: '2026-11-20' });

        const bad = (item: object) => () => applyBatch(db, { baseRev: readSnapshot(db).rev, ledgerRecurring: { upsert: [{ ...base, id: 'x', name: 'x', type: 'expense', amount: 100, startDate: '2026-11-01', shares: [], ...item } as never] } });
        expect(bad({ shares: [{ name: '小明', amount: 150 }] })).toThrow(ValidationError);
        expect(bad({ type: 'income', shares: [{ name: '小明', amount: 10 }] })).toThrow(ValidationError);
        expect(bad({ interval: 0 })).toThrow(ValidationError);
        expect(bad({ startDate: '11/01' })).toThrow(ValidationError);
    });
});
