import { describe, it, expect } from 'vitest';
import { parseNasdaqHistory } from './nasdaq';

describe('parseNasdaqHistory', () => {
    it('parses MM/DD/YYYY dates and $/comma closes, oldest first', () => {
        const json = {
            data: {
                tradesTable: {
                    rows: [
                        { date: '10/26/2026', close: '$343.91' },
                        { date: '10/23/2026', close: '1,047.725' },
                        { date: '10/22/2026', close: 'N/A' },
                    ],
                },
            },
        };
        expect(parseNasdaqHistory(json)).toEqual([
            { date: '2026-10-23', close: 1047.725 },
            { date: '2026-10-26', close: 343.91 },
        ]);
    });

    it('returns null for a symbol not listed under the asset class', () => {
        const json = { data: null, status: { rCode: 400, bCodeMessage: [{ code: 1001, errorMessage: 'Symbol not exists.' }] } };
        expect(parseNasdaqHistory(json)).toBeNull();
        expect(parseNasdaqHistory(null)).toBeNull();
    });
});
