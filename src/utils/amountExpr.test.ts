import { describe, it, expect } from 'vitest';
import { amountText, evaluateAmount, isExpression } from './amountExpr';

describe('evaluateAmount', () => {
    it('follows precedence, brackets and signs', () => {
        expect(evaluateAmount('120+85*2')).toBe(290);
        expect(evaluateAmount('(300+60)/4')).toBe(90);
        expect(evaluateAmount('100-20-30')).toBe(50);
        expect(evaluateAmount('100/5/2')).toBe(10);
        expect(evaluateAmount('-500+200')).toBe(-300);
        expect(evaluateAmount('10*-2')).toBe(-20);
        expect(evaluateAmount('0.1+0.2')).toBe(0.3);
    });

    it('reads what people and Chinese input methods type', () => {
        expect(evaluateAmount('１２０＋８５')).toBe(205);
        expect(evaluateAmount('120 × 3 ÷ 2')).toBe(180);
        expect(evaluateAmount('（100−20）*2')).toBe(160);
        expect(evaluateAmount('1,200+12,345,678')).toBe(12346878);
        expect(evaluateAmount('=50+5')).toBe(55);
        expect(evaluateAmount('.5')).toBe(0.5);
        expect(evaluateAmount('12.')).toBe(12);
    });

    it('ignores what is still open at the end', () => {
        expect(evaluateAmount('90+')).toBe(90);
        expect(evaluateAmount('(90+5')).toBe(95);
        expect(evaluateAmount('90*(')).toBe(90);
    });

    it('has no value for anything else', () => {
        for (const bad of ['', '-', '()', '5/0', '0/0', '5*/3', '1.2.3', '12abc', '3)', '2(3)', '1,23', '1e3', 'alert(1)']) {
            expect(evaluateAmount(bad), bad).toBeNull();
        }
    });
});

describe('amount fields', () => {
    it('tells an expression from a signed number', () => {
        expect(['120', '-120', '+5', '1,200', '-', ''].some(isExpression)).toBe(false);
        expect(['1+', '-1-1', '2×3', '(5)'].every(isExpression)).toBe(true);
    });

    it('rounds results to the currency, never a number typed as is', () => {
        expect(amountText('100/3', 0)).toBe('33');
        expect(amountText('100/3', 2)).toBe('33.33');
        expect(amountText('299*0.85', 0)).toBe('254');
        expect(amountText('12.5', 0)).toBe('12.5');
        expect(amountText('5/0', 0)).toBe('');
        expect(amountText('', 0)).toBe('');
    });
});
