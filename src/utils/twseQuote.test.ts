import { describe, it, expect } from 'vitest';
import { parseTwseQuote, parseTwseQuotes } from './twseQuote';

const base = { c: '1111', n: '甲公司', ex: 'tse', y: '100.0000', a: '101.0000_101.5000_', b: '100.5000_100.0000_' };

describe('TWSE realtime quote', () => {
    it('reads the last trade from the nested trade object (format since 2026-11)', () => {
        const q = parseTwseQuote({ ...base, z: '-', pz: '-', trade: { t: '13:05:55', v: 1, z: '102.5000', ft: 20 } });
        expect(q).toEqual({ code: '1111', price: 102.5, prevClose: 100, exchange: 'tse', name: '甲公司', basis: 'trade' });
    });

    it('still reads the old top-level z', () => {
        expect(parseTwseQuote({ ...base, z: '99.5000' })).toMatchObject({ price: 99.5, basis: 'trade' });
    });

    it('uses the trial match or the best bid / ask before the first trade', () => {
        expect(parseTwseQuote({ ...base, z: '-', pz: '100.8000' })).toMatchObject({ price: 100.8, basis: 'quote' });
        expect(parseTwseQuote({ ...base, z: '-', pz: '-', trade: { z: '-' } })).toMatchObject({ price: 100.75, basis: 'quote' });
    });

    it('falls back to yesterday only with no trade and no order book', () => {
        expect(parseTwseQuote({ c: '1111', y: '100.0000', z: '-', a: '-', b: '-' })).toMatchObject({ price: 100, basis: 'close' });
        expect(parseTwseQuote({ c: '1111', z: '-', y: '-' })).toBeNull();
        expect(parseTwseQuote({ z: '1' })).toBeNull();
    });

    it('keeps one quote per code', () => {
        const json = { msgArray: [{ ...base, trade: { z: '102' } }, { ...base, ex: 'otc', trade: { z: '1' } }, { ...base, c: '2222', z: '50' }, null] };
        expect(parseTwseQuotes(json).map(q => [q.code, q.price])).toEqual([['1111', 102], ['2222', 50]]);
        expect(parseTwseQuotes({ rtcode: '5000' })).toEqual([]);
    });
});
