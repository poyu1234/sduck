import { describe, it, expect } from 'vitest';
import {
    isValidTickerFormat, looksLikeName, pickFinnhubMatch,
    symbolSearchQueries, normalizeTWName, matchTWName,
} from './ticker';

describe('isValidTickerFormat', () => {
    it('accepts market-shaped codes', () => {
        expect(isValidTickerFormat('TW', '2330')).toBe(true);
        expect(isValidTickerFormat('TW', '00679B')).toBe(true);
        expect(isValidTickerFormat('JP', '7203')).toBe(true);
        expect(isValidTickerFormat('US', 'AAPL')).toBe(true);
        expect(isValidTickerFormat('US', 'BRK.B')).toBe(true);
    });

    it('rejects company names and blanks', () => {
        expect(isValidTickerFormat('TW', '台積電')).toBe(false);
        expect(isValidTickerFormat('US', 'Apple Inc')).toBe(false);
        expect(isValidTickerFormat('US', '')).toBe(false);
        expect(isValidTickerFormat('JP', '72030')).toBe(false);
    });
});

describe('looksLikeName', () => {
    it('flags CJK, spaces, lowercase and long strings', () => {
        expect(looksLikeName('台積電')).toBe(true);
        expect(looksLikeName('Apple Inc')).toBe(true);
        expect(looksLikeName('Apple')).toBe(true);
        expect(looksLikeName('ALPHABET')).toBe(true);
        expect(looksLikeName('AAPL')).toBe(false);
    });
});

describe('pickFinnhubMatch', () => {
    it('prefers the bare US symbol over exchange listings', () => {
        const hits = [
            { symbol: 'AAPL.MX', description: 'APPLE INC', type: 'Common Stock' },
            { symbol: 'AAPL', description: 'APPLE INC', type: 'Common Stock' },
        ];
        expect(pickFinnhubMatch(hits, 'US')).toEqual({ symbol: 'AAPL', description: 'APPLE INC' });
    });

    it('falls back to a share class but never an exchange suffix', () => {
        expect(pickFinnhubMatch([{ symbol: 'BRK.TO' }, { symbol: 'BRK.A', description: 'BERKSHIRE' }], 'US'))
            .toEqual({ symbol: 'BRK.A', description: 'BERKSHIRE' });
        expect(pickFinnhubMatch([{ symbol: 'SHOP.TO' }], 'US')).toBeNull();
    });

    it('maps JP hits to the 4-digit code behind .T', () => {
        expect(pickFinnhubMatch([{ symbol: 'TM', description: 'TOYOTA ADR' }, { symbol: '7203.T', description: 'TOYOTA' }], 'JP'))
            .toEqual({ symbol: '7203', description: 'TOYOTA' });
    });

    it('skips non-tradable instrument types', () => {
        expect(pickFinnhubMatch([{ symbol: 'AAPL', type: 'Warrant' }], 'US')).toBeNull();
    });
});

describe('symbolSearchQueries', () => {
    it('strips punctuation then legal suffixes, most specific first', () => {
        expect(symbolSearchQueries('Apple Inc.')).toEqual(['Apple Inc.', 'Apple Inc', 'Apple']);
    });

    it('returns nothing for blank input', () => {
        expect(symbolSearchQueries('  ')).toEqual([]);
    });
});

describe('TW name matching', () => {
    it('normalizes 臺/台 and legal-form suffixes', () => {
        expect(normalizeTWName('臺灣積體電路製造股份有限公司')).toBe('台灣積體電路製造');
    });

    const listing = { '2412': '中華電', '2204': '中華', '2330': '台積電' };

    it('matches an exact code', () => {
        expect(matchTWName(listing, '2330')).toEqual({ symbol: '2330', description: '台積電' });
    });

    it('takes the longest overlap so 中華電信 is not mapped to 中華', () => {
        expect(matchTWName(listing, '中華電信')?.symbol).toBe('2412');
    });

    it('refuses to guess on a tie', () => {
        expect(matchTWName({ '1111': '聯華', '2222': '聯華' }, '聯華實業')).toBeNull();
    });

    it('ignores single-character overlaps', () => {
        expect(matchTWName({ '9999': '中' }, '中鋼')).toBeNull();
    });

    it('returns null without a listing', () => {
        expect(matchTWName(null, '台積電')).toBeNull();
    });
});
