// ------------------------------------------------------------
// Client-side technical indicators computed from daily closes.
// The raw price series never leaves the browser — only this
// compact snapshot is embedded in AI prompts (token saving).
// ------------------------------------------------------------

export interface TechnicalSnapshot {
    lastDate: string;
    lastClose: number;
    sma20: number | null;
    sma60: number | null;
    rsi14: number | null;
    high52w: number;
    low52w: number;
    pctFromHigh52w: number; // negative = below the 52w high
    ret1w: number | null;   // percent
    ret1m: number | null;
    ret3m: number | null;
    annVol20d: number | null; // annualized stdev of daily returns, percent
}

export const sma = (closes: number[], n: number): number | null => {
    if (closes.length < n) return null;
    const win = closes.slice(-n);
    return win.reduce((s, c) => s + c, 0) / n;
};

/** Wilder's RSI: seeded with a simple average of the first `n` changes,
 *  then smoothed over the whole series — the variant charting platforms
 *  show, unlike a plain average of the last `n` changes. */
export const rsi = (closes: number[], n: number): number | null => {
    if (closes.length < n + 1) return null;
    let avgGain = 0, avgLoss = 0;
    for (let i = 1; i <= n; i++) {
        const diff = closes[i] - closes[i - 1];
        if (diff >= 0) avgGain += diff; else avgLoss -= diff;
    }
    avgGain /= n;
    avgLoss /= n;
    for (let i = n + 1; i < closes.length; i++) {
        const diff = closes[i] - closes[i - 1];
        avgGain = (avgGain * (n - 1) + Math.max(diff, 0)) / n;
        avgLoss = (avgLoss * (n - 1) + Math.max(-diff, 0)) / n;
    }
    if (avgGain + avgLoss === 0) return 50;
    if (avgLoss === 0) return 100;
    return 100 - 100 / (1 + avgGain / avgLoss);
};

/** YYYY-MM-DD shifted by whole days (UTC arithmetic on a date-only value). */
const shiftDate = (date: string, days: number): string =>
    new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86400 * 1000).toISOString().split('T')[0];

// Return over the last `days` calendar days, in percent
const retOver = (series: { date: string; close: number }[], days: number): number | null => {
    const last = series[series.length - 1];
    const cutoff = shiftDate(last.date, -days);
    const base = series.find(d => d.date >= cutoff);
    if (!base || base === last || base.close <= 0) return null;
    return (last.close / base.close - 1) * 100;
};

export function computeTechnicalSnapshot(series: { date: string; close: number }[]): TechnicalSnapshot | null {
    const clean = series.filter(d => Number.isFinite(d.close) && d.close > 0);
    if (clean.length < 2) return null;

    const last = clean[clean.length - 1];
    const cutoff52w = shiftDate(last.date, -370);
    const oneYear = clean.filter(d => d.date >= cutoff52w);
    const closes = oneYear.map(d => d.close);

    const high52w = Math.max(...closes);
    const low52w = Math.min(...closes);

    let annVol20d: number | null = null;
    if (closes.length >= 21) {
        const win = closes.slice(-21);
        const rets = win.slice(1).map((c, i) => c / win[i] - 1);
        const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
        const variance = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / rets.length;
        annVol20d = Math.sqrt(variance) * Math.sqrt(252) * 100;
    }

    return {
        lastDate: last.date,
        lastClose: last.close,
        sma20: sma(closes, 20),
        sma60: sma(closes, 60),
        rsi14: rsi(closes, 14),
        high52w,
        low52w,
        pctFromHigh52w: (last.close / high52w - 1) * 100,
        ret1w: retOver(oneYear, 7),
        ret1m: retOver(oneYear, 30),
        ret3m: retOver(oneYear, 91),
        annVol20d,
    };
}
