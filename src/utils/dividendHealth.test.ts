import { describe, it, expect } from 'vitest';
import { assessDividendHealth, quarterlyYoY } from './dividendHealth';

const today = '2026-06-01';
const stable = { stability: 'stable' as const, years: 5, change: 0.01 };

describe('assessDividendHealth', () => {
    it('is OK for a steady payer covered by earnings', () => {
        const h = assessDividendHealth({ isEtf: false, isBond: false, stability: stable, annualDividend: 3, eps: 5, today, sector: 'Technology' });
        expect(h).toMatchObject({ state: 'OK', findings: [], payoutRatio: 0.6, sector: 'Technology', asOf: today });
    });

    it('T1: a cut needs review, a small drop is a warning', () => {
        expect(assessDividendHealth({ isEtf: true, isBond: false, stability: { stability: 'cut', years: 5, change: -0.2 }, today }).state).toBe('REVIEW');
        const small = assessDividendHealth({ isEtf: true, isBond: false, stability: { stability: 'stable', years: 5, change: -0.05 }, today });
        expect(small.state).toBe('WARN');
        expect(small.findings[0].trigger).toBe('T1');
    });

    it('T2: payout over earnings, and negative EPS', () => {
        expect(assessDividendHealth({ isEtf: false, isBond: false, stability: stable, annualDividend: 5.5, eps: 5, today }).state).toBe('WARN');
        expect(assessDividendHealth({ isEtf: false, isBond: false, stability: stable, annualDividend: 7, eps: 5, today }).state).toBe('REVIEW');
        expect(assessDividendHealth({ isEtf: false, isBond: false, stability: stable, annualDividend: 1, eps: -1, today }).state).toBe('REVIEW');
        // ETFs skip the earnings checks
        expect(assessDividendHealth({ isEtf: true, isBond: false, stability: stable, annualDividend: 7, eps: 5, today }).state).toBe('OK');
    });

    it('T5: two quarters of falling EPS without dividend growth', () => {
        const epsHistory = [
            { date: '2025-03-31', eps: 2 }, { date: '2025-06-30', eps: 2 }, { date: '2025-09-30', eps: 2 }, { date: '2025-12-31', eps: 2 },
            { date: '2026-03-31', eps: 1.5 }, { date: '2025-01-01', eps: 1 },
        ];
        expect(quarterlyYoY([...epsHistory, { date: '2024-12-31', eps: 2 }])).toHaveLength(2);
        const history = [
            { date: '2024-09-30', eps: 2 }, { date: '2024-12-31', eps: 2 }, { date: '2025-03-31', eps: 2 }, { date: '2025-06-30', eps: 2 },
            { date: '2025-09-30', eps: 1.8 }, { date: '2025-12-31', eps: 1.6 },
        ];
        const h = assessDividendHealth({ isEtf: false, isBond: false, stability: stable, epsHistory: history, today });
        expect(h.findings.map(f => f.trigger)).toEqual(['T5']);
        expect(assessDividendHealth({ isEtf: false, isBond: false, stability: { ...stable, stability: 'growing' }, epsHistory: history, today }).state).toBe('OK');
    });

    it('T6 and not-applicable cases', () => {
        expect(assessDividendHealth({ isEtf: false, isBond: false, stability: { stability: 'irregular', years: 2, change: 0 }, today }).state).toBe('WARN');
        expect(assessDividendHealth({ isEtf: false, isBond: false, today }).notApplicable).toBe(true);
        expect(assessDividendHealth({ isEtf: false, isBond: true, stability: stable, today }).notApplicable).toBe(true);
    });
});
