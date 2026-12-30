import { describe, it, expect } from 'vitest';
import { filterPersistableCache } from './cachePersist';

describe('filterPersistableCache', () => {
    it('keeps small per-symbol entries and drops bulky ones', () => {
        const out = filterPersistableCache([
            ['price:2330:TW', { data: 1000, timestamp: 1 }],
            ['fx_hist:TWD=X:2026-01-02', { data: 31.5, timestamp: 1 }],
            ['series:2330.TW:1y', { data: [1, 2, 3], timestamp: 1 }],
            ['twse:listing', { data: { '2330': '台積電' }, timestamp: 1 }],
        ]);
        expect(Object.keys(out).sort()).toEqual(['fx_hist:TWD=X:2026-01-02', 'price:2330:TW']);
    });

    it('prefers newer entries when over the size cap', () => {
        const big = 'x'.repeat(100);
        const out = filterPersistableCache([
            ['news:US:OLD', { data: big, timestamp: 1 }],
            ['news:US:NEW', { data: big, timestamp: 2 }],
        ], 200);
        expect(Object.keys(out)).toEqual(['news:US:NEW']);
    });
});
