import { describe, expect, it } from 'vitest';
import type { LedgerAccount, LedgerEntry } from '../types/ledger';
import { bankEntry, checkBankStatement, orderBankRows, suggestBankEntry } from './bankCheck';
import type { BankRow } from './statementTable';

const fx = { USD: 30, JPY: 0.2 };
const acc = (id: string, o: Partial<LedgerAccount> = {}): LedgerAccount => ({ id, name: id, type: 'bank', currency: 'TWD', openingBalance: 10000, archived: false, sortOrder: 0, note: '', createdAt: 1, ...o });
const bank = acc('bank'), cash = acc('cash', { type: 'cash' });
let n = 0;
const e = (date: string, amount: number, o: Partial<LedgerEntry> = {}): LedgerEntry => ({ id: `e${++n}`, time: `${date} 10:00:00`, type: amount < 0 ? 'expense' : 'income', accountId: 'bank', amount: Math.abs(amount), fee: 0, currency: 'TWD', category: '', subcategory: '', counterparty: '', note: '', excludeFromBudget: false, createdAt: n, ...o });
const trade = (date: string, amount: number) => e(date, amount, { tradeId: `t${n}`, investment: true, type: 'transfer', ...(amount < 0 ? { toAccountId: 'stock:TW' } : { accountId: 'stock:TW', toAccountId: 'bank' }), toAmount: Math.abs(amount) });
/** Bank rows with a running balance from 10,000 */
const lines = (...items: [string, number, string?][]): BankRow[] => { let balance = 10000; return items.map(([date, amount, description = '']) => ({ date, description, out: Math.max(-amount, 0), in: Math.max(amount, 0), balance: (balance += amount) })); };
const run = (rows: BankRow[], entries: LedgerEntry[]) => checkBankStatement({ account: bank, rows, entries, fx })!;

describe('bank statement against an account', () => {
    it('matches by amount and day, and reports what is missing on either side', () => {
        const dup = e('2026-07-02', -100), wrong = e('2026-07-10', -777);
        const r = run(lines(['2026-07-01', -100], ['2026-07-05', 5000], ['2026-07-08', -60], ['2026-07-20', -1]), [e('2026-07-01', -100), dup, e('2026-07-06', 5000), wrong, e('2026-07-20', -1), e('2026-08-15', -9)]);
        expect(r.matches.map(m => m.kind)).toEqual(['exact', 'exact', 'exact']);
        expect(r.bankOnly.map(b => b.amount)).toEqual([-60]);
        expect(r.ledgerOnly.map(l => [l.entry.id, l.reason])).toEqual([[dup.id, 'duplicate'], [wrong.id, 'unknown']]);
        expect(r.opening).toEqual({ bank: 10000, ledger: 10000 });
        expect(r.closing).toEqual({ bank: 14839, ledger: 14022 });
    });

    it('takes one settlement line for a day of trades, days later', () => {
        const r = run(lines(['2026-07-03', -3002], ['2026-07-06', -500]), [trade('2026-07-01', -5000), trade('2026-07-01', 2000), trade('2026-07-02', -500)]);
        expect(r.matches.map(m => [m.kind, m.ledger.length, m.difference])).toEqual([['grouped', 2, 2], ['exact', 1, 0]]);
        expect(r.bankOnly).toEqual([]);
        expect(r.ledgerOnly).toEqual([]);
    });

    it('does not settle a trade before it was made, and waits for the last ones', () => {
        const late = trade('2026-07-09', -500);
        const r = run(lines(['2026-07-08', -500], ['2026-07-10', -1]), [late, e('2026-07-10', -1)]);
        expect(r.bankOnly.map(b => b.amount)).toEqual([-500]);
        expect(r.ledgerOnly).toEqual([expect.objectContaining({ entry: late, reason: 'pending' })]);
    });

    it('joins a transfer and its fee, and spots typing slips', () => {
        const move = e('2026-07-01', -1015, { type: 'transfer', toAccountId: 'cash', toAmount: 1000, fee: 15 });
        const slip = e('2026-07-04', -540);
        const r = run(lines(['2026-07-01', -1000], ['2026-07-01', -15], ['2026-07-04', -450]), [move, slip]);
        expect(r.matches.map(m => [m.kind, m.bank.length, m.difference])).toEqual([['grouped', 2, 0], ['amount_differs', 1, -90]]);
    });

    it('keeps balance corrections apart: they cover up what is missing', () => {
        const r = run(lines(['2026-07-01', -100], ['2026-07-05', -60]), [e('2026-07-01', -100), e('2026-07-05', -60, { type: 'adjust', amount: -60 })]);
        expect(r.bankOnly.map(b => b.amount)).toEqual([-60]);
        expect(r.ledgerOnly[0].reason).toBe('adjust');
    });

    it('turns a newest-first list around, corrects a swapped column and finds gaps', () => {
        const rows = lines(['2026-07-01', -100], ['2026-07-01', 300], ['2026-07-02', -50]);
        rows[1] = { ...rows[1], in: 0, out: 300 };
        const { lines: ordered, breaks } = orderBankRows([...rows].reverse());
        expect(ordered.map(l => l.amount)).toEqual([-100, 300, -50]);
        expect(breaks).toEqual([]);
        expect(orderBankRows([rows[0], rows[2]]).breaks).toEqual([1]);
    });

    it('recognizes what it added before, however it was edited', () => {
        const rows = lines(['2026-07-01', -100, '早餐店'], ['2026-07-02', -100, '早餐店']);
        const first = run(rows, []);
        const added = first.bankOnly.map((b, i) => bankEntry(b, first.bankOnly, bank, { type: 'expense', category: '飲食', subcategory: '' }, fx, { id: `n${i}`, createdAt: 1 }));
        expect(new Set(added.map(a => a.importKey)).size).toBe(2);
        const again = run(rows, [{ ...added[0], amount: 90, time: '2026-07-09 08:00:00' }, added[1]]);
        expect(again.bankOnly).toEqual([]);
        expect(again.ledgerOnly).toEqual([]);
    });
});

it('suggests an entry from last time, from the words, or not at all', () => {
    const line = (amount: number, description: string) => orderBankRows([{ date: '2026-07-01', description, out: Math.max(-amount, 0), in: Math.max(amount, 0), balance: null }]).lines[0];
    const accounts = [bank, cash, acc('card', { type: 'credit_card' })];
    const before = [e('2026-06-01', -80, { note: '甲咖啡 台北店', category: '飲食', subcategory: '飲料' })];
    const suggest = (amount: number, d: string) => suggestBankEntry(line(amount, d), bank, accounts, before);
    expect(suggest(-90, '甲咖啡').draft).toMatchObject({ type: 'expense', category: '飲食', subcategory: '飲料' });
    expect(suggest(-3000, 'ATM提款').draft).toMatchObject({ type: 'transfer', toAccountId: 'cash' });
    expect(suggest(-9000, '信用卡款').draft).toMatchObject({ type: 'transfer', category: 'repay', toAccountId: 'card' });
    expect(suggest(12, '存款利息').draft).toMatchObject({ type: 'income', category: '利息' });
    expect(suggest(-50000, '證券交割').invest).toBeTruthy();
});
