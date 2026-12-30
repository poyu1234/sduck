import { useState, useEffect, useMemo } from 'react';
import { resultCache as persistedResults } from '../services/persistCache';
import type { Holding, Market, StockAnalysis, Transaction } from '../types';
import { fetchHistoricalSeries, fetchStockDetails, toYahooSymbol } from '../services/api';
import { calculateXIRR } from '../utils/finance';
import { buildInvestmentFlows, type CurrentFx } from '../utils/portfolio';
import { computeStockRisk, type Series } from '../utils/riskMetrics';
import { runPool } from '../utils/pool';

// Sector/industry for common stocks when every API fails. Sector only —
// hardcoded EPS goes stale within a quarter and would mislead the PE band.
const FALLBACK_SECTOR_DATA: Record<string, { sector: string; industry: string }> = {
    // US Tech
    'AAPL': { sector: 'Technology', industry: 'Consumer Electronics' },
    'MSFT': { sector: 'Technology', industry: 'Software' },
    'GOOGL': { sector: 'Technology', industry: 'Internet Content' },
    'GOOG': { sector: 'Technology', industry: 'Internet Content' },
    'AMZN': { sector: 'Consumer Cyclical', industry: 'Internet Retail' },
    'META': { sector: 'Technology', industry: 'Internet Content' },
    'NVDA': { sector: 'Technology', industry: 'Semiconductors' },
    'TSLA': { sector: 'Consumer Cyclical', industry: 'Auto Manufacturers' },
    'TSM': { sector: 'Technology', industry: 'Semiconductors' },
    'AMD': { sector: 'Technology', industry: 'Semiconductors' },
    'INTC': { sector: 'Technology', industry: 'Semiconductors' },
    // US Finance
    'JPM': { sector: 'Financial Services', industry: 'Banks' },
    'V': { sector: 'Financial Services', industry: 'Credit Services' },
    'MA': { sector: 'Financial Services', industry: 'Credit Services' },
    // US Healthcare
    'JNJ': { sector: 'Healthcare', industry: 'Drug Manufacturers' },
    'UNH': { sector: 'Healthcare', industry: 'Healthcare Plans' },
    // US Consumer
    'PG': { sector: 'Consumer Defensive', industry: 'Household Products' },
    'KO': { sector: 'Consumer Defensive', industry: 'Beverages' },
    'PEP': { sector: 'Consumer Defensive', industry: 'Beverages' },
    'WMT': { sector: 'Consumer Defensive', industry: 'Discount Stores' },
    // Taiwan
    '2330': { sector: 'Technology', industry: 'Semiconductors' },
    '2317': { sector: 'Technology', industry: 'Computer Hardware' },
    '2454': { sector: 'Technology', industry: 'Semiconductors' },
    '2412': { sector: 'Communication Services', industry: 'Telecom' },
    '2882': { sector: 'Financial Services', industry: 'Banks' },
    '2881': { sector: 'Financial Services', industry: 'Banks' },
    '2886': { sector: 'Financial Services', industry: 'Banks' },
    '0050': { sector: 'Diversified', industry: 'ETF' },
    '0056': { sector: 'Diversified', industry: 'Dividend ETF' },
    '00878': { sector: 'Diversified', industry: 'ESG ETF' },
};

/** Market index each stock's beta/alpha is measured against. */
export const MARKET_BENCHMARK: Record<Market, string> = { TW: '^TWII', US: '^GSPC', JP: '^N225' };

/** Annualizing a few weeks of return is meaningless noise. */
const MIN_XIRR_DAYS = 90;

export interface AnalysisProgress {
    done: number;
    total: number;
    current: string | null;
}

interface LoadResult {
    analysis: Record<string, StockAnalysis>;
    /** false when some details or series failed (rate limits) — not cached */
    complete: boolean;
}

// Results keyed by an input signature so remounts (every view switch) and
// the two consumers (Dashboard analysis view, Inventory) share one load.
const resultCache = persistedResults<Record<string, StockAnalysis>>('stock', 6 * 3600_000);
const inFlight = new Map<string, Promise<LoadResult>>();
const progressListeners = new Set<(signature: string, p: AnalysisProgress) => void>();
let latestAnalysis: Record<string, StockAnalysis> = {};

/** Most recent completed analysis, for AI prompts; empty until one finishes. */
export const getLatestStockAnalysis = () => latestAnalysis;

async function loadAnalysis(
    signature: string,
    holdings: Holding[],
    transactions: Transaction[],
    fx: CurrentFx,
    riskFree: number
): Promise<LoadResult> {
    const total = holdings.length;
    let done = 0;
    const report = (current: string | null) => progressListeners.forEach(l => l(signature, { done, total, current }));
    report(holdings[0]?.ticker ?? null);

    // Asked for together, so the whole portfolio's history is one request
    const history = new Map(holdings.map(h =>
        [h, fetchHistoricalSeries(toYahooSymbol(h.ticker, h.market), '1y').catch(() => [] as Series)]));
    const markets = [...new Set(holdings.map(h => h.market))];
    const benchmarks: Partial<Record<Market, Series>> = {};
    await Promise.all(markets.map(async m => {
        benchmarks[m] = await fetchHistoricalSeries(MARKET_BENCHMARK[m], '1y').catch(() => []);
    }));

    const analysis: Record<string, StockAnalysis> = {};
    let complete = true;
    const now = new Date();

    // The gateway queues per host, so different markets overlap here
    await runPool(holdings, 6, async (h) => {
        report(h.ticker);
        const [details, series] = await Promise.all([
            fetchStockDetails(h.ticker, h.market, h.currentPrice),
            history.get(h)!,
        ]);
        if (!details || details.error || series.length === 0) complete = false;
        const fallback = FALLBACK_SECTOR_DATA[h.ticker];

        const bench = benchmarks[h.market] ?? [];
        const risk = series.length > 0 && bench.length > 0 ? computeStockRisk(series, bench, riskFree) : null;

        const flows = buildInvestmentFlows(transactions, fx, h.marketValueTWD, now, h.ticker);
        const outflow = -flows.filter(f => f.amount < 0).reduce((s, f) => s + f.amount, 0);
        const inflow = flows.filter(f => f.amount > 0).reduce((s, f) => s + f.amount, 0);
        const firstFlow = flows.reduce((min, f) => Math.min(min, f.date.getTime()), Infinity);
        const heldDays = (now.getTime() - firstFlow) / 86400000;

        analysis[h.ticker] = {
            ticker: h.ticker,
            beta: risk?.beta ?? details?.beta ?? null,
            betaSource: risk ? 'computed' : details?.beta ? 'yahoo' : undefined,
            peTrailing: details?.peTrailing ?? null,
            peForward: details?.peForward ?? null,
            roe: details?.roe ?? null,
            epsGrowth: details?.epsGrowth ?? null,
            dividendYield: details?.dividendYield ?? null,
            dividendRate: details?.dividendRate ?? null,
            alpha: risk?.alpha ?? null,
            sharpe: risk?.sharpe ?? null,
            annVol: risk?.annVol ?? null,
            xirr: heldDays >= MIN_XIRR_DAYS ? calculateXIRR(flows) : null,
            totalReturn: outflow > 0 ? inflow / outflow - 1 : null,
            yieldOnCost: details?.dividendRate && h.averageCost > 0 ? details.dividendRate / h.averageCost : null,
            epsHistory: details?.earningsHistory || [],
            sector: details?.sector || fallback?.sector || 'Unknown',
            industry: details?.industry || fallback?.industry || undefined,
            bookValue: details?.bookValue || null,
            trailingEps: details?.trailingEps ?? null,
            forwardEps: details?.forwardEps ?? null,
            error: details ? undefined : 'Failed to fetch details',
        };
        done++;
        report(null);
    });

    return { analysis, complete };
}

interface Options {
    enabled?: boolean;
    riskFree?: number;
}

export function useStockAnalysis(
    holdings: Holding[],
    transactions: Transaction[],
    fx: CurrentFx,
    { enabled = true, riskFree = 0.015 }: Options = {}
) {
    // Content signature: object identities change on every parent render.
    // The 6h bucket matches the series cache TTL.
    const signature = useMemo(() => JSON.stringify({
        h: holdings.map(h => [h.ticker, h.market, h.quantity, Math.round(h.averageCost * 100), Math.round(h.currentPrice * 100)]),
        t: transactions.map(t => [t.ticker, t.date, t.type, t.price, t.quantity, t.exchangeRate]),
        fx: [fx.USD, fx.JPY],
        rf: riskFree,
        bucket: Math.floor(Date.now() / (6 * 3_600_000)),
    }), [holdings, transactions, fx, riskFree]);

    // state.signature names the inputs state.analysis was computed for; it
    // starts empty unless a cached result exists, so a fresh mount reads as loading.
    const [state, setState] = useState<{ signature: string; analysis: Record<string, StockAnalysis> }>(() => {
        const hit = resultCache.get(signature);
        const previous = Object.keys(latestAnalysis).length > 0 ? latestAnalysis : resultCache.last() ?? {};
        return { signature: hit ? signature : '', analysis: hit ?? previous };
    });
    const [progress, setProgress] = useState<AnalysisProgress>({ done: 0, total: 0, current: null });

    // While a new signature loads, keep showing the previous result
    const cached = resultCache.get(signature);
    const analysis = cached ?? state.analysis;
    const loading = enabled && holdings.length > 0 && !cached && state.signature !== signature;

    useEffect(() => {
        if (!enabled || holdings.length === 0 || resultCache.has(signature)) return;

        let cancelled = false;
        const onProgress = (sig: string, p: AnalysisProgress) => {
            if (sig === signature && !cancelled) setProgress(p);
        };
        progressListeners.add(onProgress);

        let promise = inFlight.get(signature);
        if (!promise) {
            promise = loadAnalysis(signature, holdings, transactions, fx, riskFree)
                .finally(() => inFlight.delete(signature));
            inFlight.set(signature, promise);
        }
        promise.then(({ analysis: next, complete }) => {
            latestAnalysis = next;
            if (complete) {
                resultCache.set(signature, next);
            }
            if (!cancelled) setState({ signature, analysis: next });
        });

        return () => {
            cancelled = true;
            progressListeners.delete(onProgress);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- signature covers every input's content
    }, [signature, enabled]);

    return { analysis, loading, progress };
}
