import { describe, it, expect } from 'vitest';
import { diffById } from './diff';

describe('diffById', () => {
    const a = { id: 'a', v: 1 };
    const b = { id: 'b', v: 2 };

    it('finds added, changed and removed rows', () => {
        const c = { id: 'c', v: 3 };
        expect(diffById([a, b], [{ id: 'a', v: 9 }, c])).toEqual({ upsert: [{ id: 'a', v: 9 }, c], delete: ['b'] });
    });

    it('ignores rows equal by reference or value', () => {
        expect(diffById([a, b], [b, { id: 'a', v: 1 }])).toEqual({ upsert: [], delete: [] });
    });
});
