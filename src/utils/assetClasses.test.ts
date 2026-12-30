import { describe, it, expect } from 'vitest';
import { classifySecurity, computeAssetClasses } from './assetClasses';

describe('classifySecurity', () => {
    it('TW: stocks, 00-prefixed ETFs, B-suffixed bond ETFs', () => {
        expect(classifySecurity('TW', '2330')).toBe('tw_stock');
        expect(classifySecurity('TW', '0050')).toBe('tw_etf');
        expect(classifySecurity('TW', '00679B')).toBe('bond');
        expect(classifySecurity('TW', '00950B')).toBe('bond');
    });

    it('US: Nasdaq listing, known lists and names', () => {
        expect(classifySecurity('US', 'AAPL', { usClass: 'stocks', name: 'Apple Inc.' })).toBe('us_stock');
        expect(classifySecurity('US', 'QQQ')).toBe('us_etf');
        expect(classifySecurity('US', 'XYZW', { usClass: 'etf' })).toBe('us_etf');
        expect(classifySecurity('US', 'TLT')).toBe('bond');
        expect(classifySecurity('US', 'ABCD', { usClass: 'etf', name: 'Some Treasury Bond ETF' })).toBe('bond');
        // a company called "... Trust" listed as a stock stays a stock
        expect(classifySecurity('US', 'NTRS', { usClass: 'stocks', name: 'Northern Trust' })).toBe('us_stock');
    });

    it('JP: ETF code ranges and names', () => {
        expect(classifySecurity('JP', '1321', { name: '(NEXT FUNDS)日経225連動型上場投信' })).toBe('jp_etf');
        expect(classifySecurity('JP', '2558')).toBe('jp_etf');
        expect(classifySecurity('JP', '7203', { name: 'トヨタ自動車' })).toBe('jp_stock');
    });

    it('individual bonds', () => {
        expect(classifySecurity('US', 'US91282CJL54', { isBond: true })).toBe('bond');
    });
});

describe('computeAssetClasses', () => {
    it('weights holdings and each currency of cash against net worth', () => {
        const rows = computeAssetClasses(
            [
                { market: 'TW', ticker: '2330', marketValueTWD: 400 },
                { market: 'TW', ticker: '0050', marketValueTWD: 100 },
                { market: 'TW', ticker: '00679B', marketValueTWD: 100 },
                { market: 'US', ticker: 'TLT', marketValueTWD: 100 },
                { market: 'US', ticker: 'AAPL', marketValueTWD: 100 },
            ],
            { TWD: 100, USD: 2, JPY: 0 },
            { USD: 50, JPY: 0.2 },
            (_, t) => (t === 'AAPL' ? { usClass: 'stocks' } : {}),
        );
        expect(rows.map(r => [r.cls, r.valueTWD, r.weight])).toEqual([
            ['tw_stock', 400, 0.4], ['tw_etf', 100, 0.1], ['us_stock', 100, 0.1],
            ['bond', 200, 0.2], ['cash_twd', 100, 0.1], ['cash_usd', 100, 0.1],
        ]);
        expect(rows.find(r => r.cls === 'bond')!.tickers).toEqual(['00679B', 'TLT']);
    });
});
