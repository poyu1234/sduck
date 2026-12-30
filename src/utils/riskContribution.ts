import { weeklyCloses } from './correlation';

// ------------------------------------------------------------
// Whose volatility it is: each holding's share of the portfolio's risk
// (w·Σw ÷ σ²), next to its share of the money. A 10% position that moves
// twice as much as the rest, and with it, carries far more than 10%.
// ------------------------------------------------------------

export interface RiskContribution {
    rows: { ticker: string; weight: number; share: number }[];
    /** annualized, from weekly returns */
    vol: number;
    /** weighted average of the holdings' own volatility ÷ the portfolio's: how much spreading helps (1 = not at all) */
    diversification: number;
}

const MIN_WEEKS = 20;

/** `values[k]` is ticker k's TWD value on each of `dates`; weights are renormalized over the tickers with enough history. */
export function riskContribution(tickers: string[], weights: number[], dates: string[], values: (number | null)[][]): RiskContribution | null {
    const { closes } = weeklyCloses(dates, values);
    const returns = closes.map(c => c.map((v, i) => (i > 0 && v !== null && c[i - 1] !== null ? v / c[i - 1]! - 1 : null)));
    const usable = tickers.map((_, i) => i).filter(i => weights[i] > 0 && returns[i].filter(r => r !== null).length >= MIN_WEEKS);
    if (usable.length < 2) return null;
    const total = usable.reduce((s, i) => s + weights[i], 0);
    const w = usable.map(i => weights[i] / total);

    const cov = (a: (number | null)[], b: (number | null)[]) => {
        let n = 0, sa = 0, sb = 0, sab = 0;
        for (let i = 0; i < a.length; i++) {
            const x = a[i], y = b[i];
            if (x === null || y === null) continue;
            n++; sa += x; sb += y; sab += x * y;
        }
        return n > 1 ? (sab - (sa * sb) / n) / (n - 1) : 0;
    };
    const sigma = usable.map(i => usable.map(j => cov(returns[i], returns[j])));
    const marginal = sigma.map(row => row.reduce((s, c, j) => s + c * w[j], 0));
    const variance = marginal.reduce((s, m, i) => s + m * w[i], 0);
    if (!(variance > 0)) return null;
    const vol = Math.sqrt(variance);
    return {
        rows: usable.map((i, k) => ({ ticker: tickers[i], weight: w[k], share: (w[k] * marginal[k]) / variance })).sort((a, b) => b.share - a.share),
        vol: vol * Math.sqrt(52),
        diversification: w.reduce((s, x, k) => s + x * Math.sqrt(sigma[k][k]), 0) / vol,
    };
}
