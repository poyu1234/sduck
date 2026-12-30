import { describe, it, expect } from 'vitest';
import { amountFormatter, MASK, maskedCurrency } from './privacy';

describe('amountFormatter', () => {
    it('formats normally when amounts are shown', () => {
        const f = amountFormatter(false);
        expect(f.money(1234567, 'TWD')).toBe('NT$1,234,567');
        expect(f.signedMoney(500, 'TWD')).toBe('+NT$500');
        expect(f.signedMoney(-500, 'TWD')).toBe('-NT$500');
        expect(f.qty(1234.5)).toBe((1234.5).toLocaleString(undefined, { maximumFractionDigits: 4 }));
        expect(f.axis('120k')).toBe('120k');
    });

    it('masks the number but keeps the currency symbol', () => {
        const f = amountFormatter(true);
        expect(f.money(1234567, 'TWD')).toBe(`NT$${MASK}`);
        expect(f.money(99.5, 'USD', 2)).toBe(`$${MASK}`);
        expect(f.signedMoney(-500, 'TWD')).toBe(`NT$${MASK}`); // no sign, no size
        expect(f.qty(1000)).toBe(MASK);
        expect(f.axis('120k')).toBe('');
        expect(maskedCurrency('JPY')).toBe(`¥${MASK}`);
    });
});
