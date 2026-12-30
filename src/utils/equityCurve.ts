import type { Market, Transaction } from '../types';
import { fxOf } from './format';
import { isForeignSettled, resolveTxFx, sortTransactions, type CurrentFx } from './portfolio';
import type { Currency, Series } from './riskMetrics';

// ------------------------------------------------------------
// What the portfolio was actually worth, day by day: every trade replayed
// over the price and FX history. (The backtest in riskMetrics.ts is another
// thing: today's weights carried into the past.)
//
//   value     securities held that day, in TWD at that day's rate, plus the
//             USD / JPY that foreign-settled sells left abroad
//   invested  money put in so far, net of what came back out (sells and
//             dividends that turned into TWD) — so value − invested is the
//             total P&L, the same figure computePortfolio gives today
//   twr       time-weighted return since the first day: deposits and
//             withdrawals taken out, comparable with an index
//
// Manual cash has no dated history and stays out.
// ------------------------------------------------------------

export interface EquityPoint {
    date: string;
    value: number;
    invested: number;
    /** value − invested, since the very first trade */
    pl: number;
    /** 0.12 = +12% since the first point */
    twr: number;
    /** below the highest `twr` so far, ≤ 0 */
    drawdown: number;
    /** the benchmark's own return since the first point (TWD) */
    benchTwr: number | null;
    /** what the same money, moved on the same days, would be worth in the benchmark */
    benchValue: number | null;
}

export interface EquityCurve {
    points: EquityPoint[];
    /** securities drawn between their trade prices because no history was found */
    estimated: string[];
}

export interface EquityInput {
    /** in today's shares (adjustForSplits) */
    trades: Transaction[];
    /** native closes by `<market>:<ticker>`, in today's shares */
    series: Record<string, Series>;
    fxSeries: { USD?: Series; JPY?: Series };
    /** current quotes, used for the last day */
    prices: Record<string, number>;
    fx: CurrentFx;
    from: string;
    today: string;
    benchmark?: { series: Series; currency: Currency };
}

const EPS = 1e-9;
const keyOf = (t: Pick<Transaction, 'market' | 'ticker'>) => `${t.market}:${t.ticker}`;
const isPosition = (t: Transaction) => t.type !== 'DEPOSIT' && t.type !== 'WITHDRAW' && t.ticker !== 'CASH';
const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86400000;

type Anchor = { date: string; v: number };

/**
 * Values on each of `dates` from known points: the last one while the next is
 * near (weekends, holidays), a straight line across longer gaps, and the
 * nearest point outside the known range. Both lists ascending.
 */
export function valuesOn(anchors: Anchor[], dates: string[], maxGapDays = 10): (number | null)[] {
    if (anchors.length === 0) return dates.map(() => null);
    let i = -1;
    return dates.map(date => {
        while (i + 1 < anchors.length && anchors[i + 1].date <= date) i++;
        if (i < 0) return anchors[0].v;
        const a = anchors[i];
        const b = anchors[i + 1];
        if (!b || a.date === date) return a.v;
        const gap = dayOf(b.date) - dayOf(a.date);
        return gap <= maxGapDays ? a.v : a.v + (b.v - a.v) * (dayOf(date) - dayOf(a.date)) / gap;
    });
}

/** Points of a source plus today's current value. */
const withToday = (series: Series | undefined, today: string, current: number | undefined): Anchor[] => {
    const out = (series ?? []).filter(p => p.close > 0 && p.date < today).map(p => ({ date: p.date, v: p.close }));
    const last = current && current > 0 ? current : series?.find(p => p.date === today)?.close;
    if (last) out.push({ date: today, v: last });
    return out;
};

/** Tickers held or traded on or after `from`, with what history they need. */
export function securitiesInWindow(trades: Transaction[], from: string): { market: Market; ticker: string }[] {
    const shares = new Map<string, number>();
    const needed = new Map<string, { market: Market; ticker: string }>();
    for (const t of sortTransactions(trades)) {
        if (!isPosition(t) || (t.type !== 'BUY' && t.type !== 'SELL')) continue;
        const key = keyOf(t);
        if (t.date >= from) needed.set(key, { market: t.market, ticker: t.ticker });
        shares.set(key, (shares.get(key) ?? 0) + (t.type === 'BUY' ? t.quantity : -t.quantity));
        if (t.date < from) {
            if (shares.get(key)! > EPS) needed.set(key, { market: t.market, ticker: t.ticker });
            else needed.delete(key);
        }
    }
    return [...needed.values()];
}

export function equityCurve(input: EquityInput): EquityCurve {
    const { series, fxSeries, prices, fx, today, benchmark } = input;
    const trades = sortTransactions(input.trades).filter(t => isPosition(t) && t.date <= today);
    if (trades.length === 0) return { points: [], estimated: [] };
    const from = input.from > trades[0].date ? input.from : trades[0].date;

    // Trading days of any market held, trade days, and today
    const daySet = new Set<string>([today]);
    const needed = securitiesInWindow(trades, from);
    for (const s of needed) for (const p of series[keyOf(s)] ?? []) if (p.date >= from && p.date < today) daySet.add(p.date);
    for (const t of trades) if (t.date >= from) daySet.add(t.date);
    const dates = [...daySet].sort();

    const estimated: string[] = [];
    const priceOf = new Map<string, (number | null)[]>();
    for (const s of needed) {
        const key = keyOf(s);
        const known = series[key] ?? [];
        const start = known[0]?.date ?? '9999';
        // Before the history starts, the user's own trade prices are what is known
        const own = trades.filter(t => keyOf(t) === key && (t.type === 'BUY' || t.type === 'SELL') && t.date < start && t.date < today)
            .map(t => ({ date: t.date, v: t.price }));
        if (known.length === 0) estimated.push(s.ticker);
        priceOf.set(key, valuesOn([...own, ...withToday(known, today, prices[s.ticker])], dates));
    }
    const usd = valuesOn(withToday(fxSeries.USD, today, fx.USD), dates);
    const jpy = valuesOn(withToday(fxSeries.JPY, today, fx.JPY), dates);
    const rateAt = (market: Market, i: number) => fxOf(market, usd[i] ?? fx.USD, jpy[i] ?? fx.JPY);

    const benchClose = benchmark ? valuesOn(benchmark.series.map(p => ({ date: p.date, v: p.close })), dates) : [];
    const benchRate = (i: number) => (!benchmark || benchmark.currency === 'TWD' ? 1 : benchmark.currency === 'USD' ? usd[i] ?? fx.USD : jpy[i] ?? fx.JPY);
    const benchTWD = dates.map((_, i) => (benchClose[i] ? benchClose[i]! * benchRate(i) : null));

    const shares = new Map<string, number>();
    const pool: Record<'USD' | 'JPY', number> = { USD: 0, JPY: 0 };
    let invested = 0;
    let next = 0;

    /** Apply one trade; returns the TWD that came in (+) or went back out (−). */
    const apply = (t: Transaction): number => {
        const { rate } = resolveTxFx(t, fx);
        const key = keyOf(t);
        const accrued = t.type === 'DIVIDEND' ? 0 : t.accruedInterest || 0;
        const gross = t.price * t.quantity;
        const foreign = isForeignSettled(t);
        const cur = t.market === 'JP' ? 'JPY' : 'USD';
        let flow: number;
        if (t.type === 'BUY') {
            shares.set(key, (shares.get(key) ?? 0) + t.quantity);
            const cost = gross + t.fee + accrued;
            const fromPool = foreign ? Math.min(Math.max(pool[cur], 0), cost) : 0;
            pool[cur] -= fromPool;
            flow = (cost - fromPool) * rate;
        } else {
            if (t.type === 'SELL') shares.set(key, Math.max(0, (shares.get(key) ?? 0) - t.quantity));
            const net = gross - t.fee - (t.tax || 0) + accrued;
            if (foreign) { pool[cur] += net; flow = 0; } else flow = -net * rate;
        }
        invested += flow;
        return flow;
    };
    const valueAt = (i: number) => {
        let v = pool.USD * (usd[i] ?? fx.USD) + pool.JPY * (jpy[i] ?? fx.JPY);
        for (const s of needed) {
            const q = shares.get(keyOf(s)) ?? 0;
            if (q > EPS) v += q * (priceOf.get(keyOf(s))![i] ?? 0) * rateAt(s.market, i);
        }
        return v;
    };

    while (next < trades.length && trades[next].date < from) apply(trades[next++]);

    const points: EquityPoint[] = [];
    let index = 1;
    let peak = 1;
    let before = valueAt(0); // yesterday's value; on the first day, what was carried in
    let units = benchTWD[0] ? before / benchTWD[0] : 0;
    for (let i = 0; i < dates.length; i++) {
        let flow = 0;
        while (next < trades.length && trades[next].date <= dates[i]) flow += apply(trades[next++]);
        const value = valueAt(i);
        // Money coming in works from the start of the day, money going out until its end
        const base = before + Math.max(flow, 0);
        if (base > EPS) index *= (value + Math.max(-flow, 0)) / base;
        peak = Math.max(peak, index);
        const bench = benchTWD[i];
        if (bench) units = Math.max(0, units + flow / bench);
        points.push({
            date: dates[i], value, invested, pl: value - invested,
            twr: index - 1, drawdown: peak > 0 ? index / peak - 1 : 0,
            benchTwr: bench && benchTWD[0] ? bench / benchTWD[0] - 1 : null,
            benchValue: bench ? units * bench : null,
        });
        before = value;
    }
    return { points, estimated };
}

export interface MonthReturn { month: string; value: number }

/** Time-weighted return of each calendar month (the first and last may be partial). */
export function monthlyReturns(points: Pick<EquityPoint, 'date' | 'twr'>[]): MonthReturn[] {
    const ends = new Map<string, number>();
    for (const p of points) ends.set(p.date.slice(0, 7), 1 + p.twr);
    let prev = 1;
    return [...ends].map(([month, end]) => {
        const value = prev > 0 ? end / prev - 1 : 0;
        prev = end;
        return { month, value };
    });
}

export interface YearReturns { year: string; months: (number | null)[]; total: number }

/** Newest year first; months outside the window are null, the total compounds the ones inside. */
export function returnsByYear(months: MonthReturn[]): YearReturns[] {
    const years = new Map<string, (number | null)[]>();
    for (const { month, value } of months) {
        const year = month.slice(0, 4);
        if (!years.has(year)) years.set(year, Array<number | null>(12).fill(null));
        years.get(year)![Number(month.slice(5)) - 1] = value;
    }
    return [...years].map(([year, list]) => ({ year, months: list, total: list.reduce<number>((p, v) => p * (1 + (v ?? 0)), 1) - 1 })).reverse();
}

export interface EquityStats {
    twr: number;
    /** null under a year: annualizing a few months exaggerates */
    annualized: number | null;
    maxDrawdown: number;
    /** the day of the deepest drawdown */
    maxDrawdownDate: string | null;
    drawdownNow: number;
    /** P&L made inside the window */
    pl: number;
    benchTwr: number | null;
    /** final value minus what the same money would be in the benchmark */
    vsBenchmark: number | null;
}

export function equityStats(points: EquityPoint[]): EquityStats | null {
    if (points.length < 2) return null;
    const first = points[0];
    const last = points[points.length - 1];
    const years = (dayOf(last.date) - dayOf(first.date)) / 365.25;
    const worst = points.reduce((w, p) => (p.drawdown < w.drawdown ? p : w), first);
    return {
        twr: last.twr,
        annualized: years >= 1 && last.twr > -1 ? (1 + last.twr) ** (1 / years) - 1 : null,
        maxDrawdown: worst.drawdown,
        maxDrawdownDate: worst.drawdown < 0 ? worst.date : null,
        drawdownNow: last.drawdown,
        pl: last.pl - first.pl,
        benchTwr: last.benchTwr,
        vsBenchmark: last.benchValue === null ? null : last.value - last.benchValue,
    };
}
