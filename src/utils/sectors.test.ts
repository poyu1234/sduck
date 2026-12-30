import { describe, it, expect } from 'vitest';
import { computeSectorRows } from './sectors';
import type { Holding, StockAnalysis } from '../types';

const holding = (ticker: string, marketValueTWD: number): Holding => ({
    market: 'TW', ticker, quantity: 1, averageCost: 0, totalCost: 0, currentPrice: 0, marketValue: marketValueTWD,
    unrealizedPL: 0, unrealizedPLPercent: 0, totalCostTWD: 0, marketValueTWD, unrealizedPLTWD: 0,
    pricePLTWD: 0, fxPLTWD: 0, weight: 0,
});

describe('computeSectorRows', () => {
    it('looks through ETFs and classifies bonds as their own asset class', () => {
        const analysis = { '2330': { sector: 'Technology' } as StockAnalysis };
        const { rows, assetClasses, hasEtfLookThrough } = computeSectorRows(
            [holding('2330', 50), holding('00679B', 50)],
            analysis
        );
        expect(hasEtfLookThrough).toBe(true);
        expect(rows.find(r => r.category === 'Technology')?.percent).toBeCloseTo(50, 9);
        expect(rows.find(r => r.category === 'Bonds')?.percent).toBeCloseTo(50, 9);
        expect(assetClasses).toEqual([{ cls: '股票', percent: 50 }, { cls: '債券', percent: 50 }]);
    });

    it('splits a broad ETF across sectors by its breakdown weights', () => {
        const { rows } = computeSectorRows([holding('0050', 100)], {});
        expect(rows[0].category).toBe('Technology');
        expect(rows[0].percent).toBeCloseTo(75, 9);
        expect(rows.reduce((s, r) => s + r.percent, 0)).toBeCloseTo(100, 9);
    });
});
