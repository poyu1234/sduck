import { describe, it, expect } from 'vitest';
import { computeTechnicalSnapshot, rsi, sma } from './technical';

// Wilder's worked example (as reproduced by StockCharts)
const CLOSES = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];

describe('rsi (Wilder)', () => {
    it('seeds with the simple average of the first 14 changes', () => {
        // gains 3.34 / 14, losses 1.40 / 14 → RS 2.3857
        expect(rsi(CLOSES, 14)).toBeCloseTo(70.46, 1);
    });

    it('smooths subsequent changes instead of using a sliding window', () => {
        // next change -0.28: avgGain 0.2215, avgLoss 0.1129
        expect(rsi([...CLOSES, 46.00], 14)).toBeCloseTo(66.25, 1);
    });

    it('handles flat and one-directional series', () => {
        expect(rsi(Array(20).fill(10), 14)).toBe(50);
        expect(rsi(Array.from({ length: 20 }, (_, i) => 10 + i), 14)).toBe(100);
        expect(rsi([1, 2, 3], 14)).toBeNull();
    });
});

describe('computeTechnicalSnapshot', () => {
    const series = Array.from({ length: 80 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10),
        close: 100 + i,
    }));

    it('computes moving averages, 52-week range and trailing returns', () => {
        const t = computeTechnicalSnapshot(series)!;
        expect(t.lastClose).toBe(179);
        expect(t.sma20).toBeCloseTo(sma(series.map(d => d.close), 20)!, 9);
        expect(t.sma20).toBeCloseTo(169.5, 9);
        expect(t.high52w).toBe(179);
        expect(t.low52w).toBe(100);
        expect(t.ret1w).toBeCloseTo((179 / 172 - 1) * 100, 9);
    });

    it('returns null for too-short series', () => {
        expect(computeTechnicalSnapshot([{ date: '2026-01-01', close: 1 }])).toBeNull();
    });
});
