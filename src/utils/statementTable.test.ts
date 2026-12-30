import { describe, expect, it } from 'vitest';
import { isColumnTitle, maskIdentifiers, parseAmount, parseBankTable, parseDate, parseHoldingsTable } from './statementTable';

describe('cells', () => {
    it('reads amounts as banks print them', () => {
        expect(['1,234', 'NT$1,234.50', '(300)', '-45', '１，２３４', '500元', '120-'].map(parseAmount)).toEqual([1234, 1234.5, -300, -45, 1234, 500, -120]);
        expect(['', '-', 'abc', '12/03', undefined].map(parseAmount)).toEqual([null, null, null, null, null]);
    });

    it('reads western and ROC dates', () => {
        expect(['2026/07/01', '2026-7-1', '20260701', '115/07/01', '1150701', '115年7月1日', '07/01/2026', '2026/07/01 13:45'].map(d => parseDate(d))).toEqual(Array(8).fill('2026-07-01'));
        expect(parseDate('07/01', 2026)).toBe('2026-07-01');
        expect(['2026/13/01', '2026/02/30', '07/01', '合計'].map(d => parseDate(d))).toEqual([null, null, null, null]);
    });

    it('tells titles from data', () => {
        expect(['交易日期', '摘要', '支出金額', 'Balance', '庫存股數'].every(isColumnTitle)).toBe(true);
        expect(['示範商店消費', '1,234', ''].some(isColumnTitle)).toBe(false);
    });
});

describe('bank tables', () => {
    it('reads separate withdrawal and deposit columns', () => {
        const rows = parseBankTable(['示範銀行 交易明細', '帳號\t001-234', '交易日期\t帳務日期\t摘要\t支出金額\t存入金額\t帳戶餘額\t備註', '2026/07/01\t2026/07/01\t轉帳\t1,015\t\t8,985\t房東', '2026/07/05\t2026/07/05\t薪資\t\t40,000\t48,985\t-', '合計\t\t\t1,015\t40,000\t\t'].join('\n'));
        expect(rows).toEqual([
            { date: '2026-07-01', description: '轉帳 房東', out: 1015, in: 0, balance: 8985 },
            { date: '2026-07-05', description: '薪資', out: 0, in: 40000, balance: 48985 },
        ]);
    });

    it('reads one amount column, by sign or by a 借貸 column', () => {
        expect(parseBankTable('日期,摘要,金額,餘額\n115/07/01,超商,-55,945\n115/07/02,利息,3,948')!.map(r => [r.date, r.out, r.in])).toEqual([['2026-07-01', 55, 0], ['2026-07-02', 0, 3]]);
        expect(parseBankTable('交易日,收支別,交易金額,說明\n2026/07/01,支出,55,超商\n2026/07/02,存入,"1,000",轉入')!.map(r => [r.out, r.in])).toEqual([[55, 0], [0, 1000]]);
    });

    it('completes short dates with the year on the page', () => {
        expect(parseBankTable('對帳單期間 2026/07/01 至 2026/07/31\n日期\t摘要\t支出\t存入\t餘額\n07/03\t提款\t2,000\t\t100')![0].date).toBe('2026-07-03');
    });

    it('gives up on anything else', () => {
        expect(parseBankTable('今天天氣很好\n沒有表格')).toBeNull();
        expect(parseBankTable('代號\t名稱\t股數\n1111\t甲公司\t1000')).toBeNull();
    });
});

describe('holdings tables', () => {
    it('reads a TW table and skips its totals', () => {
        const rows = parseHoldingsTable('股票代號\t股票名稱\t今日買進股數\t庫存股數\t成交均價\t現價\t市值\t損益\n1111\t甲公司\t0\t2,000\t50.5\t60\t120,000\t19,000\n0099\t乙基金\t0\t1,000\t20\t21\t21,000\t1,000\n\t合計\t\t3,000\t\t\t141,000\t20,000');
        expect(rows).toEqual([
            { market: 'TW', ticker: '1111', name: '甲公司', quantity: 2000, avgCost: 50.5, price: 60, marketValue: 120000 },
            { market: 'TW', ticker: '0099', name: '乙基金', quantity: 1000, avgCost: 20, price: 21, marketValue: 21000 },
        ]);
    });

    it('splits code and name in one cell, and counts lots', () => {
        const rows = parseHoldingsTable('股票名稱,庫存(張),均價,現價\n甲公司(1111),2,50,60\n0099 乙基金,1,20,21')!;
        expect(rows.map(r => [r.ticker, r.name, r.quantity])).toEqual([['1111', '甲公司', 2000], ['0099', '乙基金', 1000]]);
    });

    it('knows the market from the currency, the code, or the choice', () => {
        const text = '代號\t名稱\t幣別\t股數\nAAAA\tDemo Inc\tUSD\t3\n1111\t甲\tJPY\t100\n2222\t乙\t\t5';
        expect(parseHoldingsTable(text)!.map(r => r.market)).toEqual(['US', 'JP', 'TW']);
        expect(parseHoldingsTable(text, 'JP')!.map(r => r.market)).toEqual(['US', 'JP', 'JP']);
    });

    it('keeps rows that only have a name', () => {
        expect(parseHoldingsTable('股票名稱\t股數\t現價\n甲公司\t1000\t10')![0]).toMatchObject({ ticker: '', name: '甲公司' });
    });
});

it('masks account and ID numbers, not dates or amounts', () => {
    expect(maskIdentifiers('帳號 001234567890 戶名 A123456789 2026-07-01 20260701 1,234,567 012-345-678901')).toBe('帳號 ********7890 戶名 A********* 2026-07-01 20260701 1,234,567 ***-***-**8901');
});
