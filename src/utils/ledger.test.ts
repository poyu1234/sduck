import { describe, it, expect } from 'vitest';
import {
    accountBalances, accountLedger, addMonths, budgetLines, dailyAllowance, dailyStats, debtsByCounterparty,
    ledgerNetWorth, monthStats, netWorthHistory, piggyProgress, spentTWD,
} from './ledger';
import type { LedgerAccount, LedgerEntry, PiggyBank } from '../types/ledger';

const fx = { USD: 32, JPY: 0.2 };
const acct = (id: string, over: Partial<LedgerAccount> = {}): LedgerAccount => ({
    id, name: id, type: 'bank', currency: 'TWD', openingBalance: 0, archived: false, sortOrder: 0, note: '', createdAt: 0, ...over,
});
let seq = 0;
const entry = (over: Partial<LedgerEntry> & Pick<LedgerEntry, 'type' | 'amount'>): LedgerEntry => ({
    id: `e${++seq}`, time: '2026-11-05 12:00:00', fee: 0, currency: 'TWD', category: '', subcategory: '', counterparty: '',
    note: '', excludeFromBudget: false, createdAt: seq, ...over,
});

const accounts = [acct('bank', { openingBalance: 10000 }), acct('cash', { type: 'cash' }), acct('card', { type: 'credit_card', creditLimit: 50000 }), acct('usd', { currency: 'USD' })];

describe('account balances', () => {
    it('moves money for each entry type, transfers net of the fee', () => {
        const entries = [
            entry({ type: 'expense', amount: 300, accountId: 'card', category: 'eat' }),
            entry({ type: 'income', amount: 50000, accountId: 'bank' }),
            entry({ type: 'transfer', amount: 2000, fee: 15, toAmount: 1985, accountId: 'bank', toAccountId: 'cash' }),
            entry({ type: 'transfer', amount: 300, accountId: 'bank', toAccountId: 'card' }), // card payment
            entry({ type: 'lend', amount: 500, accountId: 'cash', counterparty: '小明' }),
            entry({ type: 'collect', amount: 200, accountId: 'bank', counterparty: '小明' }),
            entry({ type: 'adjust', amount: -85, accountId: 'cash' }),
            entry({ type: 'save', amount: 1000, piggyBankId: 'p1' }),
        ];
        const b = accountBalances(accounts, entries, fx);
        expect(b.get('bank')).toBe(10000 + 50000 - 2000 - 300 + 200);
        expect(b.get('cash')).toBe(1985 - 500 - 85);
        expect(b.get('card')).toBe(0);
    });

    it('converts entries in another currency through TWD at the entry rate', () => {
        const entries = [
            entry({ type: 'expense', amount: 1000, currency: 'JPY', exchangeRate: 0.21, accountId: 'card' }),
            entry({ type: 'income', amount: 640, currency: 'TWD', accountId: 'usd' }),
            entry({ type: 'expense', amount: 10, currency: 'USD', exchangeRate: 31, accountId: 'usd' }),
        ];
        const b = accountBalances(accounts, entries, fx);
        expect(b.get('card')).toBeCloseTo(-210, 9);
        expect(b.get('usd')).toBeCloseTo(640 / 32 - 10, 9);
    });

    it('lists an account with running balances, newest first, and stops at a time', () => {
        const entries = [
            entry({ type: 'expense', amount: 100, accountId: 'bank', time: '2026-11-01 08:00:00' }),
            entry({ type: 'expense', amount: 50, accountId: 'bank', time: '2026-11-02 08:00:00' }),
        ];
        expect(accountLedger(accounts[0], entries, fx).map(r => r.balance)).toEqual([9850, 9900]);
        expect(accountBalances(accounts, entries, fx, '2026-11-01 23:59:59').get('bank')).toBe(9900);
    });
});

describe('spending, budgets and the calendar', () => {
    const entries = [
        entry({ type: 'expense', amount: 200, accountId: 'cash', category: 'eat', time: '2026-11-01 12:00:00' }),
        entry({ type: 'expense', amount: 9000, accountId: 'bank', category: 'life', time: '2026-11-01 13:00:00', excludeFromBudget: true }),
        entry({ type: 'expense', amount: 100, accountId: 'cash', category: 'eat', time: '2026-11-03 12:00:00' }),
        entry({ type: 'transfer', amount: 1015, fee: 15, accountId: 'bank', toAccountId: 'cash', time: '2026-11-03 13:00:00' }),
        entry({ type: 'writeoff', amount: 120, counterparty: '日本旅行', category: 'travel', time: '2026-11-03 14:00:00' }),
        entry({ type: 'lend', amount: 999, accountId: 'cash', counterparty: '小明', time: '2026-11-03 15:00:00' }),
        entry({ type: 'income', amount: 30000, accountId: 'bank', category: 'Income', time: '2026-11-05 09:00:00' }),
        entry({ type: 'expense', amount: 50, accountId: 'cash', category: 'eat', time: '2026-10-31 12:00:00' }),
    ];

    it('counts expenses, fees and written-off debts as spending, not loans', () => {
        expect(entries.map(e => spentTWD(e, fx))).toEqual([200, 9000, 100, 15, 120, 0, 0, 50]);
        const m = monthStats(entries, fx, '2026-11');
        expect(m.spent).toBe(9435);
        expect(m.budgetSpent).toBe(435);
        expect(m.income).toBe(30000);
        expect(m.byCategory.map(c => [c.category, c.spent])).toEqual([['life', 9000], ['eat', 300], ['travel', 120], ['手續費', 15]]);
    });

    it('builds day totals and the daily allowance', () => {
        const days = dailyStats(entries, fx, '2026-11-01', '2026-11-30');
        expect(days.get('2026-11-01')).toMatchObject({ spent: 9200, budgetSpent: 200, count: 2 });
        expect(days.get('2026-11-03')).toMatchObject({ budgetSpent: 235, count: 4 });
        // 15,000 for November: 500 a day; 435 spent before the 4th leaves 14,565 for 27 days
        const a = dailyAllowance(15000, '2026-11', days, '2026-11-04')!;
        expect(a.base).toBe(500);
        expect(a.daysLeft).toBe(27);
        expect(a.today).toBeCloseTo(14565 / 27, 9);
        expect(dailyAllowance(0, '2026-11', days, '2026-11-04')).toBeNull();
    });

    it('compares spending with overall and category budgets', () => {
        const lines = budgetLines([
            { id: 'b0', category: '', amount: 15000, createdAt: 0 },
            { id: 'b1', category: 'eat', amount: 200, createdAt: 0 },
        ], monthStats(entries, fx, '2026-11'));
        expect(lines.map(l => [l.category, l.spent, l.remaining])).toEqual([['', 435, 14565], ['eat', 300, -100]]);
    });
});

describe('debts', () => {
    it('nets lend, collect, borrow, repay and write-offs per person or group', () => {
        const entries = [
            entry({ type: 'lend', amount: 540, accountId: 'cash', counterparty: '小明', time: '2026-11-01 10:00:00' }),
            entry({ type: 'collect', amount: 540, accountId: 'bank', counterparty: '小明', time: '2026-11-02 10:00:00' }),
            entry({ type: 'lend', amount: 150, accountId: 'cash', counterparty: '小明', time: '2026-11-08 10:00:00' }),
            entry({ type: 'borrow', amount: 255, accountId: 'cash', counterparty: '小明', time: '2026-11-03 10:00:00' }),
            entry({ type: 'lend', amount: 1902, accountId: 'card', counterparty: '日本旅行' }),
            entry({ type: 'collect', amount: 282, accountId: 'bank', counterparty: '日本旅行' }),
            entry({ type: 'writeoff', amount: 634, counterparty: '日本旅行', category: 'travel' }),
            entry({ type: 'borrow', amount: 10, currency: 'USD', exchangeRate: 30, accountId: 'usd', counterparty: 'Alex' }),
        ];
        const d = debtsByCounterparty(entries, fx);
        expect(d.map(x => [x.name, x.balance])).toEqual([['日本旅行', 986], ['Alex', -300], ['小明', -105]]);
        expect(d.find(x => x.name === '小明')!.lastTime).toBe('2026-11-08 10:00:00');
    });
});

describe('piggy banks', () => {
    const piggy: PiggyBank = { id: 'p1', name: '日本', target: 30000, currency: 'TWD', targetDate: '2027-03-31', archived: false, note: '', createdAt: 0 };

    it('sums save entries, or follows a linked account', () => {
        const entries = [entry({ type: 'save', amount: 6000, piggyBankId: 'p1' }), entry({ type: 'save', amount: -1000, piggyBankId: 'p1' })];
        const p = piggyProgress(piggy, entries, new Map(), accounts, fx, '2026-11-10');
        expect(p.saved).toBe(5000);
        expect(p.remaining).toBe(25000);
        expect(p.perMonth).toBeCloseTo(25000 / 5, 9); // Nov..Mar
        const linked = piggyProgress({ ...piggy, accountId: 'usd' }, [], new Map([['usd', 100]]), accounts, fx, '2026-11-10');
        expect(linked.saved).toBe(3200);
    });
});

describe('net worth', () => {
    it('adds debts and the stock portfolio, replacing stock-linked accounts', () => {
        const all = [...accounts, acct('tw', { type: 'investment', linkedMarket: 'TW', openingBalance: 99999 })];
        const entries = [
            entry({ type: 'expense', amount: 3000, accountId: 'card' }),
            entry({ type: 'lend', amount: 500, accountId: 'bank', counterparty: '小明' }),
            entry({ type: 'borrow', amount: 200, accountId: 'bank', counterparty: '小華' }),
        ];
        const nw = ledgerNetWorth({ accounts: all, entries, fx, stock: { byMarket: { TW: 100000, US: 50000 }, cashTWD: 0 } });
        expect(nw.accountsTWD).toBe(10000 - 500 + 200 - 3000);
        expect(nw.creditCardTWD).toBe(-3000);
        expect(nw.receivableTWD).toBe(500);
        expect(nw.payableTWD).toBe(200);
        expect(nw.stocksTWD).toBe(150000);
        expect(nw.totalTWD).toBe(6700 + 500 - 200 + 150000 + 3000); // the card's -3000 is not counted
        expect(nw.accounts.find(l => l.account.id === 'tw')!.replacedByStocks).toBe(true);
        // without ledger cash / bank accounts, the stock mode cash is the cash record
        expect(ledgerNetWorth({ accounts: all, entries, fx, stock: { byMarket: {}, cashTWD: 8000 } }).stockCashTWD).toBe(8000);
    });

    it('replays month ends for the history chart', () => {
        const entries = [
            entry({ type: 'income', amount: 1000, accountId: 'bank', time: '2026-09-15 10:00:00' }),
            entry({ type: 'lend', amount: 300, accountId: 'bank', counterparty: 'x', time: '2026-10-02 10:00:00' }),
            entry({ type: 'expense', amount: 400, accountId: 'bank', time: '2026-10-31 23:00:00' }),
        ];
        expect(netWorthHistory([acct('bank', { openingBalance: 100 })], entries, fx, '2026-11', 3))
            .toEqual([{ month: '2026-09', netWorth: 1100 }, { month: '2026-10', netWorth: 700 }, { month: '2026-11', netWorth: 700 }]);
        // A card purchase leaves the history alone until the bill is paid from the bank
        const card = [acct('bank', { openingBalance: 1000 }), acct('card', { type: 'credit_card' })];
        const withCard = [
            entry({ type: 'expense', amount: 300, accountId: 'card', time: '2026-10-05 10:00:00' }),
            entry({ type: 'transfer', amount: 300, accountId: 'bank', toAccountId: 'card', category: 'repay', time: '2026-11-10 10:00:00' }),
        ];
        expect(netWorthHistory(card, withCard, fx, '2026-11', 2))
            .toEqual([{ month: '2026-10', netWorth: 1000 }, { month: '2026-11', netWorth: 700 }]);
        expect(addMonths('2026-11', 3)).toBe('2027-02');
        expect(addMonths('2026-01', -1)).toBe('2025-12');
    });
});
