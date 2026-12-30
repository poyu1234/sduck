import { describe, it, expect } from 'vitest';
import { buildInvestmentFlows, computePortfolio, resolveTxFx } from './portfolio';
import type { Transaction } from '../types';

let seq = 0;
const tx = (p: Partial<Transaction> & Pick<Transaction, 'type' | 'ticker' | 'date' | 'price' | 'quantity'>): Transaction => ({
    id: `t${++seq}`, market: 'TW', fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: seq, ...p,
});

const NO_CASH = { TWD: 0, USD: 0, JPY: 0 };

describe('computePortfolio — average cost (TW)', () => {
    const txs = [
        tx({ type: 'BUY', ticker: '2330', date: '2026-01-02', price: 500, quantity: 1000, fee: 712 }),
        tx({ type: 'BUY', ticker: '2330', date: '2026-02-02', price: 600, quantity: 1000, fee: 855 }),
        tx({ type: 'SELL', ticker: '2330', date: '2026-03-02', price: 700, quantity: 500, fee: 498, tax: 1050 }),
    ];
    const s = computePortfolio({ transactions: txs, prices: { '2330': 650 }, fx: { USD: 32, JPY: 0.2 }, cash: NO_CASH });
    const h = s.holdings[0];

    it('carries fees into cost and removes cost proportionally on sells', () => {
        expect(h.quantity).toBe(1500);
        expect(h.totalCost).toBeCloseTo(826175.25, 6);
        expect(h.totalCostTWD).toBeCloseTo(826175.25, 6);
        expect(h.averageCost).toBeCloseTo(550.7835, 6);
    });

    it('nets fee and tax out of realized P&L', () => {
        expect(s.totalRealizedPLTWD).toBeCloseTo(73060.25, 6);
        expect(s.realizedEvents).toHaveLength(1);
        expect(s.realizedEvents[0]).toMatchObject({ ticker: '2330', quantity: 500 });
        expect(s.realizedEvents[0].fxPLTWD).toBe(0);
    });

    it('values the position at the current price with no FX effect', () => {
        expect(h.marketValueTWD).toBe(975000);
        expect(h.unrealizedPLTWD).toBeCloseTo(148824.75, 6);
        expect(h.fxPLTWD).toBe(0);
        expect(h.weight).toBe(1);
    });
});

describe('computePortfolio — historical FX (US)', () => {
    const txs = [
        tx({ type: 'BUY', market: 'US', ticker: 'AAPL', date: '2026-01-02', price: 100, quantity: 10, fee: 1, exchangeRate: 30 }),
        tx({ type: 'BUY', market: 'US', ticker: 'AAPL', date: '2026-02-02', price: 120, quantity: 10, fee: 1, exchangeRate: 32 }),
        tx({ type: 'SELL', market: 'US', ticker: 'AAPL', date: '2026-03-02', price: 150, quantity: 5, fee: 1, exchangeRate: 31 }),
    ];
    const s = computePortfolio({ transactions: txs, prices: { AAPL: 140 }, fx: { USD: 33, JPY: 0.2 }, cash: NO_CASH });
    const h = s.holdings[0];

    it('fixes cost at each lot’s own rate', () => {
        expect(h.quantity).toBe(15);
        expect(h.totalCost).toBeCloseTo(1651.5, 6);
        expect(h.totalCostTWD).toBeCloseTo(51346.5, 6);
        expect(s.totalCostTWD).toBeCloseTo(51346.5, 6);
    });

    it('splits realized P&L into price and FX parts', () => {
        const ev = s.realizedEvents[0];
        expect(ev.plTWD).toBeCloseTo(6103.5, 6);
        expect(ev.costTWD).toBeCloseTo(17115.5, 6);
        expect(ev.fxPLTWD).toBeCloseTo(-50, 6);
        expect(ev.plTWD - ev.fxPLTWD).toBeCloseTo(6153.5, 6); // price part
        expect(s.realizedFxPLTWD).toBeCloseTo(-50, 6);
    });

    it('splits unrealized P&L into price and FX parts that sum to the total', () => {
        expect(h.marketValueTWD).toBeCloseTo(69300, 6);
        expect(h.pricePLTWD).toBeCloseTo(14800.5, 6);
        expect(h.fxPLTWD).toBeCloseTo(3153, 6);
        expect(h.pricePLTWD + h.fxPLTWD).toBeCloseTo(h.unrealizedPLTWD, 6);
        expect(s.unrealizedFxPLTWD).toBeCloseTo(3153, 6);
        expect(s.totalUnrealizedPLTWD).toBeCloseTo(17953.5, 6);
    });
});

describe('computePortfolio — edge cases', () => {
    it('falls back to the current rate for implausible stored FX and counts it', () => {
        const s = computePortfolio({
            transactions: [tx({ type: 'BUY', market: 'US', ticker: 'MSFT', date: '2026-01-02', price: 100, quantity: 1, exchangeRate: 1 })],
            prices: { MSFT: 100 }, fx: { USD: 32, JPY: 0.2 }, cash: NO_CASH,
        });
        expect(s.fxSuspectCount).toBe(1);
        expect(s.holdings[0].totalCostTWD).toBe(3200);
        expect(resolveTxFx({ market: 'JP', exchangeRate: 0.21 }, { USD: 32, JPY: 0.2 })).toEqual({ rate: 0.21, suspect: false });
    });

    it('values an unquoted position at cost instead of zero', () => {
        const s = computePortfolio({
            transactions: [tx({ type: 'BUY', market: 'JP', ticker: '7203', date: '2026-01-02', price: 2700, quantity: 100, exchangeRate: 0.2 })],
            prices: {}, fx: { USD: 32, JPY: 0.21 }, cash: NO_CASH,
        });
        const h = s.holdings[0];
        expect(h.priceMissing).toBe(true);
        expect(h.marketValue).toBe(270000);
        expect(h.pricePLTWD).toBe(0);
        expect(h.fxPLTWD).toBeCloseTo(270000 * 0.01, 6); // FX still moved the cost's value
        expect(h.unrealizedPLTWD).toBeCloseTo(h.fxPLTWD, 6);
    });

    it('converts dividends at their own rate, net of fee and withholding', () => {
        const s = computePortfolio({
            transactions: [
                tx({ type: 'DIVIDEND', ticker: '0056', date: '2026-01-15', price: 2.5, quantity: 1000, fee: 10 }),
                tx({ type: 'DIVIDEND', market: 'US', ticker: 'KO', date: '2026-01-15', price: 0.25, quantity: 10, tax: 0.75, exchangeRate: 31 }),
            ],
            prices: {}, fx: { USD: 32, JPY: 0.2 }, cash: NO_CASH,
        });
        expect(s.totalDividendsTWD).toBeCloseTo(2490 + 54.25, 6);
        expect(s.holdings).toHaveLength(0);
    });

    it('drops a fully sold position and ignores legacy cash rows', () => {
        const s = computePortfolio({
            transactions: [
                tx({ type: 'DEPOSIT', ticker: 'CASH', date: '2026-01-01', price: 100000, quantity: 1 }),
                tx({ type: 'BUY', ticker: '2317', date: '2026-01-02', price: 100, quantity: 10 }),
                tx({ type: 'SELL', ticker: '2317', date: '2026-01-03', price: 110, quantity: 10 }),
            ],
            prices: { '2317': 120 }, fx: { USD: 32, JPY: 0.2 }, cash: NO_CASH,
        });
        expect(s.holdings).toHaveLength(0);
        expect(s.totalRealizedPLTWD).toBe(100);
        expect(s.totalNetWorthTWD).toBe(0);
    });

    it('sorts by date then entry order regardless of input order', () => {
        const sell = tx({ type: 'SELL', ticker: '1101', date: '2026-02-01', price: 50, quantity: 10 });
        const buy = tx({ type: 'BUY', ticker: '1101', date: '2026-01-01', price: 40, quantity: 10 });
        const s = computePortfolio({ transactions: [sell, buy], prices: {}, fx: { USD: 32, JPY: 0.2 }, cash: NO_CASH });
        expect(s.totalRealizedPLTWD).toBe(100);
    });

    it('reports currency exposure (holdings + cash) and concentration', () => {
        const s = computePortfolio({
            transactions: [
                tx({ type: 'BUY', ticker: '2330', date: '2026-01-02', price: 1000, quantity: 100 }),
                tx({ type: 'BUY', market: 'US', ticker: 'VOO', date: '2026-01-02', price: 100, quantity: 10, exchangeRate: 30 }),
                tx({ type: 'BUY', market: 'JP', ticker: '7203', date: '2026-01-02', price: 1000, quantity: 100, exchangeRate: 0.2 }),
            ],
            prices: { '2330': 1000, VOO: 100, '7203': 1000 },
            fx: { USD: 30, JPY: 0.2 },
            cash: { TWD: 10000, USD: 100, JPY: 0 },
        });
        expect(s.currencyExposure).toEqual({ TWD: 110000, USD: 33000, JPY: 20000 });
        expect(s.totalCashInTWD).toBe(13000);
        expect(s.totalMarketValueTWD).toBe(150000);
        expect(s.totalNetWorthTWD).toBe(163000);
        expect(s.concentration.top1).toBeCloseTo(2 / 3, 6);
        expect(s.concentration.effectiveN).toBeCloseTo(1 / (4 / 9 + 1 / 25 + 4 / 225), 6);
    });
});

describe('buildInvestmentFlows', () => {
    const txs = [
        tx({ type: 'BUY', market: 'US', ticker: 'AAPL', date: '2025-01-01', price: 100, quantity: 10, fee: 1, exchangeRate: 30 }),
        tx({ type: 'DIVIDEND', market: 'US', ticker: 'AAPL', date: '2025-06-01', price: 1, quantity: 10, tax: 3, exchangeRate: 31 }),
        tx({ type: 'BUY', ticker: '2330', date: '2025-02-01', price: 500, quantity: 10 }),
    ];

    it('signs buys negative and sells/dividends positive, in TWD, in date order', () => {
        const flows = buildInvestmentFlows(txs, { USD: 32, JPY: 0.2 }, 50000, new Date('2026-01-01'));
        expect(flows.map(f => Math.round(f.amount))).toEqual([-30030, -5000, 217, 50000]);
    });

    it('filters to one ticker and skips a zero terminal value', () => {
        const flows = buildInvestmentFlows(txs, { USD: 32, JPY: 0.2 }, 0, new Date('2026-01-01'), '2330');
        expect(flows.map(f => f.amount)).toEqual([-5000]);
    });
});

describe('settlement currency (US)', () => {
    const us = (p: Partial<Transaction> & Pick<Transaction, 'type' | 'ticker' | 'date' | 'price' | 'quantity'>) =>
        tx({ market: 'US', ...p });
    const fx = { USD: 33, JPY: 0.2 };
    const buy = (settlement?: Transaction['settlement']) => us({ type: 'BUY', ticker: 'AAPL', date: '2026-01-02', price: 100, quantity: 10, exchangeRate: 30, settlement });
    const sell = (settlement?: Transaction['settlement']) => us({ type: 'SELL', ticker: 'AAPL', date: '2026-02-02', price: 120, quantity: 10, exchangeRate: 32, settlement });

    it('TWD settlement (and older records without one) realizes price and FX', () => {
        for (const settlement of ['TWD', undefined] as const) {
            const s = computePortfolio({ transactions: [buy(settlement), sell(settlement)], prices: {}, fx, cash: NO_CASH });
            expect(s.totalRealizedPLTWD).toBeCloseTo(1200 * 32 - 30000, 9); // 8400
            expect(s.realizedFxPLTWD).toBeCloseTo(1000 * 32 - 30000, 9);    // 2000
            expect(s.realizedEvents[0].fxDeferredTWD).toBe(0);
            expect(s.foreignCash.USD.amount).toBe(0);
        }
    });

    it('foreign settlement realizes only the price part and keeps the dollars abroad', () => {
        const s = computePortfolio({ transactions: [buy('FOREIGN'), sell('FOREIGN')], prices: {}, fx, cash: NO_CASH });
        expect(s.totalRealizedPLTWD).toBeCloseTo(200 * 32, 9);        // 6400
        expect(s.realizedFxPLTWD).toBe(0);
        expect(s.realizedEvents[0].fxDeferredTWD).toBeCloseTo(2000, 9);
        expect(s.foreignCash.USD.amount).toBeCloseTo(1200, 9);
        expect(s.foreignCash.USD.costTWD).toBeCloseTo(36400, 9);       // 30000 cost + 6400 price gain
        expect(s.foreignCashFxPLTWD).toBeCloseTo(1200 * 33 - 36400, 9); // 3200
        // 30,000 TWD in → 1,200 USD now worth 39,600 TWD
        expect(s.totalPLTWD).toBeCloseTo(9600, 9);
        expect(s.totalFxPLTWD).toBeCloseTo(3200, 9);
    });

    it('a later foreign-settled buy is paid from the pool at its carried rate', () => {
        const msft = us({ type: 'BUY', ticker: 'MSFT', date: '2026-03-02', price: 100, quantity: 5, exchangeRate: 33, settlement: 'FOREIGN' });
        const s = computePortfolio({ transactions: [buy('FOREIGN'), sell('FOREIGN'), msft], prices: { MSFT: 100 }, fx, cash: NO_CASH });
        const h = s.holdings.find(x => x.ticker === 'MSFT')!;
        expect(h.totalCostTWD).toBeCloseTo(500 * (36400 / 1200), 6);
        expect(s.foreignCash.USD.amount).toBeCloseTo(700, 9);
        // value is conserved: 30,000 in, 700 USD + 5 MSFT (=500 USD) at 33
        expect(s.totalPLTWD).toBeCloseTo(1200 * 33 - 30000, 6);
    });

    it('a buy larger than the pool takes the shortfall at the trade rate', () => {
        const big = us({ type: 'BUY', ticker: 'MSFT', date: '2026-03-02', price: 100, quantity: 20, exchangeRate: 34, settlement: 'FOREIGN' });
        const s = computePortfolio({ transactions: [buy('FOREIGN'), sell('FOREIGN'), big], prices: {}, fx, cash: NO_CASH });
        expect(s.holdings.find(x => x.ticker === 'MSFT')!.totalCostTWD).toBeCloseTo(36400 + 800 * 34, 6);
        expect(s.foreignCash.USD.amount).toBe(0);
    });

    it('XIRR flows only count TWD that actually crossed', () => {
        const flows = buildInvestmentFlows([buy('FOREIGN'), sell('FOREIGN')], fx, 0, new Date('2027-01-02'));
        expect(flows.map(f => Math.round(f.amount))).toEqual([-30000, 1200 * 33]);
        const twd = buildInvestmentFlows([buy('TWD'), sell('TWD')], fx, 0, new Date('2027-01-02'));
        expect(twd.map(f => Math.round(f.amount))).toEqual([-30000, 38400]);
    });
});

describe('bonds (quantity = face, price per 1 of face)', () => {
    const fx = { USD: 33, JPY: 0.2 };
    // $10,000 face bought at 98.5 with $100 accrued interest, later sold at 99 with $50 accrued
    const buy = (settlement: Transaction['settlement']) => tx({ market: 'US', type: 'BUY', ticker: 'US912828XX', date: '2026-01-10', price: 0.985, quantity: 10000, exchangeRate: 32, accruedInterest: 100, settlement });
    const coupon = (settlement: Transaction['settlement']) => tx({ market: 'US', type: 'DIVIDEND', ticker: 'US912828XX', date: '2026-05-15', price: 0.02, quantity: 10000, exchangeRate: 32, settlement });
    const sell = (settlement: Transaction['settlement']) => tx({ market: 'US', type: 'SELL', ticker: 'US912828XX', date: '2026-07-01', price: 0.99, quantity: 10000, exchangeRate: 32, accruedInterest: 50, settlement });

    it('keeps accrued interest out of cost and nets it against coupon income', () => {
        const s = computePortfolio({ transactions: [buy('TWD'), coupon('TWD')], prices: { US912828XX: 0.99 }, fx, cash: NO_CASH });
        const h = s.holdings[0];
        expect(h.totalCost).toBeCloseTo(9850, 9);
        expect(h.averageCost).toBeCloseTo(0.985, 12);
        expect(h.marketValue).toBeCloseTo(9900, 9);
        expect(s.totalDividendsTWD).toBeCloseTo((200 - 100) * 32, 9);
    });

    it('counts accrued interest received on a sale as interest, not as a price gain', () => {
        const s = computePortfolio({ transactions: [buy('TWD'), coupon('TWD'), sell('TWD')], prices: {}, fx, cash: NO_CASH });
        expect(s.totalRealizedPLTWD).toBeCloseTo(50 * 32, 9);
        expect(s.totalDividendsTWD).toBeCloseTo((200 - 100 + 50) * 32, 9);
    });

    it('foreign settlement: accrued interest moves through the dollar pool', () => {
        const s = computePortfolio({ transactions: [buy('FOREIGN'), coupon('FOREIGN'), sell('FOREIGN')], prices: {}, fx, cash: NO_CASH });
        // pool: -100 (shortfall bought at 32, nothing held) + 200 coupon + 9900 + 50 from the sale
        expect(s.foreignCash.USD.amount).toBeCloseTo(200 + 9900 + 50, 9);
        expect(s.totalDividendsTWD).toBeCloseTo((200 - 100 + 50) * 32, 9);
    });

    it('XIRR flows include accrued interest', () => {
        const flows = buildInvestmentFlows([buy('TWD'), sell('TWD')], fx, 0, new Date('2027-01-02'));
        expect(flows.map(f => Math.round(f.amount))).toEqual([-(9850 + 100) * 32, (9900 + 50) * 32]);
    });
});
