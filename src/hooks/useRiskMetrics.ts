import { useState, useEffect, useMemo } from 'react';
import { fetchHistoricalSeries, toYahooSymbol } from '../services/api';
import { computeBacktest, type AssetRisk, type BacktestResult, type Currency, type Series } from '../utils/riskMetrics';
import { correlationMatrix, type CorrelationResult } from '../utils/correlation';
import { riskContribution, type RiskContribution } from '../utils/riskContribution';
import { currencyOf } from '../utils/format';
import { resultCache } from '../services/persistCache';
import type { Holding } from '../types';

export interface RiskMetrics {
    maxDrawdown: number | null;
    sharpeRatio: number | null;
    beta: number | null;
    annReturn: number | null;
    annVol: number | null;
    benchmarkAnnReturn: number | null;
    sortinoRatio: number | null;
    benchmark: { annVol: number; maxDrawdown: number; sharpe: number; sortino: number } | null;
    /** per holding, TWD, over the same window (holdings without enough history are left out) */
    holdingRisk: ({ ticker: string } & AssetRisk)[];
    /** weekly-return correlation of the holdings (by weight, largest first) */
    correlation: CorrelationResult | null;
    /** share of the portfolio's volatility per holding */
    contribution: RiskContribution | null;
    /** false when an FX series was unavailable and returns stayed in local currency */
    fxApplied: boolean;
    history: { date: string; portfolio: number; benchmark: number }[];
    /** holdings left out because their price history couldn't be loaded */
    excluded: string[];
    /** index ETFs whose own history was unavailable, backtested on the index they track */
    proxied: { ticker: string; index: string }[];
    /** holdings listed partway through the period, and their first date */
    lateStart: { ticker: string; from: string }[];
    loading: boolean;
}

const EMPTY: RiskMetrics = {
    maxDrawdown: null, sharpeRatio: null, beta: null, annReturn: null, annVol: null,
    benchmarkAnnReturn: null, sortinoRatio: null, benchmark: null, holdingRisk: [], correlation: null, contribution: null, fxApplied: true, history: [], excluded: [], proxied: [], lateStart: [], loading: false,
};

/** Quote currency of each selectable benchmark. */
export const BENCHMARK_CURRENCY: Record<string, Currency> = {
    '^GSPC': 'USD', '^IXIC': 'USD', '^TWII': 'TWD', '0050.TW': 'TWD', '^N225': 'JPY',
};

/**
 * JP history is Yahoo-only, so while Yahoo is rate-limited a Nikkei 225 ETF
 * is backtested on the index itself (FRED has it). Returns only — the price
 * level differs, so this never feeds charts. Tracking error is small; the
 * index omits the ETF's ~2%/yr dividend.
 */
const INDEX_PROXY: Record<string, string> = {
    'JP:1321': '^N225', 'JP:1330': '^N225', 'JP:1346': '^N225', 'JP:1369': '^N225',
};

// Results keyed by input signature so switching overview ↔ analysis (both
// mount this hook) neither refetches nor recomputes.
const riskCache = resultCache<RiskMetrics>('risk', 6 * 3600_000);
let latestRisk: { metrics: RiskMetrics; benchmark: string; period: string } | null = null;

/** Most recent complete result, for AI prompts. */
export const getLatestRiskMetrics = () => latestRisk;

/** The matrix stays readable up to about this many holdings. */
const MAX_CORRELATION = 12;

const fromBacktest = (r: BacktestResult, tickers: string[], weights: number[], excluded: string[], proxied: RiskMetrics['proxied']): RiskMetrics => ({
    maxDrawdown: r.maxDrawdown,
    sharpeRatio: r.sharpeRatio,
    beta: r.beta,
    annReturn: r.annReturn,
    annVol: r.annVol,
    benchmarkAnnReturn: r.benchmarkAnnReturn,
    sortinoRatio: r.sortinoRatio,
    benchmark: { annVol: r.benchmarkAnnVol, maxDrawdown: r.benchmarkMaxDrawdown, sharpe: r.benchmarkSharpe, sortino: r.benchmarkSortino },
    holdingRisk: r.assetRisk.flatMap((a, i) => (a ? [{ ticker: tickers[i], ...a }] : [])),
    correlation: correlationMatrix(tickers.slice(0, MAX_CORRELATION), r.aligned.dates, r.aligned.values.slice(0, MAX_CORRELATION)),
    contribution: riskContribution(tickers, weights, r.aligned.dates, r.aligned.values),
    fxApplied: r.fxApplied,
    history: r.history,
    excluded,
    proxied,
    lateStart: r.lateStart.map(l => ({ ticker: tickers[l.index], from: l.from })),
    loading: false,
});

/**
 * Backtest of the *current* holdings' weights over the selected period,
 * in TWD (foreign assets and benchmarks converted at each day's FX rate).
 * Equity only: manual cash has no history.
 */
export function useRiskMetrics(
    holdings: Holding[],
    benchmarkTicker: string = '^GSPC',
    period: string = '1y',
    { enabled = true, riskFree = 0.015 }: { enabled?: boolean; riskFree?: number } = {}
) {
    const signature = useMemo(() => JSON.stringify({
        h: holdings.map(h => [h.ticker, h.market, Math.round(h.weight * 1000)]),
        b: benchmarkTicker,
        p: period,
        rf: riskFree,
        v: 2, // shape of the stored result
        bucket: Math.floor(Date.now() / (6 * 3_600_000)), // matches the series cache TTL
    }), [holdings, benchmarkTicker, period, riskFree]);

    const [state, setState] = useState<{ signature: string; metrics: RiskMetrics }>(
        () => ({ signature: '', metrics: riskCache.last(`${benchmarkTicker}|${period}`) ?? EMPTY }));
    const cached = riskCache.get(signature);
    const metrics: RiskMetrics = cached
        ?? (state.signature === signature ? state.metrics : { ...state.metrics, loading: enabled && holdings.length > 0 });

    useEffect(() => {
        if (!enabled || holdings.length === 0 || riskCache.has(signature)) return;

        // Yahoo rate-limits in bursts; if the first attempt comes back
        // incomplete, retry once after its 60s cooldown has passed.
        let retryTimer: ReturnType<typeof setTimeout> | null = null;
        let cancelled = false;
        let retried = false;

        const benchCurrency = BENCHMARK_CURRENCY[benchmarkTicker] ?? 'TWD';
        const currencies = new Set<Currency>([benchCurrency, ...holdings.map(h => currencyOf(h.market))]);

        const calculate = async () => {
            const fxSymbols: Partial<Record<'USD' | 'JPY', string>> = {};
            if (currencies.has('USD')) fxSymbols.USD = 'TWD=X';
            if (currencies.has('JPY')) fxSymbols.JPY = 'JPYTWD=X';

            const [benchmark, fxUSD, fxJPY, ...assetSeries] = await Promise.all([
                fetchHistoricalSeries(benchmarkTicker, period),
                fxSymbols.USD ? fetchHistoricalSeries(fxSymbols.USD, period) : Promise.resolve<Series>([]),
                fxSymbols.JPY ? fetchHistoricalSeries(fxSymbols.JPY, period) : Promise.resolve<Series>([]),
                ...holdings.map(h => fetchHistoricalSeries(toYahooSymbol(h.ticker, h.market), period)),
            ]);
            if (cancelled) return;

            const proxied: RiskMetrics['proxied'] = [];
            await Promise.all(holdings.map(async (h, i) => {
                const index = INDEX_PROXY[`${h.market}:${h.ticker}`];
                if (assetSeries[i].length > 0 || !index) return;
                assetSeries[i] = await fetchHistoricalSeries(index, period);
                if (assetSeries[i].length > 0) proxied.push({ ticker: h.ticker, index });
            }));
            if (cancelled) return;

            // One failed series must not blank the chart: drop it and let the
            // backtest renormalize weights over the rest.
            const loaded = holdings.map((h, i) => ({ h, series: assetSeries[i] })).filter(a => a.series.length > 0)
                .sort((a, b) => b.h.weight - a.h.weight);
            const excluded = holdings.filter((_, i) => assetSeries[i].length === 0).map(h => h.ticker);

            const result = computeBacktest({
                assets: loaded.map(a => ({ series: a.series, weight: a.h.weight, currency: currencyOf(a.h.market) })),
                benchmark: { series: benchmark, currency: benchCurrency },
                fx: { USD: fxUSD.length ? fxUSD : undefined, JPY: fxJPY.length ? fxJPY : undefined },
                riskFree,
            });

            const next = result ? fromBacktest(result, loaded.map(a => a.h.ticker), loaded.map(a => a.h.weight), excluded, proxied) : { ...EMPTY, excluded, proxied };
            // A proxy stands in for real data: retry once in case Yahoo recovered
            const complete = !!result && excluded.length === 0 && proxied.length === 0 && result.fxApplied;
            if (complete) {
                riskCache.set(signature, next, `${benchmarkTicker}|${period}`);
                latestRisk = { metrics: next, benchmark: benchmarkTicker, period };
            } else if (!retried) {
                retried = true;
                retryTimer = setTimeout(calculate, 65 * 1000);
            }
            setState({ signature, metrics: next });
        };

        calculate().catch(() => {
            if (!cancelled) setState({ signature, metrics: { ...EMPTY } });
        });

        return () => {
            cancelled = true;
            if (retryTimer) clearTimeout(retryTimer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- signature covers every input's content
    }, [signature, enabled]);

    return metrics;
}
