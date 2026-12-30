import { describe, expect, it } from 'vitest';
import { currentAsTargets, rebalance, type RebalancePosition } from './rebalance';
import { crashBeta, recoveryNeeded, SCENARIOS, stressTest } from './stressTest';
import { DEFAULT_PROJECTION } from '../types/strategy';
import { project } from './projection';
import { riskContribution } from './riskContribution';

const pos = (market: 'TW' | 'US' | 'JP', ticker: string, valueTWD: number, price = 10, rate = 1): RebalancePosition => ({ key: `${market}:${ticker}`, market, ticker, valueTWD, price, rate });

describe('rebalance', () => {
    const positions = [pos('TW', '0050', 60_000), pos('US', 'ZZZ', 20_000, 10, 30)];
    const plan = { positions, cashTWD: 20_000, band: 0.03, includeCash: true };

    it('trades both ways to the targets in whole shares', () => {
        const r = rebalance({ ...plan, targets: { 'TW:0050': 0.5, 'US:ZZZ': 0.4 }, mode: 'full' });
        expect(r.rows.map(x => [x.shares, x.tradeTWD])).toEqual([[-1000, -10_000], [66, 19_800]]);
        expect(r.cash.target).toBeCloseTo(0.1, 9);
        expect(r.cash.weightAfter).toBeCloseTo(0.102, 9);
        expect(r.driftBefore).toBeCloseTo(0.2, 9);
        expect(r.driftAfter).toBeLessThan(0.003);
        expect(r.costTWD).toBeCloseTo(10_000 * (0.001425 + 0.001), 6); // TW ETF sell only
    });
    it('leaves positions inside the band alone', () => {
        const r = rebalance({ ...plan, targets: { 'TW:0050': 0.58, 'US:ZZZ': 0.22 }, mode: 'full' });
        expect(r.rows.every(x => x.tradeTWD === 0 && !x.outOfBand)).toBe(true);
    });
    it('puts new money where it is short and sells nothing', () => {
        const r = rebalance({ ...plan, positions: [pos('TW', '0050', 60_000), pos('TW', 'AAA', 20_000), pos('TW', 'BBB', 0)], cashTWD: 0, targets: { 'TW:0050': 0.4, 'TW:AAA': 0.4, 'TW:BBB': 0.2 }, mode: 'buy', newMoneyTWD: 20_000 });
        // Short by 20,000 and 20,000 of a 100,000 base; half each
        expect(r.rows.map(x => x.tradeTWD)).toEqual([0, 10_000, 10_000]);
        expect(r.sellTWD).toBe(0);
        expect(r.buyTWD).toBeLessThanOrEqual(20_000);
    });
    it('scales targets to 100% when cash is left out, and handles an unknown price', () => {
        const r = rebalance({ positions: [pos('TW', 'AAA', 50, 0), pos('TW', 'BBB', 50)], cashTWD: 900, targets: { 'TW:AAA': 0.2, 'TW:BBB': 0.2 }, band: 0.01, includeCash: false, mode: 'full' });
        expect(r.rows.map(x => x.target)).toEqual([0.5, 0.5]);
        expect(r.baseTWD).toBe(100);
        expect(r.rows[0].shares).toBeNull();
    });
    it('offers current weights that never add up to more than 100%', () => {
        const t = currentAsTargets([pos('TW', 'A', 1), pos('TW', 'B', 1), pos('TW', 'C', 1)], 0);
        expect(Object.values(t)).toEqual([0.333, 0.333, 0.333]);
        expect(currentAsTargets([], 0)).toEqual({});
    });
});

describe('stress test', () => {
    const shock = { TW: -0.5, US: -0.4, JP: 0, USD: 0.1, JPY: 0 };
    it('applies beta, then the currency, and moves foreign cash', () => {
        const r = stressTest([
            { key: 'TW:A', ticker: 'A', market: 'TW', valueTWD: 1000, beta: 1 },
            { key: 'US:B', ticker: 'B', market: 'US', valueTWD: 1000, beta: null },
            { key: 'US:C', ticker: 'C', market: 'US', valueTWD: 1000, beta: null, isBond: true },
        ], { TWD: 500, USD: 500, JPY: 0 }, shock);
        expect(Object.fromEntries(r.rows.map(x => [x.ticker, Number(x.change.toFixed(4))]))).toEqual({ A: -0.5, B: -0.34, C: 0.1 });
        expect(r.changeTWD).toBeCloseTo(-500 - 340 + 100 + 50, 6);
        expect(r.assumed).toEqual(['B']);
        expect(r.rows[0].ticker).toBe('A');
    });
    it('pulls Beta toward 1, so a negative one still falls in a crash', () => {
        expect(crashBeta(null)).toBe(1);
        expect(crashBeta(1)).toBeCloseTo(1, 9);
        expect(crashBeta(-0.2)).toBeGreaterThan(0);
        expect(crashBeta(2)).toBeCloseTo(1.67, 9);
    });
    it('never loses more than everything', () => {
        const r = stressTest([{ key: 'TW:A', ticker: 'A', market: 'TW', valueTWD: 1000, beta: 3 }], { TWD: 0, USD: 0, JPY: 0 }, SCENARIOS[0].shock);
        expect(r.afterTWD).toBeCloseTo(50, 6);
        expect(recoveryNeeded(-0.5)).toBeCloseTo(1, 9);
        expect(recoveryNeeded(0.1)).toBe(0);
    });
});

describe('projection', () => {
    it('without volatility grows exactly at the real return', () => {
        const r = project(100, { ...DEFAULT_PROJECTION, years: 10, monthlyTWD: 0, annualReturn: 0.05, inflation: 0.05, volatility: 0 }, 10);
        expect(r.p50.at(-1)).toBeCloseTo(100, 6);
        const g = project(100, { ...DEFAULT_PROJECTION, years: 10, monthlyTWD: 0, annualReturn: 0.05, inflation: 0, volatility: 0, goalTWD: 120 }, 10);
        expect(g.p10.at(-1)).toBeCloseTo(100 * 1.05 ** 10, 6);
        expect(g.goalYear).toBe(3.75); // 1.05^3.74 = 1.2
        expect([g.goalChance, g.lossChance]).toEqual([1, 0]);
    });
    it('is repeatable, ordered, and keeps the middle future at the stated return', () => {
        const s = { ...DEFAULT_PROJECTION, years: 20, monthlyTWD: 0, inflation: 0, goalTWD: 300 };
        const a = project(100, s, 4000);
        expect(project(100, s, 4000).p50).toEqual(a.p50);
        expect(a.p50.at(-1)! / (100 * 1.06 ** 20)).toBeCloseTo(1, 1);
        expect(a.p10.at(-1)!).toBeLessThan(a.p50.at(-1)!);
        expect(a.p90.at(-1)!).toBeGreaterThan(a.p50.at(-1)!);
        expect(a.goalChance!).toBeGreaterThan(0.4);
        expect(a.goalChance!).toBeLessThan(0.65);
    });
    it('counts what was paid in', () => {
        const r = project(1000, { ...DEFAULT_PROJECTION, years: 1, monthlyTWD: 10 }, 10);
        expect(r.years).toEqual([0, 0.25, 0.5, 0.75, 1]);
        expect(r.paidIn).toEqual([1000, 1030, 1060, 1090, 1120]);
        expect(r.goalChance).toBeNull();
    });
});

describe('risk contribution', () => {
    const dates = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 0, 2 + i * 7)).toISOString().slice(0, 10));
    const path = (r: (i: number) => number) => dates.reduce<number[]>((s, _, i) => [...s, i === 0 ? 100 : s[i - 1] * (1 + r(i))], []);
    it('splits the variance and adds up to 100%', () => {
        const wave = (i: number) => (i % 2 ? 0.02 : -0.02);
        const r = riskContribution(['CALM', 'WILD'], [0.5, 0.5], dates, [path(wave), path(i => 3 * wave(i))])!;
        expect(r.rows.map(x => x.ticker)).toEqual(['WILD', 'CALM']);
        expect(r.rows[0].share).toBeCloseTo(0.75, 6);
        expect(r.rows.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1, 9);
        expect(r.diversification).toBeCloseTo(1, 6); // they move together
    });
    it('sees diversification and leaves out short histories', () => {
        const a = path(i => (i % 2 ? 0.02 : -0.02)), b = path(i => (i % 4 < 2 ? 0.02 : -0.02));
        const r = riskContribution(['A', 'B', 'NEW'], [0.4, 0.4, 0.2], dates, [a, b, dates.map((_, i) => (i > 25 ? 100 : null))])!;
        expect(r.rows).toHaveLength(2);
        expect(r.rows[0].weight).toBeCloseTo(0.5, 9);
        expect(r.diversification).toBeGreaterThan(1.3);
        expect(riskContribution(['A'], [1], dates, [a])).toBeNull();
    });
});
