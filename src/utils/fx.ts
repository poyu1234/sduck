import type { Market } from '../types';

// ------------------------------------------------------------
// Per-transaction FX helpers.
//
// Transactions store price/fee/tax in the market's native currency
// plus a native→TWD `exchangeRate`. Statements almost never print
// that rate, so anything we can't source from the statement itself
// or from a historical quote must be treated as unknown — never
// silently defaulted to 1, which understates a US trade ~32x.
// ------------------------------------------------------------

export const fxSymbolFor = (market: Market): string =>
    market === 'JP' ? 'JPYTWD=X' : 'TWD=X';

/** Plausible native→TWD ranges. Wide enough to survive years of drift,
 *  tight enough to reject 1 (the old silent default) and TWD totals. */
const RANGES: Record<Market, [number, number]> = {
    TW: [1, 1],
    US: [15, 60],
    JP: [0.1, 0.5],
};

export const isPlausibleFxRate = (market: Market, rate: unknown): boolean => {
    const n = Number(rate);
    if (!Number.isFinite(n)) return false;
    const [min, max] = RANGES[market] ?? RANGES.US;
    return n >= min && n <= max;
};

const dayDiff = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 86400000;

/**
 * Rate on `date` from a daily series (ascending): the last value on or
 * before it within `maxGapDays` (weekends, holidays), else the first one
 * after it. A date past the series' end (FRED lags a week or more) only
 * gets the last value when it is within `maxGapDays`; otherwise null, so the
 * caller can use a fresher source.
 */
export function rateOnDate(series: { date: string; close: number }[], date: string, maxGapDays = 4): number | null {
    let before: { date: string; close: number } | null = null;
    for (const p of series) {
        if (p.date > date) return before && dayDiff(date, before.date) <= maxGapDays ? before.close : p.close;
        before = p;
    }
    return before && dayDiff(date, before.date) <= maxGapDays ? before.close : null;
}

/** A trade this recent can fall back to today's rate when no dated quote exists */
export const isRecentForFx = (date: string, today: string, days = 14): boolean =>
    dayDiff(today, date) >= -1 && dayDiff(today, date) <= days;
