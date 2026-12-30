import { describe, it, expect } from 'vitest';
import { classifyRegime, computeRegime } from './marketRegime';

const series = (closes: number[]) => closes.map((close, i) => {
    const d = new Date(Date.UTC(2025, 0, 1 + i));
    return { date: d.toISOString().slice(0, 10), close };
});
const ramp = (n: number, from: number, step: number) => Array.from({ length: n }, (_, i) => from + i * step);

describe('market regime', () => {
    it('classifies by trend and drawdown', () => {
        expect(classifyRegime({ close: 110, ma50: 105, ma200: 100, slope200: 0.02, drawdown: -0.01 })).toBe('bull');
        expect(classifyRegime({ close: 104, ma50: 106, ma200: 100, slope200: 0.01, drawdown: -0.04 })).toBe('range');
        expect(classifyRegime({ close: 98, ma50: 104, ma200: 100, slope200: 0.01, drawdown: -0.08 })).toBe('correction');
        expect(classifyRegime({ close: 108, ma50: 112, ma200: 100, slope200: 0.01, drawdown: -0.12 })).toBe('correction');
        expect(classifyRegime({ close: 95, ma50: 98, ma200: 100, slope200: -0.01, drawdown: -0.1 })).toBe('bear');
        expect(classifyRegime({ close: 101, ma50: 120, ma200: 100, slope200: 0.03, drawdown: -0.22 })).toBe('bear');
    });

    it('needs enough history and reads a steady uptrend as bull', () => {
        expect(computeRegime('^TWII', series(ramp(100, 100, 1)), '2026-01-01')).toBeNull();
        const up = computeRegime('^TWII', series(ramp(300, 100, 1)), '2026-01-01')!;
        expect(up.state).toBe('bull');
        expect(up.ceiling).toBe(1);
        expect(up.drawdown).toBe(0);
        expect(up.ma50).toBeCloseTo(374.5);
        expect(up.slope200).toBeGreaterThan(0);
        expect(up.vol20).toBeGreaterThan(0);
    });

    it('reads a long decline as bear', () => {
        const down = computeRegime('^GSPC', series(ramp(300, 400, -1)), '2026-01-01')!;
        expect(down.state).toBe('bear');
        expect(down.ceiling).toBe(0.4);
    });
});
