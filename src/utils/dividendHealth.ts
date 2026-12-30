import type { HealthFinding, HealthState, HoldingHealthEntry } from '../types/strategy';
import type { Stability } from './dividendAnalysis';

// ------------------------------------------------------------
// 存股健檢 (adapted from kanchi-dividend-review-monitor's T1–T6 trigger
// matrix). Each holding becomes OK / WARN / REVIEW — the highest severity
// of its findings — and nothing is ever sold automatically.
//   T1 dividend cut          REVIEW (≥ 10% lower) / WARN (> 1% lower)
//   T2 payout over earnings  WARN (> 100% of EPS) / REVIEW (> 120%, or EPS ≤ 0)
//   T5 structural decline    WARN: two quarters of falling EPS, dividend not growing
//   T6 irregular payer       WARN
// T3 (credit stress) and T4 (governance / 8-K filings) have no source for
// TW and JP, so they are left out; ETFs only get T1 and T6.
// ------------------------------------------------------------

export interface HealthInput {
    isEtf: boolean;
    isBond: boolean;
    stability?: { stability: Stability; years: number; change: number | null };
    /** Annual dividend per share, market currency */
    annualDividend?: number | null;
    /** Trailing (or, for JP, forecast) EPS per share, market currency */
    eps?: number | null;
    /** Quarterly EPS, any order */
    epsHistory?: { date: string; eps: number }[];
    sector?: string;
    today: string;
}

const RANK: Record<HealthState, number> = { OK: 0, WARN: 1, REVIEW: 2 };
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** YoY change of each of the latest `n` quarters (same quarter a year before must be positive). */
export function quarterlyYoY(history: { date: string; eps: number }[], n = 2): number[] {
    const h = [...history].sort((a, b) => a.date.localeCompare(b.date));
    const out: number[] = [];
    for (let i = h.length - 1; i >= 4 && out.length < n; i--) {
        if (h[i - 4].eps > 0) out.push(h[i].eps / h[i - 4].eps - 1);
        else break;
    }
    return out;
}

export function assessDividendHealth(input: HealthInput): HoldingHealthEntry {
    const base = { asOf: input.today, ...(input.sector ? { sector: input.sector } : {}) };
    if (input.isBond) return { state: 'OK', findings: [], notApplicable: true, ...base };
    const s = input.stability;
    const hasDividends = (s && s.stability !== 'insufficient') || (input.annualDividend ?? 0) > 0;
    if (!hasDividends) return { state: 'OK', findings: [], notApplicable: true, ...base, ...(s ? { stability: s.stability } : {}) };

    const findings: HealthFinding[] = [];
    // T1
    if (s && s.change !== null) {
        if (s.stability === 'cut') findings.push({ trigger: 'T1', level: 'REVIEW', message: `去年每股配息比前一年少 ${pct(-s.change)}` });
        else if (s.change < -0.01) findings.push({ trigger: 'T1', level: 'WARN', message: `去年每股配息比前一年少 ${pct(-s.change)}` });
    }
    // T6
    if (s?.stability === 'irregular') findings.push({ trigger: 'T6', level: 'WARN', message: '配息不定期，或最近一年沒有配息' });

    let payoutRatio: number | undefined;
    if (!input.isEtf) {
        // T2
        const div = input.annualDividend ?? 0;
        if (div > 0 && input.eps !== undefined && input.eps !== null) {
            if (input.eps <= 0) {
                findings.push({ trigger: 'T2', level: 'REVIEW', message: 'EPS 是負的，配息不是從獲利來' });
            } else {
                payoutRatio = div / input.eps;
                if (payoutRatio > 1.2) findings.push({ trigger: 'T2', level: 'REVIEW', message: `配息率 ${pct(payoutRatio)}，遠超過獲利` });
                else if (payoutRatio > 1) findings.push({ trigger: 'T2', level: 'WARN', message: `配息率 ${pct(payoutRatio)}，超過獲利` });
            }
        }
        // T5
        const yoy = quarterlyYoY(input.epsHistory ?? []);
        if (yoy.length === 2 && yoy.every(x => x < 0) && s?.stability !== 'growing') {
            findings.push({ trigger: 'T5', level: 'WARN', message: `連續兩季 EPS 年減（${yoy.map(pct).reverse().join('、')}），配息沒有成長` });
        }
    }

    const state = findings.reduce<HealthState>((worst, f) => (RANK[f.level] > RANK[worst] ? f.level : worst), 'OK');
    return {
        state,
        findings,
        ...base,
        ...(payoutRatio !== undefined ? { payoutRatio } : {}),
        ...(s ? { stability: s.stability } : {}),
    };
}
