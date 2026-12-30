import { calculateBeta, calculateMaxDrawdown, calculateSharpeRatio } from './finance';

// ------------------------------------------------------------
// Return-series math for the risk card and per-stock metrics.
// Pure: callers fetch the daily series and pass them in.
// ------------------------------------------------------------

/** One trading day. OHLC comes together or not at all; indices and FX have closes only. */
export interface PricePoint { date: string; close: number; open?: number; high?: number; low?: number; volume?: number }
export type Series = PricePoint[];
export type Currency = 'TWD' | 'USD' | 'JPY';

const TRADING_DAYS = 252;

const MAX_FILL_DAYS = 7;
const dayNumber = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000);

/**
 * Value of `series` on each of `dates`, forward-filled across holiday gaps
 * of up to a week. Null before the first point and after a longer gap — a
 * series that stopped (delisted, partial fetch) must not turn into a run of
 * fake zero returns.
 */
function alignForwardFill(series: Series, dates: string[]): (number | null)[] {
    const sorted = [...series].sort((a, b) => a.date.localeCompare(b.date));
    const out: (number | null)[] = [];
    let j = 0;
    let last: number | null = null;
    let lastDay = -Infinity;
    for (const date of dates) {
        while (j < sorted.length && sorted[j].date <= date) {
            if (Number.isFinite(sorted[j].close) && sorted[j].close > 0) {
                last = sorted[j].close;
                lastDay = dayNumber(sorted[j].date);
            }
            j++;
        }
        out.push(last !== null && dayNumber(date) - lastDay <= MAX_FILL_DAYS ? last : null);
    }
    return out;
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const stdev = (xs: number[]) => {
    const m = mean(xs);
    return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
};
const dailyRiskFree = (annual: number) => Math.pow(1 + annual, 1 / TRADING_DAYS) - 1;
const annualize = (totalGrowth: number, periods: number) =>
    periods > 0 ? Math.pow(totalGrowth, TRADING_DAYS / periods) - 1 : 0;

/**
 * Annualized Sortino ratio: mean excess return over the downside deviation
 * (root mean square of the excess returns below zero, over all periods).
 */
export function sortinoRatio(returns: number[], riskFree: number): number {
    if (returns.length === 0) return 0;
    const rf = dailyRiskFree(riskFree);
    const excess = returns.map(r => r - rf);
    const downside = Math.sqrt(excess.reduce((s, x) => s + Math.min(0, x) ** 2, 0) / excess.length);
    return downside === 0 ? 0 : (mean(excess) / downside) * Math.sqrt(TRADING_DAYS);
}

/** Per-asset risk inside the backtest window, in TWD. */
export interface AssetRisk {
    annVol: number;
    maxDrawdown: number; // fraction, positive
    beta: number; // vs the benchmark, both in TWD
}

const MIN_ASSET_POINTS = 20;

export interface BacktestAsset {
    series: Series; // native-currency closes
    weight: number; // fraction of the portfolio, sums to ~1 across assets
    currency: Currency;
}

export interface BacktestInput {
    assets: BacktestAsset[];
    benchmark: { series: Series; currency: Currency };
    /** native→TWD daily rates; a missing series means "no FX conversion" */
    fx: Partial<Record<'USD' | 'JPY', Series>>;
    riskFree: number; // annual, decimal
}

export interface BacktestResult {
    history: { date: string; portfolio: number; benchmark: number }[]; // cumulative %, both in TWD
    maxDrawdown: number; // fraction
    sharpeRatio: number;
    beta: number;
    annReturn: number; // fraction
    annVol: number; // fraction
    benchmarkAnnReturn: number;
    sortinoRatio: number;
    benchmarkAnnVol: number;
    benchmarkMaxDrawdown: number;
    benchmarkSharpe: number;
    benchmarkSortino: number;
    /** per asset (input order); null with fewer than 20 daily returns */
    assetRisk: (AssetRisk | null)[];
    /** each asset's TWD value on the backtest days (null before it has history), for correlation */
    aligned: { dates: string[]; values: (number | null)[][] };
    /** false when a needed FX series was unavailable and returns stayed in local currency */
    fxApplied: boolean;
    /** assets (by input index) whose history starts after the backtest does */
    lateStart: { index: number; from: string }[];
}

/**
 * Constant-mix backtest of today's weights over the benchmark's trading
 * days, with every asset (and a foreign benchmark) converted to TWD at
 * that day's FX rate. Asset and FX gaps (holidays) are forward-filled.
 * An asset listed partway through the period doesn't shorten the window:
 * until it has history, each day's return is the weight-renormalized
 * return of the assets that do.
 */
export function computeBacktest({ assets, benchmark, fx, riskFree }: BacktestInput): BacktestResult | null {
    if (assets.length === 0 || benchmark.series.length === 0) return null;

    const dates = [...new Set(benchmark.series.map(d => d.date))].sort();
    let fxApplied = true;
    const fxOn: Record<Currency, (number | null)[]> = {
        TWD: dates.map(() => 1),
        USD: dates.map(() => 1),
        JPY: dates.map(() => 1),
    };
    for (const cur of ['USD', 'JPY'] as const) {
        const needed = benchmark.currency === cur || assets.some(a => a.currency === cur);
        if (!needed) continue;
        const series = fx[cur];
        if (series && series.length > 0) {
            const aligned = alignForwardFill(series, dates);
            // Fill FX gaps from the nearest known rate: a missing rate should
            // never drop an otherwise valid day
            let prev = aligned.find(v => v !== null) ?? 1;
            fxOn[cur] = aligned.map(v => (v === null ? prev : (prev = v)));
        } else {
            fxApplied = false;
        }
    }

    const benchNative = alignForwardFill(benchmark.series, dates);
    const assetNative = assets.map(a => alignForwardFill(a.series, dates));

    const days: { date: string; bench: number; assets: (number | null)[] }[] = [];
    dates.forEach((date, i) => {
        const b = benchNative[i];
        if (b === null || assetNative.every(s => s[i] === null)) return;
        days.push({
            date,
            bench: b * (fxOn[benchmark.currency][i] ?? 1),
            assets: assets.map((a, k) => {
                const v = assetNative[k][i];
                return v === null ? null : v * (fxOn[a.currency][i] ?? 1);
            }),
        });
    });
    if (days.length < 2) return null;

    const lateStart = assets.flatMap((_, k) => {
        if (days[0].assets[k] !== null) return [];
        const first = days.find(d => d.assets[k] !== null);
        return first ? [{ index: k, from: first.date }] : [];
    });

    const portfolioReturns: number[] = [];
    const benchmarkReturns: number[] = [];
    const pValues = [1];
    const bValues = [1];
    for (let i = 1; i < days.length; i++) {
        const prev = days[i - 1];
        const cur = days[i];
        const bRet = cur.bench / prev.bench - 1;
        let weighted = 0;
        let activeWeight = 0;
        assets.forEach((a, k) => {
            const p0 = prev.assets[k];
            const p1 = cur.assets[k];
            if (p0 === null || p1 === null) return;
            weighted += a.weight * (p1 / p0 - 1);
            activeWeight += a.weight;
        });
        const pRet = activeWeight > 0 ? weighted / activeWeight : 0;
        benchmarkReturns.push(bRet);
        portfolioReturns.push(pRet);
        pValues.push(pValues[pValues.length - 1] * (1 + pRet));
        bValues.push(bValues[bValues.length - 1] * (1 + bRet));
    }

    const assetRisk = assets.map((_, k): AssetRisk | null => {
        const ra: number[] = [];
        const rb: number[] = [];
        const path: number[] = [];
        for (let i = 0; i < days.length; i++) {
            const v = days[i].assets[k];
            if (v !== null) path.push(v);
            if (i === 0) continue;
            const v0 = days[i - 1].assets[k];
            if (v0 === null || v === null) continue;
            ra.push(v / v0 - 1);
            rb.push(days[i].bench / days[i - 1].bench - 1);
        }
        if (ra.length < MIN_ASSET_POINTS) return null;
        return { annVol: stdev(ra) * Math.sqrt(TRADING_DAYS), maxDrawdown: calculateMaxDrawdown(path), beta: calculateBeta(ra, rb) };
    });

    const n = portfolioReturns.length;
    return {
        history: days.map((d, i) => ({
            date: d.date,
            portfolio: (pValues[i] - 1) * 100,
            benchmark: (bValues[i] - 1) * 100,
        })),
        maxDrawdown: calculateMaxDrawdown(pValues),
        sharpeRatio: calculateSharpeRatio(portfolioReturns, riskFree),
        beta: calculateBeta(portfolioReturns, benchmarkReturns),
        annReturn: annualize(pValues[pValues.length - 1], n),
        annVol: stdev(portfolioReturns) * Math.sqrt(TRADING_DAYS),
        benchmarkAnnReturn: annualize(bValues[bValues.length - 1], n),
        sortinoRatio: sortinoRatio(portfolioReturns, riskFree),
        benchmarkAnnVol: stdev(benchmarkReturns) * Math.sqrt(TRADING_DAYS),
        benchmarkMaxDrawdown: calculateMaxDrawdown(bValues),
        benchmarkSharpe: calculateSharpeRatio(benchmarkReturns, riskFree),
        benchmarkSortino: sortinoRatio(benchmarkReturns, riskFree),
        assetRisk,
        aligned: { dates: days.map(d => d.date), values: assets.map((_, k) => days.map(d => d.assets[k])) },
        fxApplied,
        lateStart,
    };
}

export interface StockRisk {
    beta: number;
    alpha: number; // annualized Jensen's alpha (regression intercept), fraction
    sharpe: number;
    annVol: number; // fraction
    annReturn: number; // fraction
}

/**
 * Per-stock risk vs. its own market's index, both in local currency.
 * Alpha is the intercept of excess stock returns on excess market returns,
 * annualized — not a CAGR compared against an assumed market return.
 */
export function computeStockRisk(stock: Series, benchmark: Series, riskFree: number, minPoints = 30): StockRisk | null {
    const dates = [...new Set(benchmark.map(d => d.date))].sort();
    const s = alignForwardFill(stock, dates);
    const b = alignForwardFill(benchmark, dates);

    const rs: number[] = [];
    const rm: number[] = [];
    for (let i = 1; i < dates.length; i++) {
        const s0 = s[i - 1], s1 = s[i], b0 = b[i - 1], b1 = b[i];
        if (s0 === null || s1 === null || b0 === null || b1 === null) continue;
        rs.push(s1 / s0 - 1);
        rm.push(b1 / b0 - 1);
    }
    if (rs.length < minPoints) return null;

    const rf = dailyRiskFree(riskFree);
    const beta = calculateBeta(rs, rm);
    const alphaDaily = mean(rs.map(r => r - rf)) - beta * mean(rm.map(r => r - rf));
    const growth = rs.reduce((g, r) => g * (1 + r), 1);

    return {
        beta,
        alpha: alphaDaily * TRADING_DAYS,
        sharpe: calculateSharpeRatio(rs, riskFree),
        annVol: stdev(rs) * Math.sqrt(TRADING_DAYS),
        annReturn: annualize(growth, rs.length),
    };
}
