import { describe, it, expect } from 'vitest';
import { correlationMatrix, weeklyCloses } from './correlation';
import { riskScore, topConcentration, riskLevel } from './riskScore';
import { priceOn, priceReturn } from './returns';
import { buildAllocationSankey } from './allocationSankey';
import { aggregateRevenueGeo, isRevenueGeoEntry, isStaleEstimate, normalizeRegions, parseRevenueGeoResponse } from './revenueGeo';
import { computeBacktest, sortinoRatio, type Series } from './riskMetrics';
import type { Holding, StockAnalysis } from '../types';

const days = (n: number, from = Date.UTC(2026, 0, 5)) =>
    Array.from({ length: n }, (_, i) => new Date(from + i * 86400000).toISOString().slice(0, 10));

const holding = (ticker: string, marketValueTWD: number, market: Holding['market'] = 'TW'): Holding => ({
    market, ticker, quantity: 1, averageCost: 0, totalCost: 0, currentPrice: 0, marketValue: marketValueTWD,
    unrealizedPL: 0, unrealizedPLPercent: 0, totalCostTWD: 0, marketValueTWD, unrealizedPLTWD: 0,
    pricePLTWD: 0, fxPLTWD: 0, weight: 0,
});

describe('correlation', () => {
    const d = days(7 * 30);
    const wave = d.map((_, i) => 100 + 10 * Math.sin(i / 5));
    it('takes the last close of each week', () => {
        const { weeks, closes } = weeklyCloses(d.slice(0, 14), [wave.slice(0, 14)]);
        expect(weeks).toHaveLength(2); // 2026-01-05 is a Monday
        expect(closes[0][0]).toBe(wave[6]);
        expect(closes[0][1]).toBe(wave[13]);
    });

    it('finds identical, opposite and too-short pairs', () => {
        const opposite = wave.map(v => 200 - v);
        const late = wave.map((v, i) => (i < 7 * 25 ? null : v));
        const r = correlationMatrix(['A', 'B', 'C', 'D'], d, [wave, wave.map(v => v * 2), opposite, late]);
        expect(r.matrix[0][1]).toBeCloseTo(1, 9);
        expect(r.matrix[0][2]!).toBeLessThan(-0.9);
        expect(r.matrix[0][3]).toBeNull();
        expect(r.matrix[2][2]).toBe(1);
        expect(r.pairs[0]).toMatchObject({ a: 'A', b: 'B' });
        expect(r.pairs[r.pairs.length - 1].value).toBeLessThan(-0.9);
    });
});

describe('risk score', () => {
    it('averages clamped linear sub-scores', () => {
        const r = riskScore({ vol: 0.2, drawdown: 0.25, concentration: 1, beta: 3 })!;
        expect(r.parts.map(p => p.score)).toEqual([50, 50, 100, 100]);
        expect(r.score).toBe(75);
        expect(riskLevel(r.score)).toBe('高');
        expect(riskScore({ vol: null, beta: 0 })!.score).toBe(0);
        expect(riskScore({})).toBeNull();
    });

    it('measures top-three concentration', () => {
        expect(topConcentration([0.5, 0.2, 0.2, 0.1])).toBeCloseTo(0.9, 9);
        expect(topConcentration([1, 1])).toBe(1);
        expect(topConcentration([])).toBe(0);
    });
});

describe('priceReturn', () => {
    const d = days(400, Date.UTC(2025, 9, 1));
    const series: Series = d.map((date, i) => ({ date, close: 100 + i }));
    it('compares with the close on or before the look-back date', () => {
        expect(priceReturn(series, 7)).toBeCloseTo(499 / 492 - 1, 9);
        expect(priceReturn(series, 365)).toBeCloseTo(499 / 134 - 1, 9);
        expect(priceReturn(series.slice(-30), 365)).toBeNull();
        expect(priceReturn([], 7)).toBeNull();
    });
});

describe('Sortino and per-asset risk in the backtest', () => {
    it('only penalizes downside moves', () => {
        expect(sortinoRatio([0.01, 0.02, 0.03], 0)).toBe(0);
        expect(sortinoRatio([0.02, -0.01, 0.02, -0.01], 0)).toBeGreaterThan(0);
    });

    it('reports volatility, drawdown and beta for each asset', () => {
        const d = days(60);
        const bench: Series = d.map((date, i) => ({ date, close: 100 * (1 + 0.01 * Math.sin(i)) }));
        const double: Series = d.map((date, i) => ({ date, close: 100 * (1 + 0.02 * Math.sin(i)) }));
        const r = computeBacktest({
            assets: [{ series: bench, weight: 0.5, currency: 'TWD' }, { series: double, weight: 0.5, currency: 'TWD' }, { series: double.slice(-5), weight: 0, currency: 'TWD' }],
            benchmark: { series: bench, currency: 'TWD' },
            fx: {},
            riskFree: 0,
        })!;
        expect(r.assetRisk[0]!.beta).toBeCloseTo(1, 9);
        expect(r.assetRisk[1]!.beta).toBeGreaterThan(1.9);
        expect(r.assetRisk[1]!.annVol).toBeGreaterThan(r.assetRisk[0]!.annVol);
        expect(r.assetRisk[2]).toBeNull();
        expect(r.benchmarkAnnVol).toBeCloseTo(r.assetRisk[0]!.annVol, 9);
        expect(r.aligned.values).toHaveLength(3);
        expect(r.aligned.values[2][0]).toBeNull();
    });
});

describe('allocation Sankey', () => {
    const analysis = {
        AAA: { sector: 'Technology', industry: 'Semiconductors' } as StockAnalysis,
        BBB: { sector: 'Technology', industry: 'Software' } as StockAnalysis,
        CCC: { sector: 'Financial Services', industry: 'Banks' } as StockAnalysis,
        DDD: { sector: 'Financial Services', industry: 'Banks' } as StockAnalysis,
    };
    it('flows portfolio → sector → industry → holding, with bonds, cash and small holdings folded', () => {
        const s = buildAllocationSankey({
            holdings: [holding('AAA', 600), holding('BBB', 200), holding('CCC', 5), holding('DDD', 5), holding('0050', 100), holding('BOND1', 50, 'US')],
            analysis,
            bondTickers: new Set(['BOND1']),
            cash: [{ currency: 'TWD', valueTWD: 40 }, { currency: 'USD', valueTWD: 0 }],
        })!;
        expect(s.total).toBe(1000);
        const byName = (name: string) => s.nodes.find(n => n.name === name)!;
        expect(byName('科技').value).toBeCloseTo(875, 9); // 600 + 200 + 75% of 0050
        expect(byName('Semiconductors').value).toBe(600);
        expect(byName('0050').value).toBeCloseTo(100, 9); // collects every sector it was split into
        expect(byName('其他 2 檔').value).toBe(10);
        expect(byName('個別債券').value).toBe(50);
        expect(byName('現金').value).toBe(40);
        expect(s.nodes.some(n => n.name === 'USD')).toBe(false);
        // what leaves the root equals the total
        expect(s.links.filter(l => l.source === 0).reduce((t, l) => t + l.value, 0)).toBeCloseTo(1000, 9);
    });

    it('is null without anything to show', () => {
        expect(buildAllocationSankey({ holdings: [], analysis: {}, bondTickers: new Set(), cash: [] })).toBeNull();
    });
});

describe('revenue by geography', () => {
    it('normalizes fractions or percentages and drops unknown regions', () => {
        expect(normalizeRegions({ us: 60, CN: '20', Mars: 5, TW: 20 })).toEqual({ US: 0.6, CN: 0.2, TW: 0.2 });
        expect(normalizeRegions({ US: 0 })).toBeNull();
        expect(normalizeRegions([1])).toBeNull();
    });

    it('parses the model answer, fenced or not', () => {
        const text = 'Here:\n```json\n[{"ticker":"aaa","fiscalYear":2025,"regions":{"US":0.5,"EU":0.5}},{"ticker":"ZZZ","regions":{"US":1}}]\n```';
        const out = parseRevenueGeoResponse(text, ['AAA'], '2026-11-10');
        expect(out).toEqual({ AAA: { regions: { US: 0.5, EU: 0.5 }, source: 'ai', fiscalYear: '2025', updatedAt: '2026-11-10' } });
        expect(isRevenueGeoEntry(out.AAA)).toBe(true);
        expect(parseRevenueGeoResponse('no json', ['AAA'], '2026-11-10')).toEqual({});
        expect(isRevenueGeoEntry({ regions: { US: 0.5 }, source: 'ai', updatedAt: '2026-11-10' })).toBe(false);
    });

    it('weights each holding by value and reports coverage', () => {
        const entries = {
            'TW:AAA': { regions: { US: 0.5, CN: 0.5 }, source: 'ai' as const, updatedAt: '2025-01-01' },
            'TW:BBB': { regions: { TW: 1 }, source: 'manual' as const, updatedAt: '2026-01-01' },
        };
        const s = aggregateRevenueGeo([holding('AAA', 300), holding('BBB', 100), holding('CCC', 100)], entries);
        expect(s.coverage).toBeCloseTo(0.8, 9);
        expect(s.regions.map(r => [r.key, r.weight])).toEqual([['US', 0.375], ['CN', 0.375], ['TW', 0.25]]);
        expect(s.missing.map(h => h.ticker)).toEqual(['CCC']);
        expect([s.aiCount, s.manualCount]).toEqual([1, 1]);
        expect(isStaleEstimate(entries['TW:AAA'], '2026-11-10')).toBe(true);
        expect(isStaleEstimate(entries['TW:BBB'], '2028-11-10')).toBe(false);
    });
});

describe('priceOn', () => {
    const s: Series = [{ date: '2025-12-29', close: 10 }, { date: '2025-12-30', close: 11 }, { date: '2026-01-05', close: 12 }];
    it('takes the last close on or before the date', () => {
        expect(priceOn(s, '2025-12-31')).toBe(11);
        expect(priceOn(s, '2026-01-05')).toBe(12);
        expect(priceOn(s, '2025-12-01')).toBeNull();
        expect(priceOn(s, '2026-02-01')).toBeNull(); // more than 10 days stale
    });
});
