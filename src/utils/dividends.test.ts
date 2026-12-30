import { describe, it, expect } from 'vitest';
import {
    parseNasdaqDividends, parseTpexExRights, parseTwseExRightDetail, parseTwseExRights,
    pendingDividends, sharesBefore, suggestedTax, type DividendEvent,
} from './dividends';
import type { StockSplit, Transaction } from '../types';

const tx = (id: string, over: Partial<Transaction>): Transaction => ({
    id, date: '2026-01-05', type: 'BUY', market: 'TW', ticker: '0056', price: 36, quantity: 1000,
    fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: 0, ...over,
});

describe('dividend source parsing', () => {
    it('TWSE: cash from 息 rows, detail needed for 權息, 權 skipped', () => {
        const json = { stat: 'OK', data: [
            ['115年10月01日', '9927', '泰銘', '70.10', '65.10', '5.000000', '息'],
            ['115年10月02日', '6834', '天二科技', '119.50', '115.48', '4.011330', '權'],
            ['115年10月05日', '1234 ', 'X', '50', '48', '2.5', '權息'],
        ] };
        expect(parseTwseExRights(json)).toEqual([
            { market: 'TW', ticker: '9927', exDate: '2026-10-01', cashPerShare: 5 },
            { market: 'TW', ticker: '1234', exDate: '2026-10-05', cashPerShare: null },
        ]);
        expect(parseTwseExRightDetail({ fields: ['股票代號', '股票名稱', '(每股配發現金股利)除息'], data: [['9927', '泰銘', '5 元／股']] })).toBe(5);
    });

    it('TPEx: 現金股利 column', () => {
        const fields = ['除權息日期', '代號', '名稱', '除權息前收盤價', '除權息參考價', '權值', '息值', '權值+息值', '權/息', '漲停價', '跌停價', '開始交易基準價', '減除股利參考價', '現金股利'];
        const json = { tables: [{ fields, data: [
            ['115/10/01', '00679B', '元大美債20年', '27', '26.6', '0', '0.4', '0.4', '除息', '', '', '', '', '0.40000000'],
            ['115/10/02', '6488', '環球晶', '500', '480', '20', '0', '20', '除權', '', '', '', '', '0.00000000'],
        ] }] };
        expect(parseTpexExRights(json)).toEqual([{ market: 'TW', ticker: '00679B', exDate: '2026-10-01', cashPerShare: 0.4 }]);
    });

    it('Nasdaq: ex date, pay date and amount', () => {
        const json = { data: { dividends: { rows: [
            { exOrEffDate: '09/21/2026', type: 'Cash', amount: '$0.75143', paymentDate: '10/08/2026' },
            { exOrEffDate: '06/22/2026', type: 'Cash', amount: '$0.81', paymentDate: 'N/A' },
        ] } } };
        expect(parseNasdaqDividends(json, 'QQQ')).toEqual([
            { market: 'US', ticker: 'QQQ', exDate: '2026-09-21', payDate: '2026-10-08', cashPerShare: 0.75143 },
            { market: 'US', ticker: 'QQQ', exDate: '2026-06-22', payDate: undefined, cashPerShare: 0.81 },
        ]);
        expect(parseNasdaqDividends({ data: null }, 'QQQ')).toBeNull();
    });
});

describe('pendingDividends', () => {
    const event: DividendEvent = { market: 'TW', ticker: '0056', exDate: '2026-10-20', cashPerShare: 1.07 };
    const base = { splits: [] as StockSplit[], dismissed: {}, today: '2026-11-04' };

    it('asks for a passed ex-date on a held position, with the shares held the day before', () => {
        const trades = [tx('b1', {}), tx('b2', { date: '2026-10-20', quantity: 500 }), tx('s1', { date: '2026-03-01', type: 'SELL', quantity: 200 })];
        expect(pendingDividends({ ...base, events: [event], trades })).toEqual([
            { ...event, id: 'TW:0056:2026-10-20', shares: 800, date: '2026-10-20', tax: 0 },
        ]);
    });

    it('skips recorded, dismissed, future, too-old and not-held events', () => {
        const trades = [tx('b1', {})];
        expect(pendingDividends({ ...base, events: [event], trades: [...trades, tx('d1', { type: 'DIVIDEND', date: '2026-11-15', price: 1.07 })] })).toEqual([]);
        expect(pendingDividends({ ...base, events: [event], trades, dismissed: { 'TW:0056:2026-10-20': 1 } })).toEqual([]);
        expect(pendingDividends({ ...base, events: [{ ...event, exDate: '2026-11-10' }], trades })).toEqual([]);
        expect(pendingDividends({ ...base, events: [{ ...event, exDate: '2026-07-01' }], trades })).toEqual([]);
        expect(pendingDividends({ ...base, events: [event], trades: [tx('b1', { date: '2026-10-21' })] })).toEqual([]);
    });

    it('lets one recorded dividend cover only one of two monthly events', () => {
        const sep = { ...event, exDate: '2026-09-18' };
        const trades = [tx('b1', {}), tx('d1', { type: 'DIVIDEND', date: '2026-10-15', price: 1 })];
        expect(pendingDividends({ ...base, events: [sep, event], trades }).map(p => p.exDate)).toEqual(['2026-10-20']);
    });

    it('uses the pay date and suggests withholding for US', () => {
        const us: DividendEvent = { market: 'US', ticker: 'QQQ', exDate: '2026-09-21', payDate: '2026-10-08', cashPerShare: 0.75 };
        const [p] = pendingDividends({ ...base, events: [us], trades: [tx('b1', { market: 'US', ticker: 'QQQ', quantity: 10, price: 500 })] });
        expect(p).toMatchObject({ date: '2026-10-08', shares: 10, tax: 2.25 });
    });

    it('counts shares in the shares of the ex-date when a split came between', () => {
        const splits: StockSplit[] = [{ id: 's', market: 'TW', ticker: '0050', date: '2026-06-18', ratio: 4, note: '', createdAt: 0 }];
        const trades = [tx('b1', { ticker: '0050', quantity: 1000 })];
        expect(sharesBefore(trades, splits, 'TW', '0050', '2026-07-20')).toBe(4000);
        expect(sharesBefore(trades, splits, 'TW', '0050', '2026-06-01')).toBe(1000);
    });

    it('suggests 二代健保 only on a large TW payment', () => {
        expect(suggestedTax('TW', 19999)).toBe(0);
        expect(suggestedTax('TW', 30000)).toBe(633);
        expect(suggestedTax('JP', 1000)).toBe(0);
    });
});
