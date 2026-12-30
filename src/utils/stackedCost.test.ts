import { describe, expect, it } from 'vitest';
import { foldStackedCost } from './analytics';

describe('foldStackedCost', () => {
    const data: Record<string, string | number>[] = [
        { date: '2026-01-05', A: 100 },
        { date: '2026-02-05', A: 100, B: 50, C: 10, D: 5, CASH: 30 },
    ];
    it('folds the small ones, fills gaps with 0 and runs to today', () => {
        const { rows, keys } = foldStackedCost(data, '2026-03-01', 2);
        expect(keys).toEqual(['A', 'B', 'OTHER', 'CASH']);
        expect(rows).toHaveLength(3);
        expect(rows[0]).toMatchObject({ A: 100, B: 0, OTHER: 0, CASH: 0 });
        expect(rows[2]).toEqual({ t: Date.parse('2026-03-01'), A: 100, B: 50, OTHER: 15, CASH: 30 });
    });
    it('keeps a single leftover by name instead of calling it 其他', () => {
        expect(foldStackedCost(data, '2026-02-05', 3).keys).toEqual(['A', 'B', 'C', 'D', 'CASH']);
        expect(foldStackedCost(data, '2026-02-05', 3).rows).toHaveLength(2);
    });
    it('is empty without trades', () => {
        expect(foldStackedCost([], '2026-02-05')).toEqual({ rows: [], keys: [] });
    });
});
