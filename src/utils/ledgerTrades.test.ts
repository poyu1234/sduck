import { describe, it, expect } from 'vitest';
import { buildLedgerEntries, defaultSettlementAccount, ledgerCashByCurrency, tradeLedgerEntries } from './ledgerTrades';
import { accountBalances, monthStats } from './ledger';
import type { Transaction } from '../types';
import type { LedgerAccount, LedgerEntry } from '../types/ledger';

const fx = { USD: 32, JPY: 0.2 };
const acct = (id: string, over: Partial<LedgerAccount> = {}): LedgerAccount => ({
    id, name: id, type: 'bank', currency: 'TWD', openingBalance: 0, archived: false, sortOrder: 0, note: '', createdAt: 0, ...over,
});
const accounts = [acct('bank', { openingBalance: 100000 }), acct('usd', { currency: 'USD', openingBalance: 1000 }), acct('tw', { type: 'investment', linkedMarket: 'TW' })];
let seq = 0;
const trade = (over: Partial<Transaction>): Transaction => ({
    id: `t${++seq}`, date: '2026-11-05', type: 'BUY', market: 'TW', ticker: '2330', price: 1000, quantity: 10, fee: 14, tax: 0,
    exchangeRate: 1, note: '', createdAt: seq, settlementAccountId: 'bank', ...over,
});

describe('trades in the ledger', () => {
    it('turns buys, sells and dividends into cash moving to and from the stock side', () => {
        const entries = tradeLedgerEntries([
            trade({}),
            trade({ type: 'SELL', price: 1100, quantity: 5, fee: 7, tax: 16 }),
            trade({ type: 'DIVIDEND', price: 5, quantity: 10, fee: 0 }),
            trade({ market: 'US', ticker: 'AAPL', price: 200, quantity: 2, fee: 1, exchangeRate: 31, settlement: 'TWD' }),
            trade({ market: 'US', ticker: 'QQQ', price: 600, quantity: 1, fee: 1, exchangeRate: 31, settlement: 'FOREIGN', settlementAccountId: 'usd' }),
            trade({ settlementAccountId: undefined }),
        ], accounts);
        expect(entries.map(e => [e.type, e.accountId, e.toAccountId, e.amount, e.currency])).toEqual([
            ['transfer', 'bank', 'tw', 10014, 'TWD'],
            ['transfer', 'tw', 'bank', 5500 - 7 - 16, 'TWD'],
            ['income', 'bank', undefined, 50, 'TWD'],
            ['transfer', 'bank', 'stock:US', 401 * 31, 'TWD'],
            ['transfer', 'usd', 'stock:US', 601, 'USD'],
        ]);
        expect(entries.every(e => e.investment && e.tradeId && e.fee === 0)).toBe(true);
    });

    it('moves balances but is not living income or spending, and marks iCost stock rows the same way', () => {
        const stored: LedgerEntry[] = [
            { id: 'e1', time: '2026-11-02 10:00:00', type: 'expense', accountId: 'bank', amount: 300, fee: 0, currency: 'TWD', category: 'eat', subcategory: '', counterparty: '', note: '', excludeFromBudget: false, createdAt: 0 },
            { id: 'e2', time: '2026-11-03 10:00:00', type: 'expense', accountId: 'bank', amount: 5000, fee: 0, currency: 'TWD', category: 'invest', subcategory: 'stock ', counterparty: '', note: '', excludeFromBudget: false, createdAt: 0 },
            { id: 'e3', time: '2026-11-04 10:00:00', type: 'adjust', accountId: 'tw', amount: 99999, fee: 0, currency: 'TWD', category: 'update balance', subcategory: '', counterparty: '', note: '', excludeFromBudget: false, createdAt: 0 },
        ];
        const all = buildLedgerEntries({ entries: stored, accounts, trades: [trade({}), trade({ type: 'DIVIDEND', price: 5, quantity: 10, fee: 0 })] });
        expect(all.filter(e => e.investment).map(e => e.id)).toEqual(['e2', 'e3', `t${seq - 1}`.replace(/^/, 'trade:'), `trade:t${seq}`]);
        expect(accountBalances(accounts, all, fx).get('bank')).toBe(100000 - 300 - 5000 - 10014 + 50);
        const m = monthStats(all, fx, '2026-11');
        expect(m.spent).toBe(300);
        expect(m.income).toBe(0);
    });

    it('defaults to the account the latest trade in that currency used, or falls back to ledger investment transfers and bank/cash accounts', () => {
        const trades = [trade({ date: '2026-10-01' }), trade({ date: '2026-11-01', settlementAccountId: 'bank2' }), trade({ settlementAccountId: 'usd', settlement: 'FOREIGN', market: 'US' })];
        const accts = [...accounts, acct('bank2')];
        expect(defaultSettlementAccount(trades, accts, 'TWD')).toBe('bank2');
        expect(defaultSettlementAccount(trades, accts, 'USD')).toBe('usd');
        expect(defaultSettlementAccount(trades, accts, 'JPY')).toBeUndefined();
        expect(defaultSettlementAccount(trades, [...accounts, acct('bank2', { archived: true })], 'TWD')).toBe('bank');

        // When no trades have settlementAccountId yet, falls back to the latest investment transfer in ledgerEntries
        const entries: LedgerEntry[] = [
            { id: 'e1', time: '2026-11-01 10:00:00', type: 'transfer', accountId: 'bank2', toAccountId: 'tw', amount: 5000, toAmount: 5000, fee: 0, currency: 'TWD', category: 'transfer', subcategory: '', counterparty: '', note: '', excludeFromBudget: false, createdAt: 0 },
        ];
        expect(defaultSettlementAccount([], accts, 'TWD', entries)).toBe('bank2');
        // When no entries match either, falls back to the first bank (or cash) account in that currency
        expect(defaultSettlementAccount([], accts, 'USD', [])).toBe('usd');
    });

    it('computes investment cash from unarchived cash + bank accounts only', () => {
        const mixedAccounts = [
            acct('cash_twd', { type: 'cash', openingBalance: 1500 }),
            acct('bank_twd', { type: 'bank', openingBalance: 80000 }),
            acct('ewallet_twd', { type: 'e_wallet', openingBalance: 500 }),
            acct('card_twd', { type: 'credit_card', openingBalance: -3000 }),
            acct('archived_twd', { type: 'bank', openingBalance: 9999, archived: true }),
            acct('bank_usd', { type: 'bank', currency: 'USD', openingBalance: 2000 }),
            acct('cash_jpy', { type: 'cash', currency: 'JPY', openingBalance: 50000 }),
            acct('tw', { type: 'investment', linkedMarket: 'TW', openingBalance: 300000 }),
        ];
        const cash = ledgerCashByCurrency({
            accounts: mixedAccounts,
            entries: [],
            trades: [trade({ settlementAccountId: 'bank_twd', price: 1000, quantity: 10, fee: 14 })],
            fx,
        });
        expect(cash).toEqual({
            TWD: 1500 + 80000 - 10014,
            USD: 2000,
            JPY: 50000,
        });
        expect(ledgerCashByCurrency({ accounts: [acct('tw', { type: 'investment', linkedMarket: 'TW' })], entries: [], trades: [], fx })).toBeNull();
    });
});

describe('trade entries and the future-date check', () => {
    it('does not flag a trade dated today as in the future', async () => {
        const { ledgerChecks } = await import('./ledgerChecks');
        const all = buildLedgerEntries({ entries: [], accounts, trades: [trade({ date: '2026-11-10' }), trade({ date: '2026-11-11' })] });
        const future = ledgerChecks({ accounts, entries: all, budgets: [], fx, now: '2026-11-10 08:00:00' }).find(i => i.kind === 'future');
        expect(future?.entryIds).toHaveLength(1);
    });
});
