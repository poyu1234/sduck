import type { Series } from './riskMetrics';
import type { Transaction } from '../types';

// Indicator series for the per-stock chart, all from daily closes.
// Each returns one value (or null) per input point, so they line up by index.

export function smaSeries(closes: number[], n: number): (number | null)[] {
    const out: (number | null)[] = [];
    let sum = 0;
    for (let i = 0; i < closes.length; i++) {
        sum += closes[i];
        if (i >= n) sum -= closes[i - n];
        out.push(i >= n - 1 ? sum / n : null);
    }
    return out;
}

/** Bollinger bands: SMA(n) ± k population standard deviations. */
export function bollinger(closes: number[], n = 20, k = 2): { mid: number | null; upper: number | null; lower: number | null }[] {
    const mid = smaSeries(closes, n);
    return closes.map((_, i) => {
        const m = mid[i];
        if (m === null) return { mid: null, upper: null, lower: null };
        let v = 0;
        for (let j = i - n + 1; j <= i; j++) v += (closes[j] - m) ** 2;
        const sd = Math.sqrt(v / n);
        return { mid: m, upper: m + k * sd, lower: m - k * sd };
    });
}

/** Wilder's RSI for every point (null until `n` changes exist). */
export function rsiSeries(closes: number[], n = 14): (number | null)[] {
    const out: (number | null)[] = closes.map(() => null);
    if (closes.length <= n) return out;
    let gain = 0, loss = 0;
    for (let i = 1; i <= n; i++) {
        const d = closes[i] - closes[i - 1];
        if (d >= 0) gain += d; else loss -= d;
    }
    gain /= n; loss /= n;
    const value = () => (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
    out[n] = value();
    for (let i = n + 1; i < closes.length; i++) {
        const d = closes[i] - closes[i - 1];
        gain = (gain * (n - 1) + Math.max(d, 0)) / n;
        loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
        out[i] = value();
    }
    return out;
}

/**
 * Least-squares trend of log price over the window (so it is a constant
 * growth rate, a straight line on a log scale) with a ±k·σ channel of the
 * residuals. `annualized` is the fitted growth per 252 trading days.
 */
export function trendChannel(closes: number[], k = 2): { line: number[]; upper: number[]; lower: number[]; annualized: number } | null {
    const n = closes.length;
    if (n < 20 || closes.some(c => !(c > 0))) return null;
    const ys = closes.map(Math.log);
    const mx = (n - 1) / 2;
    const my = ys.reduce((s, y) => s + y, 0) / n;
    let sxy = 0, sxx = 0;
    for (let i = 0; i < n; i++) { sxy += (i - mx) * (ys[i] - my); sxx += (i - mx) ** 2; }
    const slope = sxy / sxx;
    const intercept = my - slope * mx;
    const fit = ys.map((_, i) => intercept + slope * i);
    const sd = Math.sqrt(ys.reduce((s, y, i) => s + (y - fit[i]) ** 2, 0) / n);
    return {
        line: fit.map(Math.exp),
        upper: fit.map(f => Math.exp(f + k * sd)),
        lower: fit.map(f => Math.exp(f - k * sd)),
        annualized: Math.exp(slope * 252) - 1,
    };
}

export interface TradeMarker { date: string; price: number; quantity: number; type: 'BUY' | 'SELL' }

/**
 * Buys and sells of one security as chart markers, placed on the trading day
 * on or after the trade (trades must already be in today's shares). Several
 * fills of one side on a day merge into one marker at their average price.
 */
export function tradeMarkers(trades: Transaction[], ticker: string, market: Transaction['market'], dates: string[]): TradeMarker[] {
    if (dates.length === 0) return [];
    const merged = new Map<string, TradeMarker & { amount: number }>();
    for (const t of trades) {
        if (t.ticker !== ticker || t.market !== market || (t.type !== 'BUY' && t.type !== 'SELL')) continue;
        if (t.date < dates[0] || t.date > dates[dates.length - 1]) continue;
        const date = dates.find(d => d >= t.date)!;
        const key = `${date}|${t.type}`;
        const m = merged.get(key) ?? { date, price: 0, quantity: 0, type: t.type, amount: 0 };
        m.quantity += t.quantity;
        m.amount += t.price * t.quantity;
        m.price = m.quantity > 0 ? m.amount / m.quantity : t.price;
        merged.set(key, m);
    }
    return [...merged.values()].map(({ date, price, quantity, type }) => ({ date, price, quantity, type })).sort((a, b) => a.date.localeCompare(b.date));
}

/** Points on or after `days` calendar days before the last one. */
export function sliceRange(series: Series, days: number | null): Series {
    if (days === null || series.length === 0) return series;
    const start = new Date(Date.parse(`${series[series.length - 1].date}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
    return series.filter(p => p.date >= start);
}

/** Quarterly EPS placed on the first trading day on or after each quarter end inside the window. */
export function epsOnDates(history: { date: string; eps: number }[], dates: string[]): Map<string, number> {
    const out = new Map<string, number>();
    if (dates.length === 0) return out;
    for (const q of history) {
        if (q.date < dates[0] || q.date > dates[dates.length - 1]) continue;
        const d = dates.find(x => x >= q.date);
        if (d) out.set(d, q.eps);
    }
    return out;
}

export type BarInterval = 'day' | 'week' | 'month';

/** Monday of the date's week, or the first of its month: the bucket a bar belongs to. */
function bucketOf(date: string, interval: BarInterval): string {
    if (interval === 'month') return date.slice(0, 7);
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    return d.toISOString().slice(0, 10);
}

/** Daily bars → weekly or monthly ones, dated by their last trading day. Days without OHLC count with their close. */
export function aggregateBars(series: Series, interval: BarInterval): Series {
    if (interval === 'day') return series;
    const out: Series = [];
    let bucket = '';
    for (const p of series) {
        const b = bucketOf(p.date, interval);
        const o = p.open ?? p.close, h = p.high ?? p.close, l = p.low ?? p.close;
        if (b !== bucket) {
            bucket = b;
            out.push({ date: p.date, close: p.close, open: o, high: h, low: l, ...(p.volume !== undefined ? { volume: p.volume } : {}) });
            continue;
        }
        const last = out[out.length - 1];
        last.date = p.date;
        last.close = p.close;
        last.high = Math.max(last.high!, h);
        last.low = Math.min(last.low!, l);
        if (p.volume !== undefined) last.volume = (last.volume ?? 0) + p.volume;
    }
    return out;
}

/** Whether enough of the bars carry OHLC to draw candles. */
export const hasCandles = (series: Series): boolean =>
    series.length > 0 && series.filter(p => p.open !== undefined).length >= series.length * 0.8;
