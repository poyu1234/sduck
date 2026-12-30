import { describe, it, expect } from 'vitest';
import { calculateXIRR, calculateMaxDrawdown, calculateSharpeRatio, calculateBeta, calculateCAGR } from './finance';

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('calculateXIRR', () => {
    it('solves a one-year 10% gain', () => {
        const r = calculateXIRR([{ amount: -1000, date: d('2025-01-01') }, { amount: 1100, date: d('2026-01-01') }]);
        expect(r).toBeCloseTo(0.1, 6);
    });

    it('handles multiple contributions', () => {
        // -1000 on day 0, -1000 at 0.5y, +2200 at 1y
        const flows = [
            { amount: -1000, date: d('2025-01-01') },
            { amount: -1000, date: new Date(d('2025-01-01').getTime() + 182.5 * 86400000) },
            { amount: 2200, date: d('2026-01-01') },
        ];
        const r = calculateXIRR(flows)!;
        const npv = flows.reduce((s, f) => s + f.amount / Math.pow(1 + r, (f.date.getTime() - flows[0].date.getTime()) / (365 * 86400000)), 0);
        expect(Math.abs(npv)).toBeLessThan(1e-4);
        expect(r).toBeGreaterThan(0.1);
        expect(r).toBeLessThan(0.15);
    });

    it('falls back to bisection when Newton diverges', () => {
        // +60% in 30 days annualizes to ~30x; Newton from 0.1 struggles there
        const r = calculateXIRR([{ amount: -100, date: d('2026-01-01') }, { amount: 160, date: d('2026-01-31') }]);
        expect(r).not.toBeNull();
        const years = 30 / 365;
        expect(-100 + 160 / Math.pow(1 + r!, years)).toBeCloseTo(0, 3);
    });

    it('returns null without both signs', () => {
        expect(calculateXIRR([{ amount: -1, date: d('2025-01-01') }, { amount: -1, date: d('2026-01-01') }])).toBeNull();
        expect(calculateXIRR([{ amount: -1, date: d('2025-01-01') }])).toBeNull();
    });
});

describe('risk helpers', () => {
    it('measures max drawdown as a positive fraction', () => {
        expect(calculateMaxDrawdown([1, 1.2, 0.9, 1.1, 0.6, 1.3])).toBeCloseTo(0.5, 9);
        expect(calculateMaxDrawdown([1, 2, 3])).toBe(0);
    });

    it('computes beta of a scaled series as the scale factor', () => {
        const market = [0.01, -0.02, 0.015, 0.005, -0.01];
        expect(calculateBeta(market.map(r => r * 1.5), market)).toBeCloseTo(1.5, 9);
        expect(calculateBeta([1], [1, 2])).toBe(0);
    });

    it('returns 0 Sharpe for constant returns and is positive for steady gains with noise', () => {
        expect(calculateSharpeRatio([0.001, 0.001, 0.001])).toBe(0);
        expect(calculateSharpeRatio([0.004, 0.002, 0.005, 0.001, 0.003], 0)).toBeGreaterThan(0);
    });

    it('computes CAGR', () => {
        expect(calculateCAGR(100, 121, 2)).toBeCloseTo(0.1, 9);
        expect(calculateCAGR(0, 121, 2)).toBeNull();
    });
});
