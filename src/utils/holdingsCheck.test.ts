import { describe, expect, it } from 'vitest';
import type { Transaction } from '../types';
import { checkHoldings, mergeHoldings } from './holdingsCheck';
import type { HoldingRow } from './statementTable';

let n = 0;
const t = (o: Partial<Transaction> = {}): Transaction => ({ id: `t${++n}`, date: '2026-03-02', type: 'BUY', market: 'TW', ticker: '1111', price: 50, quantity: 1000, fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: n, ...o });
const h = (ticker: string, quantity: number, avgCost: number | null = null, o: Partial<HoldingRow> = {}): HoldingRow => ({ market: 'TW', ticker, name: '', quantity, avgCost, price: null, marketValue: null, ...o });
const check = (statement: HoldingRow[], trades: Transaction[], o = {}) => checkHoldings({ statement, trades, splits: [], asOf: '2026-07-01', markets: ['TW'], ...o });

describe('holdings against a broker table', () => {
    it('agrees, and says where it does not', () => {
        const r = check([h('1111', 1000, 50), h('2222', 500, 20), h('3333', 10, 80)], [t(), t({ ticker: '2222', quantity: 500 }), t({ ticker: '4444' }), t({ ticker: 'AAAA', market: 'US' })]);
        expect(r.rows.map(x => [x.ticker, x.issue])).toEqual([['3333', 'only_statement'], ['4444', 'only_app'], ['2222', 'cost'], ['1111', 'ok']]);
    });

    it('points at the trade recorded twice', () => {
        const once = t({ date: '2026-06-01', quantity: 300 }), again = t({ date: '2026-06-03', quantity: 300, price: 50.1 });
        const row = check([h('1111', 1300)], [t(), once, again]).rows[0];
        expect(row).toMatchObject({ issue: 'quantity', difference: 300 });
        expect(row.hints).toEqual([expect.objectContaining({ kind: 'duplicate', trades: expect.arrayContaining([once, again]) })]);
    });

    it('recognizes an unrecorded split, a stock dividend and an unsettled trade', () => {
        const kinds = (s: HoldingRow, trades: Transaction[]) => check([s], trades).rows[0].hints.map(x => x.kind);
        expect(kinds(h('1111', 4000), [t()])).toContain('split');
        expect(kinds(h('1111', 1050), [t()])).toContain('stock_dividend');
        expect(kinds(h('1111', 1000), [t(), t({ date: '2026-06-30', quantity: 200 })])).toEqual(['unsettled']);
    });

    it('looks at the day of the table: later trades and splits do not count', () => {
        const trades = [t(), t({ date: '2026-07-05', type: 'SELL' })];
        const splits = [{ id: 's', market: 'TW' as const, ticker: '1111', date: '2026-07-10', ratio: 4, note: '', createdAt: 1 }];
        expect(check([h('1111', 1000)], trades, { splits }).rows[0].issue).toBe('ok');
        expect(check([h('1111', 4000)], [t()], { splits, asOf: '2026-07-20' }).rows[0].issue).toBe('ok');
    });

    it('adds up lines of one security', () => {
        expect(mergeHoldings([h('1111', 1000, 50), h('1111', 3000, 70)])).toEqual([h('1111', 4000, 65)]);
    });
});
