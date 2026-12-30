import { describe, it, expect } from 'vitest';
import type { Holding, RealizedEvent } from '../types';
import { DEFAULT_TRADE_RULES, type Thesis } from '../types/strategy';
import { preTradeCheck, type PreTradeContext } from './preTradeCheck';
import { sizeToRisk, sizeToWeight } from './positionSize';

const holding = (over: Partial<Holding>): Holding => ({
    market: 'TW', ticker: '1111', quantity: 1000, averageCost: 100, currentPrice: 100, totalCost: 100000, marketValue: 100000,
    unrealizedPL: 0, unrealizedPLPercent: 0, totalCostTWD: 100000, marketValueTWD: 100000, unrealizedPLTWD: 0, pricePLTWD: 0, fxPLTWD: 0, weight: 0.1, ...over,
});
const thesis = (over: Partial<Thesis>): Thesis => ({
    id: 'th', market: 'TW', ticker: '1111', kind: 'growth', status: 'active', statement: 's', invalidation: 'i',
    reviewEveryDays: 30, reviews: [], createdAt: 1, ...over,
});
const ctx = (over: Partial<PreTradeContext> = {}): PreTradeContext => ({
    holdings: [holding({}), holding({ ticker: '2222', marketValueTWD: 200000 })],
    netWorthTWD: 1_000_000,
    theses: [thesis({})],
    realizedEvents: [],
    rules: DEFAULT_TRADE_RULES,
    health: {},
    regime: {},
    ...over,
});
const buy = { market: 'TW' as const, ticker: '1111', date: '2026-03-10', price: 100, quantity: 100, rate: 1 };
const codes = (f: { code: string }[]) => f.map(x => x.code);

describe('preTradeCheck', () => {
    it('is clean for a small add with a thesis', () => {
        expect(preTradeCheck(buy, ctx())).toEqual([]);
    });

    it('flags position and sector weight after the buy', () => {
        expect(codes(preTradeCheck({ ...buy, quantity: 1000 }, ctx()))).toEqual(['position_weight']);
        const sectors = ctx({ health: { 'TW:1111': { state: 'OK', findings: [], sector: 'Technology', asOf: '' }, 'TW:2222': { state: 'OK', findings: [], sector: 'Technology', asOf: '' } } });
        expect(codes(preTradeCheck({ ...buy, quantity: 100 }, sectors))).toEqual(['sector_weight']);
    });

    it('gives broad-market ETFs their own cap and leaves them out of sectors', () => {
        const etfs = ctx({
            holdings: [holding({ ticker: '0050', marketValueTWD: 300000 }), holding({ ticker: '2222', marketValueTWD: 200000 })],
            theses: [thesis({ ticker: '0050', kind: 'allocation' }), thesis({ ticker: '2222' })],
            health: { 'TW:0050': { state: 'OK', findings: [], sector: 'ETF', asOf: '' }, 'TW:2222': { state: 'OK', findings: [], sector: 'ETF', asOf: '' } },
        });
        // 0050 at 40% after the buy: under the 50% ETF cap, and its 300k doesn't count toward 2222's sector
        expect(preTradeCheck({ ...buy, ticker: '0050', quantity: 1000 }, etfs)).toEqual([]);
        expect(codes(preTradeCheck({ ...buy, ticker: '2222', quantity: 100 }, etfs))).toEqual(['position_weight']);
        const over = preTradeCheck({ ...buy, ticker: '0050', quantity: 3000 }, etfs);
        expect(over).toEqual([{ code: 'position_weight', message: '買進後占淨值 60.0%，超過大盤 ETF 上限 50.0%' }]);
        // the list is the user's: a ticker taken off it is a single holding again
        expect(codes(preTradeCheck({ ...buy, ticker: '0050', quantity: 1000 }, { ...etfs, rules: { ...DEFAULT_TRADE_RULES, broadEtfs: [] } })))
            .toEqual(['position_weight', 'sector_weight']);
    });

    it('fills in rules stored before the broad-ETF fields existed', () => {
        const { maxBroadEtfWeight: _w, broadEtfs: _l, ...older } = DEFAULT_TRADE_RULES;
        expect(preTradeCheck({ ...buy, ticker: '0050', quantity: 1000 }, ctx({ rules: older as typeof DEFAULT_TRADE_RULES, theses: [thesis({ ticker: '0050' })] }))).toEqual([]);
    });

    it('flags a new position without a thesis, a revenge buy and a bear market', () => {
        const loss: RealizedEvent = { txId: 'x', date: '2026-03-08', ticker: '3333', market: 'TW', quantity: 1, costTWD: 10, plTWD: -5, fxPLTWD: 0, fxDeferredTWD: 0 };
        const regime = { TW: { symbol: '^TWII', state: 'bear' as const, ceiling: 0.4, close: 1, ma50: 1, ma200: 1, slope200: 0, drawdown: -0.25, vol20: 0.2, date: '', asOf: '' } };
        const f = preTradeCheck({ ...buy, ticker: '3333' }, ctx({ realizedEvents: [loss], regime }));
        expect(codes(f)).toEqual(['no_thesis', 'revenge', 'bear_market']);
    });

    it('flags averaging down while the thesis is in doubt, a REVIEW health, cash and stop risk', () => {
        const doubtful = ctx({
            theses: [thesis({ reviews: [{ date: '2026-03-01', verdict: 'WARN', note: '' }], stopPrice: 60 })],
            health: { 'TW:1111': { state: 'REVIEW', findings: [{ trigger: 'T1', level: 'REVIEW', message: '減配' }], asOf: '' } },
            cashAvailable: 5000,
        });
        expect(codes(preTradeCheck({ ...buy, price: 90, quantity: 500 }, doubtful))).toEqual(['risk_per_trade', 'average_down', 'health_review', 'cash_short']);
    });
});

describe('position size', () => {
    it('sizes to a target weight in TW lots', () => {
        const r = sizeToWeight({ market: 'TW', price: 50, rate: 1, netWorthTWD: 1_000_000, currentValueTWD: 20000, targetWeight: 0.1 });
        expect(r).toMatchObject({ shares: 1600, lots: 1, costTWD: 80000 });
        expect(sizeToWeight({ market: 'US', price: 50, rate: 32, netWorthTWD: 1_000_000, currentValueTWD: 200000, targetWeight: 0.1 })?.shares).toBe(0);
    });

    it('sizes to a risk budget at the stop', () => {
        const r = sizeToRisk({ market: 'US', price: 100, stop: 90, rate: 32, netWorthTWD: 1_000_000, riskFraction: 0.01 });
        expect(r?.shares).toBe(31);
        expect(r?.riskTWD).toBeCloseTo(9920);
        expect(r?.lots).toBeUndefined();
        expect(sizeToRisk({ market: 'US', price: 100, stop: 110, rate: 32, netWorthTWD: 1, riskFraction: 0.01 })).toBeNull();
    });
});
