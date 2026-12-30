import { describe, it, expect } from 'vitest';
import { ICOST_COLUMNS, guessAccount, materializeImport, parseCsv, parseICostCsv, planICostImport } from './ledgerImport';
import { ledgerChecks } from './ledgerChecks';
import { buildLedgerEntries } from './ledgerTrades';
import type { Transaction } from '../types';
import { accountBalances, debtsByCounterparty } from './ledger';
import type { LedgerAccount, LedgerEntry } from '../types/ledger';

const row = (over: Partial<Record<typeof ICOST_COLUMNS[number], string>>) =>
    ICOST_COLUMNS.map(c => over[c] ?? (c === 'Ledger' ? '日常' : c === 'Tag' ? '/' : '')).map(v => (/[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',');

const csv = '﻿' + [
    ICOST_COLUMNS.join(','),
    row({ Category: 'Expense', Time: '2026-11-09 18:30:00', Account: '現金', Currency: 'NT$', Amount: '-45', 'Basic Category': 'eat', 'Secondary Category': 'drink', Remark: '奶茶, 大杯' }),
    // card payment: bank → card
    row({ Category: 'Expense', Time: '2026-11-08 10:00:00', Account: '銀行活期台幣', Currency: 'NT$', Amount: '-5000', 'Basic Category': 'repay', 'Secondary Category': 'repay' }),
    row({ Category: 'Income', Time: '2026-11-08 10:00:00', Account: '信用卡A', Currency: 'NT$', Amount: '5000', 'Basic Category': 'repay', 'Secondary Category': 'repay' }),
    // USD transfer with a fee taken from the sender
    row({ Category: 'Expense', Time: '2026-11-06 09:30:00', Account: '數位活期美元', Currency: '$', Amount: '-1015', 'Basic Category': 'transfer', 'Secondary Category': 'transfer', 'Handling Fee': '15', 'Exchange Rate': '32.5' }),
    row({ Category: 'Income', Time: '2026-11-06 09:30:00', Account: '銀行活期美金', Currency: '$', Amount: '1000', 'Basic Category': 'transfer', 'Secondary Category': 'transfer', 'Exchange Rate': '32.5' }),
    row({ Category: 'Expense', Time: '2026-11-05 14:00:00', Account: '信用卡A', Currency: 'NT$', Amount: '-2400', 'Basic Category': 'Lend', 'Secondary Category': 'Lend', 'Take Back': '300', 'Lender/Borrower': '日本旅行', Remark: '租車' }),
    row({ Category: 'Income', Time: '2026-11-07 21:00:00', Account: '銀行活期台幣', Currency: 'NT$', Amount: '300', 'Basic Category': 'Take Back', 'Secondary Category': 'Take Back', 'Lender/Borrower': '日本旅行' }),
    row({ Category: 'Income', Time: '2026-10-20 20:00:00', Account: '現金', Currency: 'NT$', Amount: '320', 'Basic Category': 'Borrow', 'Secondary Category': 'Borrow', 'Return Back': '320', 'Lender/Borrower': '小明' }),
    row({ Category: 'Expense', Time: '2026-11-07 20:30:00', Account: '銀行活期台幣', Currency: 'NT$', Amount: '-320', 'Basic Category': 'Return Back', 'Secondary Category': 'Return Back', 'Lender/Borrower': '小明' }),
    row({ Category: 'Income', Time: '2026-03-04 20:00:00', Account: '/', Currency: 'NT$', Amount: '200', 'Basic Category': 'Take Back', 'Secondary Category': 'Take Back', 'Lender/Borrower': '社團團費' }),
    row({ Category: 'Expense', Time: '2026-10-26 17:00:00', Account: '悠遊卡', Currency: 'NT$', Amount: '-80', 'Basic Category': 'update balance', 'Secondary Category': 'update balance' }),
    row({ Category: 'Income', Time: '2025-07-12 20:00:00', Account: '信用卡B', Currency: 'NT$', Amount: '0', 'Basic Category': 'update arrears', 'Secondary Category': 'update arrears' }),
    row({ Category: 'Expense', Time: '2026-06-01 09:00:00', Account: '信用卡A', Currency: '円', Amount: '-1200', 'Basic Category': 'travel', 'Secondary Category': 'traffic', 'Exchange Rate': '0.2' }),
    row({ Category: 'Expense', Time: '2026-06-01 09:00:00', Account: '台股', Currency: 'NT$', Amount: '-100', 'Basic Category': 'transfer', 'Secondary Category': 'transfer' }),
    row({ Category: 'Expense', Time: '2026-06-02 09:00:00', Account: '現金', Currency: 'NT$', Amount: '-40', 'Basic Category': 'eat', 'Secondary Category': 'drink' }),
    row({ Category: 'Expense', Time: '2026-06-02 09:00:00', Account: '現金', Currency: 'NT$', Amount: '-40', 'Basic Category': 'eat', 'Secondary Category': 'drink' }) + ',',
].join('\r\n');

let n = 0;
const makeId = () => `id${++n}`;

describe('iCost import', () => {
    it('parses quoted fields and a stray trailing column', () => {
        expect(parseCsv('a,"b,c","d ""e"""\r\n1,2,3\n')).toEqual([['a', 'b,c', 'd "e"'], ['1', '2', '3']]);
        const { rows } = parseICostCsv(csv);
        expect(rows).toHaveLength(16);
        expect(rows[0]).toMatchObject({ kind: 'Expense', account: '現金', currency: 'TWD', amount: -45, remark: '奶茶, 大杯' });
        expect(rows[3]).toMatchObject({ currency: 'USD', fee: 15, exchangeRate: 32.5 });
        expect(() => parseICostCsv('a,b\n1,2')).toThrow(/iCost/);
    });

    it('pairs transfers and card payments, maps loans, corrections and categories', () => {
        const plan = planICostImport(parseICostCsv(csv), { accounts: [], importKeys: new Set() });
        expect(plan.byType).toEqual({ expense: 4, transfer: 2, lend: 1, collect: 2, borrow: 1, repay: 1, adjust: 1 });
        // the unpaired one was on 台股: left to the stock mode
        expect(plan.unpairedTransfers).toBe(0);
        expect(plan.stockValueRows).toBe(1);
        expect(plan.skipped.map(s => s.reason)).toEqual(['金額為 0 的餘額調整']);
        const transfer = plan.entries.find(e => e.type === 'transfer' && e.currency === 'USD')!;
        expect(transfer).toMatchObject({ accountName: '數位活期美元', toAccountName: '銀行活期美金', amount: 1015, toAmount: 1000, fee: 15 });
        const card = plan.entries.find(e => e.type === 'transfer' && e.category === 'repay')!;
        expect(card).toMatchObject({ accountName: '銀行活期台幣', toAccountName: '信用卡A', amount: 5000 });
        // a debt settled outside any account moves no balance
        expect(plan.entries.find(e => e.counterparty === '社團團費')!.accountName).toBeUndefined();
        expect(plan.entries.find(e => e.type === 'expense' && e.currency === 'JPY')).toMatchObject({ amount: 1200, exchangeRate: 0.2, category: 'travel', subcategory: 'traffic' });
        // identical rows in the same second both import, with distinct keys
        const drinks = plan.entries.filter(e => e.time === '2026-06-02 09:00:00');
        expect(new Set(drinks.map(d => d.importKey)).size).toBe(2);
        expect(plan.accounts.find(a => a.name === '信用卡A')!.type).toBe('credit_card');
        // nothing kept on 台股, so no account is created for it
        expect(plan.accounts.find(a => a.name === '台股')).toBeUndefined();
    });

    it('builds accounts and entries, and a second import of the same file adds nothing', () => {
        const parsed = parseICostCsv(csv);
        const plan = planICostImport(parsed, { accounts: [{ id: 'cash1', name: '現金' }], importKeys: new Set() });
        const { accounts, entries } = materializeImport(plan, plan.accounts, makeId, 1000);
        expect(accounts.map(a => a.name)).not.toContain('現金');
        expect(entries.filter(e => e.accountId === 'cash1')).toHaveLength(4);
        const all: LedgerAccount[] = [...accounts, { id: 'cash1', name: '現金', type: 'cash', currency: 'TWD', openingBalance: 0, archived: false, sortOrder: 0, note: '', createdAt: 0 }];
        const fx = { USD: 32, JPY: 0.2 };
        const balances = accountBalances(all, entries, fx);
        const id = (name: string) => all.find(a => a.name === name)!.id;
        expect(balances.get(id('信用卡A'))).toBeCloseTo(-2400 - 240 + 5000, 9);
        expect(balances.get(id('銀行活期美金'))).toBeCloseTo(1000, 9);
        expect(debtsByCounterparty(entries, fx).map(d => [d.name, d.balance])).toEqual([['日本旅行', 2100], ['社團團費', -200], ['小明', 0]]);

        const again = planICostImport(parsed, { accounts: all, importKeys: new Set(entries.map(e => e.importKey!)) });
        expect(again.entries).toHaveLength(0);
        expect(again.alreadyImported).toBe(entries.length);
    });

    it('guesses account kinds from names and usage', () => {
        const { rows } = parseICostCsv(csv);
        expect(guessAccount('Line pay money', rows).type).toBe('e_wallet');
        expect(guessAccount('郵局', rows).type).toBe('bank');
        expect(guessAccount('美股', rows)).toMatchObject({ type: 'investment', linkedMarket: 'US' });
        expect(guessAccount('數位活期美元', rows)).toMatchObject({ type: 'bank', currency: 'USD' });
    });
});

describe('iCost import — stock accounts', () => {
    it('drops market-value corrections on stock accounts but keeps money moving in and out', () => {
        const rows = [
            ICOST_COLUMNS.join(','),
            row({ Category: 'Income', Time: '2026-05-01 10:00:00', Account: '台股', Currency: 'NT$', Amount: '15000', 'Basic Category': 'update balance', 'Secondary Category': 'update balance' }),
            row({ Category: 'Expense', Time: '2026-05-02 10:00:00', Account: '美股', Currency: '$', Amount: '-278.12', 'Basic Category': 'loss', 'Secondary Category': 'loss', 'Exchange Rate': '31' }),
            row({ Category: 'Expense', Time: '2026-05-03 10:00:00', Account: '銀行活期台幣', Currency: 'NT$', Amount: '-30070', 'Basic Category': 'transfer', 'Secondary Category': 'transfer', 'Handling Fee': '70' }),
            row({ Category: 'Income', Time: '2026-05-03 10:00:00', Account: '台股', Currency: 'NT$', Amount: '30000', 'Basic Category': 'transfer', 'Secondary Category': 'transfer' }),
        ].join('\n');
        const plan = planICostImport(parseICostCsv(rows), { accounts: [], importKeys: new Set() });
        expect(plan.stockValueRows).toBe(2);
        expect(plan.entries.map(e => e.type)).toEqual(['transfer']);
    });
});

describe('ledger checks', () => {
    const fx = { USD: 32, JPY: 0.2 };
    const acct = (id: string, over: Partial<LedgerAccount> = {}): LedgerAccount => ({ id, name: id, type: 'cash', currency: 'TWD', openingBalance: 0, archived: false, sortOrder: 0, note: '', createdAt: 0, ...over });
    let s = 0;
    const e = (over: Partial<LedgerEntry> & Pick<LedgerEntry, 'type' | 'amount' | 'time'>): LedgerEntry => ({
        id: `x${++s}`, fee: 0, currency: 'TWD', category: 'eat', subcategory: '', counterparty: '', note: '', excludeFromBudget: false, createdAt: s, ...over,
    });

    it('flags impossible balances, duplicates, stale debts, missing rates and budget overruns', () => {
        const accounts = [acct('cash'), acct('card', { type: 'credit_card', creditLimit: 1000 }), acct('wallet', { type: 'e_wallet', openingBalance: 100 })];
        const entries = [
            e({ type: 'expense', amount: 300, accountId: 'cash', time: '2026-11-01 12:00:10' }),
            e({ type: 'expense', amount: 300, accountId: 'cash', time: '2026-11-01 12:00:10' }),
            e({ type: 'expense', amount: 1500, accountId: 'card', time: '2026-11-02 12:00:00' }),
            e({ type: 'expense', amount: 150, accountId: 'wallet', time: '2026-07-01 12:00:00' }),
            e({ type: 'adjust', amount: 100, accountId: 'wallet', time: '2026-07-02 12:00:00' }),
            e({ type: 'lend', amount: 500, accountId: 'card', counterparty: '阿強', time: '2026-06-01 12:00:00' }),
            e({ type: 'expense', amount: 10, currency: 'USD', accountId: 'card', time: '2026-11-03 12:00:00' }),
            e({ type: 'expense', amount: 10, accountId: 'gone', time: '2026-11-03 12:00:00' }),
            e({ type: 'expense', amount: 10, accountId: 'cash', time: '2026-12-01 12:00:00' }),
        ];
        const issues = ledgerChecks({ accounts, entries, fx, now: '2026-11-10 12:00:00', budgets: [{ id: 'b', category: '', amount: 1000, createdAt: 0 }] });
        const kinds = issues.map(i => i.kind);
        expect(kinds).toEqual(expect.arrayContaining(['orphan', 'negative_balance', 'negative_history', 'card_over_limit', 'duplicate', 'future', 'missing_rate', 'stale_debt', 'budget_over']));
        expect(issues[0].severity).toBe('error');
        const dup = issues.find(i => i.kind === 'duplicate')!;
        expect(dup.groups).toHaveLength(1);
        expect(dup.groups![0]).toHaveLength(2);
        expect(issues.find(i => i.kind === 'stale_debt')!.title).toContain('阿強 還欠你 500');
    });

    it('flags a settled trade whose cash was also recorded by hand', () => {
        const accounts = [acct('bank', { type: 'bank', openingBalance: 50000 }), acct('tw', { type: 'investment', linkedMarket: 'TW' })];
        const stored = [
            e({ type: 'transfer', amount: 10014, accountId: 'bank', toAccountId: 'tw', toAmount: 10014, time: '2026-11-06 09:00:00', category: 'transfer' }),
            e({ type: 'transfer', amount: 3000, accountId: 'bank', toAccountId: 'tw', toAmount: 3000, time: '2026-11-06 09:30:00', category: 'transfer' }),
        ];
        const trades: Transaction[] = [{ id: 't1', date: '2026-11-05', type: 'BUY', market: 'TW', ticker: '2330', price: 1000, quantity: 10, fee: 14, tax: 0, exchangeRate: 1, note: '', createdAt: 0, settlementAccountId: 'bank' }];
        const issues = ledgerChecks({ accounts, entries: buildLedgerEntries({ entries: stored, accounts, trades }), budgets: [], fx, now: '2026-11-10 12:00:00' });
        const doubled = issues.find(i => i.kind === 'trade_double')!;
        expect(doubled.groups).toEqual([[stored[0].id, 'trade:t1']]);
    });
});
