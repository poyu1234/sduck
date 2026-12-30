import { describe, it, expect } from 'vitest';
import { fxSymbolFor, isPlausibleFxRate, isRecentForFx, rateOnDate } from './fx';

describe('isPlausibleFxRate', () => {
    it('accepts realistic native→TWD rates', () => {
        expect(isPlausibleFxRate('US', 32.1)).toBe(true);
        expect(isPlausibleFxRate('JP', 0.21)).toBe(true);
        expect(isPlausibleFxRate('TW', 1)).toBe(true);
    });

    it('rejects the old silent default of 1 and TWD totals', () => {
        expect(isPlausibleFxRate('US', 1)).toBe(false);
        expect(isPlausibleFxRate('JP', 1)).toBe(false);
        expect(isPlausibleFxRate('US', 32000)).toBe(false);
    });

    it('rejects non-numbers', () => {
        expect(isPlausibleFxRate('US', 'abc')).toBe(false);
        expect(isPlausibleFxRate('US', null)).toBe(false);
        expect(isPlausibleFxRate('US', undefined)).toBe(false);
    });
});

describe('fxSymbolFor', () => {
    it('maps markets to Yahoo FX symbols', () => {
        expect(fxSymbolFor('US')).toBe('TWD=X');
        expect(fxSymbolFor('JP')).toBe('JPYTWD=X');
    });
});

describe('rateOnDate', () => {
    const series = [
        { date: '2030-03-01', close: 30 },
        { date: '2030-03-04', close: 31 },
        { date: '2030-03-05', close: 32 },
    ];
    it('takes the date itself or the last close before it', () => {
        expect(rateOnDate(series, '2030-03-04')).toBe(31);
        expect(rateOnDate(series, '2030-03-03')).toBe(30);
    });
    it('uses the next close when nothing precedes it', () => {
        expect(rateOnDate(series, '2030-02-20')).toBe(30);
    });
    it('gives up past the end of a lagging series', () => {
        expect(rateOnDate(series, '2030-03-07')).toBe(32);
        expect(rateOnDate(series, '2030-03-12')).toBeNull();
        expect(rateOnDate([], '2030-03-12')).toBeNull();
    });
});

describe('isRecentForFx', () => {
    it('covers the last two weeks and today', () => {
        expect(isRecentForFx('2030-03-12', '2030-03-12')).toBe(true);
        expect(isRecentForFx('2030-03-01', '2030-03-12')).toBe(true);
        expect(isRecentForFx('2030-02-01', '2030-03-12')).toBe(false);
    });
});
