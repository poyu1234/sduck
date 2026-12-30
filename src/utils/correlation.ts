// Pairwise correlation of holdings' weekly returns.
// Weekly (last close of each ISO week) rather than daily: TW, JP and US
// markets close hours apart, so daily returns of different markets are
// shifted by a day and understate how much they move together.

export interface CorrelationResult {
    tickers: string[];
    /** symmetric, 1 on the diagonal; null where fewer than `minWeeks` overlap */
    matrix: (number | null)[][];
    /** pairs sorted from most to least correlated */
    pairs: { a: string; b: string; value: number; weeks: number }[];
}

const DAY_MS = 86400000;
/** Monday-based week number, so a week's last close is its Friday (or the last trading day). */
const weekOf = (date: string) => Math.floor((Date.parse(`${date}T00:00:00Z`) / DAY_MS + 3) / 7);

/** Last known value per week, for each series; null for weeks a series has no value. */
export function weeklyCloses(dates: string[], values: (number | null)[][]): { weeks: number[]; closes: (number | null)[][] } {
    const weekIndex = new Map<number, number>();
    const weeks: number[] = [];
    dates.forEach(d => {
        const w = weekOf(d);
        if (!weekIndex.has(w)) { weekIndex.set(w, weeks.length); weeks.push(w); }
    });
    const closes = values.map(series => {
        const out: (number | null)[] = weeks.map(() => null);
        series.forEach((v, i) => {
            if (v === null || !Number.isFinite(v) || v <= 0) return;
            out[weekIndex.get(weekOf(dates[i]))!] = v;
        });
        return out;
    });
    return { weeks, closes };
}

function pearson(x: number[], y: number[]): number | null {
    const n = x.length;
    if (n === 0) return null;
    const mx = x.reduce((s, v) => s + v, 0) / n;
    const my = y.reduce((s, v) => s + v, 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) {
        sxy += (x[i] - mx) * (y[i] - my);
        sxx += (x[i] - mx) ** 2;
        syy += (y[i] - my) ** 2;
    }
    return sxx === 0 || syy === 0 ? null : sxy / Math.sqrt(sxx * syy);
}

/**
 * Correlation matrix of weekly returns. `values[k]` is ticker k's value on
 * each of `dates` (null where it has none — before listing, gaps).
 */
export function correlationMatrix(tickers: string[], dates: string[], values: (number | null)[][], minWeeks = 20): CorrelationResult {
    const { closes } = weeklyCloses(dates, values);
    const returns = closes.map(c => c.map((v, i) => (i > 0 && v !== null && c[i - 1] !== null ? v / c[i - 1]! - 1 : null)));
    const matrix: (number | null)[][] = tickers.map(() => tickers.map(() => null));
    const pairs: CorrelationResult['pairs'] = [];
    for (let a = 0; a < tickers.length; a++) {
        matrix[a][a] = 1;
        for (let b = a + 1; b < tickers.length; b++) {
            const x: number[] = [];
            const y: number[] = [];
            returns[a].forEach((r, i) => {
                const s = returns[b][i];
                if (r !== null && s !== null) { x.push(r); y.push(s); }
            });
            const value = x.length >= minWeeks ? pearson(x, y) : null;
            matrix[a][b] = matrix[b][a] = value;
            if (value !== null) pairs.push({ a: tickers[a], b: tickers[b], value, weeks: x.length });
        }
    }
    pairs.sort((p, q) => q.value - p.value);
    return { tickers, matrix, pairs };
}
