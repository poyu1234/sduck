import { describe, it, expect } from 'vitest';
import {
    EMPTY_TERMS, accruedInterest, bondCashFlows, bondCouponEvents, bondDuration, bondFromDraft, couponDates, couponPeriod, draftFromBond,
    extractCusipFromCode, isValidBondIdentifier, parseOpenFigiBondTerms, parseTreasuryAuctionTerms, priceFromYield, summarizeBonds, yearsToMaturity, yieldToMaturity,
} from './bonds';
import { pendingDividends } from './dividends';
import type { Bond, Transaction } from '../types';

const bond = (over: Partial<Bond> = {}): Bond => ({
    id: 'US:T1', market: 'US', ticker: 'T1', name: '', couponRate: 0.04, frequency: 2,
    maturity: '2030-05-15', dayCount: 'ACT/ACT', note: '', createdAt: 0, ...over,
});

describe('coupon schedule', () => {
    it('runs back from maturity in steps of the frequency', () => {
        expect(couponDates(bond(), '2029-01-01', '2030-12-31')).toEqual(['2029-05-15', '2029-11-15', '2030-05-15']);
        expect(couponDates(bond({ frequency: 4 }), '2029-12-01', '2030-12-31')).toEqual(['2030-02-15', '2030-05-15']);
        expect(couponDates(bond({ frequency: 0 }), '2020-01-01', '2031-01-01')).toEqual([]);
    });

    it('keeps month ends for a month-end maturity and clamps other days', () => {
        expect(couponDates(bond({ maturity: '2030-02-28' }), '2029-01-01', '2030-03-01')).toEqual(['2029-02-28', '2029-08-31', '2030-02-28']);
        expect(couponDates(bond({ maturity: '2030-08-30' }), '2029-08-01', '2030-03-01')).toEqual(['2029-08-30', '2030-02-28']);
    });

    it('finds the period around a date', () => {
        expect(couponPeriod(bond(), '2026-08-15')).toEqual({ prev: '2026-05-15', next: '2026-11-15', remaining: 8 });
        expect(couponPeriod(bond(), '2026-05-15')?.prev).toBe('2026-05-15');
        expect(couponPeriod(bond(), '2030-05-15')).toBeNull();
    });
});

describe('accrued interest', () => {
    it('ACT/ACT counts actual days in the period', () => {
        // 92 of 184 days of a $200 coupon on $10,000 face
        expect(accruedInterest(bond(), 10000, '2026-08-15')).toBeCloseTo(100, 6);
        expect(accruedInterest(bond(), 10000, '2026-05-15')).toBe(0);
    });

    it('30/360 counts 30-day months', () => {
        expect(accruedInterest(bond({ dayCount: '30/360' }), 10000, '2026-08-15')).toBeCloseTo(100, 6);
        expect(accruedInterest(bond({ dayCount: '30/360' }), 10000, '2026-06-15')).toBeCloseTo(200 * 30 / 180, 6);
    });

    it('zero coupons accrue nothing', () => {
        expect(accruedInterest(bond({ frequency: 0, couponRate: 0 }), 10000, '2026-08-15')).toBe(0);
    });
});

describe('yield and duration', () => {
    it('a bond at par on a coupon date yields its coupon', () => {
        expect(yieldToMaturity(bond(), 1, '2026-05-15')).toBeCloseTo(0.04, 8);
        expect(priceFromYield(bond(), 0.04, '2026-08-15')).toBeCloseTo(1, 3);
    });

    it('price and yield round-trip between coupon dates', () => {
        const y = yieldToMaturity(bond(), 0.95, '2026-08-20')!;
        expect(y).toBeGreaterThan(0.04);
        expect(priceFromYield(bond(), y, '2026-08-20')).toBeCloseTo(0.95, 9);
    });

    it('zero coupon: semiannual compounding, duration = time to maturity', () => {
        const zero = bond({ frequency: 0, couponRate: 0 });
        const price = 1 / Math.pow(1.025, 8); // 4 years at 5%
        expect(yieldToMaturity(zero, price, '2026-05-15')).toBeCloseTo(0.05, 8);
        expect(bondDuration(zero, 0.05, '2026-05-15')!.macaulay).toBeCloseTo(4, 8);
    });

    it('a coupon bond has a shorter duration than its maturity', () => {
        const d = bondDuration(bond(), 0.04, '2026-05-15')!;
        expect(d.macaulay).toBeGreaterThan(3.5);
        expect(d.macaulay).toBeLessThan(4);
        expect(d.modified).toBeCloseTo(d.macaulay / 1.02, 10);
        expect(yearsToMaturity(bond(), '2026-05-15')).toBeCloseTo(4, 2);
    });

    it('no yield after maturity', () => {
        expect(yieldToMaturity(bond(), 1, '2030-06-01')).toBeNull();
    });
});

describe('cash flows and coupon events', () => {
    it('lists coupons and the principal', () => {
        expect(bondCashFlows(bond(), 10000, '2029-06-01', '2031-01-01')).toEqual([
            { date: '2029-11-15', coupon: 200, principal: 0 },
            { date: '2030-05-15', coupon: 200, principal: 10000 },
        ]);
        expect(bondCashFlows(bond({ frequency: 0, couponRate: 0 }), 10000, '2029-06-01', '2031-01-01'))
            .toEqual([{ date: '2030-05-15', coupon: 0, principal: 10000 }]);
    });

    it('feeds the inbox as coupons with no withholding, on the face held', () => {
        const buy: Transaction = {
            id: 'b', date: '2026-01-10', type: 'BUY', market: 'US', ticker: 'T1', price: 0.99, quantity: 10000,
            fee: 0, tax: 0, exchangeRate: 32, note: '', createdAt: 0, accruedInterest: 60,
        };
        const events = bondCouponEvents([bond()], '2026-01-01', '2026-06-30');
        expect(events).toEqual([{ market: 'US', ticker: 'T1', exDate: '2026-05-15', payDate: '2026-05-15', cashPerShare: 0.02, kind: 'coupon' }]);
        expect(pendingDividends({ events, trades: [buy], splits: [], dismissed: {}, today: '2026-05-20' }))
            .toEqual([{ ...events[0], id: 'US:T1:2026-05-15', shares: 10000, date: '2026-05-15', tax: 0 }]);
    });
});

describe('summarizeBonds', () => {
    it('reports yield, duration, accrued interest and the next year of cash flows', () => {
        const holding = { market: 'US' as const, ticker: 'T1', quantity: 10000, averageCost: 0.95, currentPrice: 1, marketValueTWD: 320000 };
        const s = summarizeBonds([bond({ maturity: '2027-05-15' })], [holding, { ...holding, ticker: 'AAPL' }], '2026-05-15');
        expect(s.rows).toHaveLength(1);
        const r = s.rows[0];
        expect(r.ytmAtPrice).toBeCloseTo(0.04, 8);
        expect(r.ytmAtCost!).toBeGreaterThan(0.09);
        expect(r.accrued).toBe(0);
        expect(r.nextCoupon).toEqual({ date: '2026-11-15', amount: 200 });
        expect(s.ytm).toBeCloseTo(0.04, 8);
        expect(s.cashFlows.map(f => [f.date, f.coupon, f.principal])).toEqual([['2026-11-15', 200, 0], ['2027-05-15', 200, 10000]]);
        expect(s.nextYearCoupons).toEqual({ USD: 400 });
    });

    it('flags a matured bond still held', () => {
        const holding = { market: 'US' as const, ticker: 'T1', quantity: 10000, averageCost: 1, currentPrice: 1, marketValueTWD: 320000 };
        const r = summarizeBonds([bond({ maturity: '2026-05-15' })], [holding], '2026-05-20').rows[0];
        expect(r.matured).toBe(true);
        expect(r.ytmAtPrice).toBeNull();
        expect(r.nextCoupon).toBeNull();
    });
});

describe('bond form drafts', () => {
    it('converts terms both ways and explains what is missing', () => {
        const b = bond({ name: 'UST', couponRate: 0.0425 });
        expect(bondFromDraft(draftFromBond(b), 'US', 't1', b)).toEqual({ ...b, id: 'US:T1' });
        expect(bondFromDraft({ ...EMPTY_TERMS, couponPct: '4' }, 'US', 'X')).toBe('請填寫到期日');
        expect(bondFromDraft({ ...EMPTY_TERMS, maturity: '2030-01-01' }, 'US', 'X')).toBe('請填寫正確的票面利率（%）');
        expect(bondFromDraft({ ...EMPTY_TERMS, frequency: 0, maturity: '2030-01-01' }, 'US', 'X')).toMatchObject({ couponRate: 0, frequency: 0 });
    });

    it('validates ISIN / CUSIP codes and extracts CUSIP', () => {
        expect(isValidBondIdentifier('US91282CJL54')).toBe(true);
        expect(isValidBondIdentifier('91282CJL5')).toBe(true);
        expect(isValidBondIdentifier('XS2329596071')).toBe(true);
        expect(isValidBondIdentifier('AAPL')).toBe(false);
        expect(extractCusipFromCode('us91282cjl54')).toBe('91282CJL5');
        expect(extractCusipFromCode('91282CJL5')).toBe('91282CJL5');
        expect(extractCusipFromCode('XS2329596071')).toBeNull();
    });

    it('parses US Treasury Fiscal Data auction rows into BondTermsDraft', () => {
        expect(parseTreasuryAuctionTerms({
            data: [
                { cusip: '91282CJL5', security_type: 'Note', int_rate: null, maturity_date: '2033-11-15' },
                { cusip: '91282CJL5', security_type: 'Note', int_rate: '4.500', maturity_date: '2033-11-15' },
            ],
        })).toEqual({
            name: 'US Treasury 4.5% 2033',
            couponPct: '4.5',
            frequency: 2,
            maturity: '2033-11-15',
            dayCount: 'ACT/ACT',
        });

        expect(parseTreasuryAuctionTerms({
            data: [{ cusip: '912797KS5', security_type: 'Bill', int_rate: null, maturity_date: '2026-12-10' }],
        })).toEqual({
            name: 'US Treasury Bill 2026-12-10',
            couponPct: '0',
            frequency: 0,
            maturity: '2026-12-10',
            dayCount: 'ACT/ACT',
        });
    });

    it('parses OpenFIGI mapping results for corporate and government bonds', () => {
        expect(parseOpenFigiBondTerms([
            {
                data: [{
                    name: 'APPLE INC',
                    ticker: 'AAPL 4.375 05/13/27',
                    securityDescription: 'AAPL 4.375 05/13/27',
                    marketSector: 'Corp',
                    securityType: 'GLOBAL',
                }],
            },
        ])).toEqual({
            name: 'APPLE INC 4.375% 2027',
            couponPct: '4.375',
            frequency: 2,
            maturity: '2027-05-13',
            dayCount: '30/360',
        });

        // Fractional / Unicode coupon on US Treasury
        expect(parseOpenFigiBondTerms([
            {
                data: [{
                    name: 'US TREASURY N/B',
                    ticker: 'T 4 1/4 11/15/34',
                    securityDescription: 'T 4 1/4 11/15/34',
                    marketSector: 'Govt',
                    securityType: 'US GOVERNMENT',
                }],
            },
        ])).toEqual({
            name: 'US Treasury 4.25% 2034',
            couponPct: '4.25',
            frequency: 2,
            maturity: '2034-11-15',
            dayCount: 'ACT/ACT',
        });

        // Treasury Bill (zero coupon)
        expect(parseOpenFigiBondTerms([
            {
                data: [{
                    name: 'TREASURY BILL',
                    ticker: 'B 05/14/26',
                    securityDescription: 'B 05/14/26',
                    marketSector: 'Govt',
                    securityType: 'US GOVERNMENT',
                    securityType2: 'Bill',
                }],
            },
        ])).toEqual({
            name: 'US Treasury Bill 2026-05-14',
            couponPct: '0',
            frequency: 0,
            maturity: '2026-05-14',
            dayCount: 'ACT/ACT',
        });
    });
});
