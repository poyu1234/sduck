import type { Market, StockSplit, Transaction } from '../types';

// ------------------------------------------------------------
// Stock splits. Trades keep the quantities and prices the broker
// printed; everything that compares them with today's quotes first
// restates them in today's shares: quantity × later splits, price ÷
// later splits. Amounts (price × quantity) never change.
// A trade dated on or after a split's ex-date is already in new shares.
// ------------------------------------------------------------

const keyOf = (market: Market, ticker: string) => `${market}:${ticker.trim().toUpperCase()}`;

/** Product of the ratios of splits after `date` for one security. */
export function splitFactor(splits: StockSplit[], market: Market, ticker: string, date: string): number {
    const key = keyOf(market, ticker);
    let factor = 1;
    for (const s of splits) {
        if (keyOf(s.market, s.ticker) === key && s.date > date && s.ratio > 0) factor *= s.ratio;
    }
    return factor;
}

/** The trade restated in today's shares (same object when no split applies). */
export function toCurrentShares<T extends Transaction>(tx: T, splits: StockSplit[]): T {
    if (splits.length === 0 || tx.type === 'DEPOSIT' || tx.type === 'WITHDRAW') return tx;
    const f = splitFactor(splits, tx.market, tx.ticker, tx.date);
    return f === 1 ? tx : { ...tx, quantity: tx.quantity * f, price: tx.price / f };
}

export const adjustForSplits = (transactions: Transaction[], splits: StockSplit[]): Transaction[] =>
    splits.length === 0 ? transactions : transactions.map(t => toCurrentShares(t, splits));

/**
 * Splits from a data source that affect a position the user traded before
 * them and that aren't recorded yet. `known` matches on security + date.
 */
export function pendingSplits(
    detected: { market: Market; ticker: string; date: string; ratio: number }[],
    known: StockSplit[],
    transactions: Transaction[]
): { market: Market; ticker: string; date: string; ratio: number }[] {
    const recorded = new Set(known.map(s => `${keyOf(s.market, s.ticker)}|${s.date}`));
    return detected.filter(d => {
        if (recorded.has(`${keyOf(d.market, d.ticker)}|${d.date}`)) return false;
        return transactions.some(t => keyOf(t.market, t.ticker) === keyOf(d.market, d.ticker)
            && (t.type === 'BUY' || t.type === 'SELL') && t.date < d.date);
    });
}

/** "1→100", "10→1" */
export const formatRatio = (ratio: number): string =>
    ratio >= 1 ? `1→${Number(ratio.toFixed(4))}` : `${Number((1 / ratio).toFixed(4))}→1`;

interface Bar { date: string; close: number; open?: number; high?: number; low?: number; volume?: number }

/**
 * A price series restated in today's shares, for sources that publish prices
 * as traded (TWSE, TPEx). A recorded split only applies when the series
 * really jumps by about its ratio on that date, so one from a source that
 * already restates its history (Yahoo) stays as it is.
 */
export function adjustSeriesForSplits<T extends Bar>(series: T[], splits: Pick<StockSplit, 'date' | 'ratio'>[]): T[] {
    let out = series;
    for (const s of splits) {
        const i = out.findIndex(p => p.date >= s.date);
        if (i <= 0 || !(s.ratio > 0) || s.ratio === 1) continue;
        // Nearer to the ratio than to no jump at all, on a log scale
        const jump = Math.log(out[i - 1].close / out[i].close) / Math.log(s.ratio);
        if (jump < 0.5 || jump > 1.5) continue;
        const f = s.ratio;
        out = out.map((p, j) => (j >= i ? p : {
            ...p,
            close: p.close / f,
            ...(p.open !== undefined && p.high !== undefined && p.low !== undefined ? { open: p.open / f, high: p.high / f, low: p.low / f } : {}),
            ...(p.volume !== undefined ? { volume: p.volume * f } : {}),
        }));
    }
    return out;
}
