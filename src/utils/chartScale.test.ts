import { describe, expect, it } from 'vitest';
import { compactTWD, linePath, nearestIndex, niceTicks, timeTicks } from './chartScale';

describe('chart scales', () => {
    it('makes round ticks inside the range', () => {
        expect(niceTicks(0, 100)).toEqual([0, 25, 50, 75, 100]);
        expect(niceTicks(-0.13, 0.21)).toEqual([-0.1, 0, 0.1, 0.2]);
        expect(niceTicks(1_230_000, 1_980_000)).toEqual([1_400_000, 1_600_000, 1_800_000]);
        expect(niceTicks(5, 5)).toEqual([5]);
    });
    it('labels months, new years and short ranges', () => {
        const year = Array.from({ length: 13 }, (_, i) => `${2025 + Math.floor((i + 5) / 12)}-${String((i + 5) % 12 + 1).padStart(2, '0')}-02`);
        expect(timeTicks(year, 6).map(t => t.label)).toEqual(['7月', '9月', '11月', '2026', '3月', '5月']);
        expect(timeTicks(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], 2).map(t => t.label)).toEqual(['12/3']);
    });
    it('finds the nearest point and breaks lines at gaps', () => {
        expect([nearestIndex([0, 10, 20], 14), nearestIndex([0, 10, 20], 16), nearestIndex([0, 10, 20], 99)]).toEqual([1, 2, 2]);
        expect(linePath([0, 1, 2, 3], [5, null, 6, 7])).toBe('M0.0,5.0M2.0,6.0L3.0,7.0');
    });
    it('shortens TWD in 萬 and 億', () => {
        expect([950, 12_345, 1_234_567, -250_000_000].map(compactTWD)).toEqual(['950', '1.23萬', '123萬', '-2.5億']);
    });
});
