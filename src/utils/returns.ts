import type { Series } from './riskMetrics';

const DAY_MS = 86400000;

/**
 * Price return from the last close on or before `days` calendar days
 * before the latest close, to the latest close. Null when the series
 * doesn't reach back that far (within a week of slack for holidays).
 */
export function priceReturn(series: Series, days: number): number | null {
    const valid = series.filter(p => Number.isFinite(p.close) && p.close > 0).sort((a, b) => a.date.localeCompare(b.date));
    if (valid.length < 2) return null;
    const last = valid[valid.length - 1];
    const target = Date.parse(`${last.date}T00:00:00Z`) - days * DAY_MS;
    let start: Series[number] | null = null;
    for (const p of valid) {
        if (Date.parse(`${p.date}T00:00:00Z`) <= target) start = p;
        else break;
    }
    if (!start) {
        // Series starts a little after the target (holidays, a 1y window): accept up to 7 days late
        const first = valid[0];
        if (Date.parse(`${first.date}T00:00:00Z`) - target > 7 * DAY_MS) return null;
        start = first;
    }
    return start === last ? null : last.close / start.close - 1;
}

/** Last close on or before `date`, at most `maxGapDays` earlier (holidays); null otherwise. */
export function priceOn(series: Series, date: string, maxGapDays = 10): number | null {
    let best: Series[number] | null = null;
    for (const p of series) {
        if (p.date <= date && Number.isFinite(p.close) && p.close > 0 && (!best || p.date > best.date)) best = p;
    }
    if (!best) return null;
    return Date.parse(`${date}T00:00:00Z`) - Date.parse(`${best.date}T00:00:00Z`) <= maxGapDays * DAY_MS ? best.close : null;
}
