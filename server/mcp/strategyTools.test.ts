import { describe, it, expect } from 'vitest';
import { openDatabase } from '../db/schema';
import { applyBatch, getRev, readSnapshot, ValidationError } from '../db/store';
import { addTrades } from './tools';
import {
    closeThesis, dividendHealthTool, listTheses, marketRegimeTool, performanceReviewTool, preTradeCheckTool,
    rebalancePlanTool, reviewThesisTool, saveThesis, thesesDue,
} from './strategyTools';

const TODAY = '2026-10-29';

function seeded() {
    const db = openDatabase(':memory:');
    applyBatch(db, { baseRev: 0, settings: { cash_twd: 500_000, prices: { '1111': 120, '2222': 50 } } });
    addTrades(db, [
        { date: '2026-01-05', type: 'BUY', market: 'TW', ticker: '1111', price: 100, quantity: 1000 },
        { date: '2026-02-01', type: 'BUY', market: 'TW', ticker: '2222', price: 50, quantity: 1000 },
    ], TODAY);
    return db;
}

const thesisInput = { market: 'TW' as const, ticker: '1111', kind: 'dividend' as const, statement: '配息穩定', invalidation: '連兩年減配', status: 'active' as const };

describe('strategy MCP tools', () => {
    it('plans trades toward the stored targets and refuses to invent them', () => {
        const db = seeded();
        expect(rebalancePlanTool(db, {}, TODAY).note).toMatch(/No target/);
        // The buys took 150k of the cash: 120k + 50k + 350k = 520k
        applyBatch(db, { baseRev: getRev(db), settings: { rebalance: { targets: { 'TW:1111': 0.4, 'US:ZZZ': 0.1 }, band: 0.03, includeCash: true } } });
        const plan = rebalancePlanTool(db, {}, TODAY);
        expect(plan.positions!.map(p => [p.ticker, p.tradeShares, p.tradeTWD])).toEqual([['1111', 733, 87960], ['2222', -1000, -50000], ['ZZZ', null, 52000]]);
        expect(() => rebalancePlanTool(db, { mode: 'buy' }, TODAY)).toThrow(ValidationError);
        expect(rebalancePlanTool(db, { newMoneyTWD: 12_000 }, TODAY)).toMatchObject({ mode: 'buy', sellTWD: 0 });
        expect(() => applyBatch(db, { baseRev: getRev(db), settings: { rebalance: { targets: { 'TW:1111': 0.7, 'TW:2222': 0.4 }, band: 0.03, includeCash: true } } })).toThrow(ValidationError);
    });

    it('saves one open thesis per security and lists holdings without one', () => {
        const db = seeded();
        const { thesis } = saveThesis(db, thesisInput, TODAY);
        expect(thesis.nextReview).toBe('2027-01-27');
        expect(() => saveThesis(db, thesisInput, TODAY)).toThrow(ValidationError);
        expect(() => saveThesis(db, { ...thesisInput, invalidation: undefined }, TODAY)).toThrow(/needs/);
        const list = listTheses(db, {}, TODAY);
        expect(list.theses[0]).toMatchObject({ ticker: '1111', due: false, position: { quantity: 1000 } });
        expect(list.holdingsWithoutThesis).toEqual(['TW:2222']);
        // edit fields; backwards moves are refused
        saveThesis(db, { id: thesis.id, targetWeight: 0.2 }, TODAY);
        expect(readSnapshot(db).theses[0].targetWeight).toBe(0.2);
        expect(() => saveThesis(db, { id: thesis.id, status: 'idea' }, TODAY)).toThrow(ValidationError);
    });

    it('reviews, lists due theses and closes with an outcome from the trades', () => {
        const db = seeded();
        const { thesis } = saveThesis(db, { ...thesisInput, reviewEveryDays: 10 }, '2026-01-05');
        expect(thesesDue(db, {}, TODAY).due.map(t => t.id)).toEqual([thesis.id]);
        const reviewed = reviewThesisTool(db, { id: thesis.id, verdict: 'BROKEN', note: '減配' }, TODAY);
        expect(reviewed.note).toMatch(/invalidate/);
        expect(thesesDue(db, {}, TODAY).due).toEqual([]);

        addTrades(db, [{ date: '2026-10-20', type: 'SELL', market: 'TW', ticker: '1111', price: 120, quantity: 1000 }], TODAY);
        const closed = closeThesis(db, { id: thesis.id, status: 'invalidated', lessons: '減配就該走' }, TODAY);
        expect(closed.thesis.status).toBe('invalidated');
        expect(closed.thesis.outcome).toMatchObject({ realizedPLTWD: 20000, lessons: '減配就該走' });
        expect(closed.thesis.outcome!.holdingDays).toBe(297);
        expect(closed.stillHeld).toBeUndefined();
        expect(() => reviewThesisTool(db, { id: thesis.id, verdict: 'OK' }, TODAY)).toThrow(ValidationError);
    });

    it('stores the pre-trade check on BUYs added through MCP and reviews the period', () => {
        const db = seeded();
        // 2222 has no thesis and would reach > 15% of net worth
        const check = preTradeCheckTool(db, { market: 'TW', ticker: '3333', price: 100, quantity: 2000 }, TODAY);
        expect(check.warnings.map(w => w.code)).toEqual(['position_weight', 'no_thesis']);
        const { added, preTradeWarnings } = addTrades(db, [{ date: '2026-10-28', type: 'BUY', market: 'TW', ticker: '3333', price: 100, quantity: 2000 }], TODAY);
        expect(added[0].preTrade).toEqual({ warnings: ['position_weight', 'no_thesis'] });
        expect(Object.keys(preTradeWarnings!)).toEqual(['2026-10-28 TW:3333']);
        addTrades(db, [{ date: '2026-10-29', type: 'SELL', market: 'TW', ticker: '2222', price: 40, quantity: 500 }], TODAY);

        const review = performanceReviewTool(db, { period: 'week' }, TODAY);
        expect(review.from).toBe('2026-10-23');
        expect(review.sells).toMatchObject({ count: 1, losses: 1, totalTWD: -5000 });
        expect(review.buys).toMatchObject({ count: 1, checked: 1, withWarnings: 1, newPositions: 1, newWithThesis: 0 });
    });

    it('reports the browser snapshots with their age', () => {
        const db = seeded();
        expect(dividendHealthTool(db, TODAY).asOf).toBeNull();
        applyBatch(db, { baseRev: getRev(db), settings: {
            holding_health: { 'TW:2222': { state: 'REVIEW', findings: [{ trigger: 'T1', level: 'REVIEW', message: '減配' }], sector: 'Technology', asOf: '2026-10-27' } },
            market_regime: { TW: { symbol: '^TWII', state: 'correction', ceiling: 0.6, close: 1, ma50: 1, ma200: 1, slope200: 0, drawdown: -0.12, vol20: 0.2, date: '2026-10-28', asOf: '2026-10-28' } },
        } });
        const health = dividendHealthTool(db, TODAY);
        expect(health.daysOld).toBe(2);
        expect(health.holdings[0]).toMatchObject({ ticker: '2222', state: 'REVIEW', sector: '科技' });
        expect(health.holdings[1].state).toBe('not checked yet');

        const regime = marketRegimeTool(db, TODAY);
        const tw = regime.markets.find(m => m.market === 'TW')!;
        expect(tw).toMatchObject({ ceilingPercent: 60, daysOld: 1 });
        // 120k + 50k stocks vs the remaining TWD cash
        expect(tw.sleeve.stockSharePercent).toBeGreaterThan(0);
    });
});
