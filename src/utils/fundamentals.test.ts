import { describe, it, expect } from 'vitest';
import { epsStats, finmindEps, finmindIndustry, finnhubFundamentals, hasMetrics, jpFundamentals, sectorOf, twFundamentals } from './fundamentals';

describe('sectorOf', () => {
    it('maps Finnhub, TWSE and 東証 industry names to the app sectors', () => {
        expect(sectorOf('Semiconductors')).toBe('Technology');
        expect(sectorOf('半導體業')).toBe('Technology');
        expect(sectorOf('電気機器')).toBe('Technology');
        expect(sectorOf('Automobiles')).toBe('Consumer Cyclical');
        expect(sectorOf('輸送用機器')).toBe('Consumer Cyclical');
        expect(sectorOf('金融保險業')).toBe('Financial Services');
        expect(sectorOf('Banking')).toBe('Financial Services');
        expect(sectorOf('建材營造業')).toBe('Industrials');
        expect(sectorOf('航運業')).toBe('Industrials');
        expect(sectorOf('Pharmaceuticals')).toBe('Healthcare');
        expect(sectorOf('食品工業')).toBe('Consumer Defensive');
        expect(sectorOf('Media')).toBe('Communication Services');
        expect(sectorOf('油電燃氣業')).toBe('Utilities');
        expect(sectorOf('ETF')).toBeUndefined();
        expect(sectorOf(undefined)).toBeUndefined();
    });
});

const quarters = [
    ['2025-03-31', 1], ['2025-06-30', 1], ['2025-09-30', 2], ['2025-12-31', 2], ['2026-03-31', 2], ['2026-06-30', 3],
].map(([date, eps]) => ({ date: date as string, eps: eps as number }));

describe('EPS statistics', () => {
    it('sums four quarters and compares with the same quarter a year before', () => {
        expect(epsStats(quarters)).toEqual({ ttm: 9, yoy: 2 });
        expect(epsStats(quarters.slice(0, 3))).toEqual({ ttm: undefined, yoy: undefined });
    });
});

describe('Finnhub', () => {
    it('reads ratios, the quarterly EPS series and the industry', () => {
        const f = finnhubFundamentals({
            metric: { beta: 1.5, epsTTM: 8, peTTM: 22, forwardPE: 14, epsGrowthQuarterlyYoy: 120, roeTTM: 50, currentDividendYieldTTM: 0.5, dividendPerShareTTM: 0.4, bookValuePerShareQuarterly: 9 },
            series: { quarterly: { eps: [{ period: '2026-07-26', v: 2.4 }, { period: '2026-04-26', v: 2.3 }] } },
        }, { finnhubIndustry: 'Semiconductors' })!;
        expect(f).toMatchObject({ beta: 1.5, peTrailing: 22, peForward: 14, epsGrowth: 1.2, roe: 0.5, dividendYield: 0.005, sector: 'Technology', industry: 'Semiconductors' });
        expect(f.earningsHistory).toEqual([{ date: '2026-04-26', eps: 2.3 }, { date: '2026-07-26', eps: 2.4 }]);
        expect(finnhubFundamentals({ metric: {} })).toBeNull();
        expect(finnhubFundamentals(null)).toBeNull();
    });
});

describe('Taiwan', () => {
    it('reads FinMind rows', () => {
        const json = { data: [{ date: '2026-06-30', type: 'EPS', value: 3 }, { date: '2026-06-30', type: 'Revenue', value: 99 }, { date: '2026-03-31', type: 'EPS', value: 2 }] };
        expect(finmindEps(json)).toEqual([{ date: '2026-03-31', eps: 2 }, { date: '2026-06-30', eps: 3 }]);
        expect(finmindEps({ msg: 'limit' })).toEqual([]);
        const info = { data: [{ stock_id: '1111', industry_category: '電子工業' }, { stock_id: '1111', industry_category: '半導體業' }, { stock_id: '2222', industry_category: '航運業' }] };
        expect(finmindIndustry(info, '1111')).toBe('半導體業');
        expect(finmindIndustry(info, '3333')).toBeUndefined();
    });

    it('combines official ratios with the EPS history', () => {
        const f = twFundamentals({ ratios: { pe: 20, yieldPct: 2, pb: 4 }, price: 200, eps: quarters, industry: '半導體業' })!;
        expect(f.trailingEps).toBe(9);
        expect(f.peTrailing).toBe(20);
        expect(f.bookValue).toBe(50);
        expect(f.roe).toBeCloseTo(0.18, 9);
        expect(f.dividendRate).toBe(4);
        expect(f.epsGrowth).toBe(2);
        expect(f.sector).toBe('Technology');
        // no ratio table row: P/E from the EPS history
        expect(twFundamentals({ price: 180, eps: quarters })!.peTrailing).toBe(20);
        expect(twFundamentals({ eps: [] })).toBeNull();
        expect(hasMetrics(twFundamentals({ eps: [], industry: 'ETF' }))).toBe(false);
    });
});

describe('Japan', () => {
    it('uses the forecast figures of the quote page', () => {
        const f = jpFundamentals({ per: 11.5, eps: 300, pbr: 1.07, bps: 3000, dividendYield: 2.93, dps: 100, industry: '輸送用機器' })!;
        expect(f).toMatchObject({ peForward: 11.5, forwardEps: 300, bookValue: 3000, roe: 0.1, dividendRate: 100, sector: 'Consumer Cyclical' });
        expect(f.dividendYield).toBeCloseTo(0.0293, 9);
        expect(jpFundamentals({ industry: 'ETF' })).toMatchObject({ industry: 'ETF', sector: undefined });
        expect(jpFundamentals({})).toBeNull();
    });
});
