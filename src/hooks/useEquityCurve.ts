import { useEffect, useMemo, useState } from 'react';
import type { Transaction } from '../types';
import { fetchSeriesSince, toYahooSymbol } from '../services/api';
import { equityCurve, securitiesInWindow, type EquityCurve } from '../utils/equityCurve';
import { localISODate } from '../utils/format';
import type { CurrentFx } from '../utils/portfolio';
import type { Series } from '../utils/riskMetrics';
import { BENCHMARK_CURRENCY } from './useRiskMetrics';

export type EquityRange = '3m' | '6m' | 'ytd' | '1y' | '3y' | 'all';
export const EQUITY_RANGES: { value: EquityRange; label: string }[] = [
    { value: '3m', label: '3M' }, { value: '6m', label: '6M' }, { value: 'ytd', label: 'YTD' },
    { value: '1y', label: '1Y' }, { value: '3y', label: '3Y' }, { value: 'all', label: '全部' },
];

export function rangeStart(range: EquityRange, today: string): string {
    const d = new Date(`${today}T12:00:00`);
    if (range === 'all') return '1990-01-01';
    if (range === 'ytd') return `${today.slice(0, 4)}-01-01`;
    if (range === '3m') d.setMonth(d.getMonth() - 3);
    else if (range === '6m') d.setMonth(d.getMonth() - 6);
    else d.setFullYear(d.getFullYear() - (range === '3y' ? 3 : 1));
    return localISODate(d);
}

interface Loaded { key: string; series: Record<string, Series>; fx: { USD?: Series; JPY?: Series }; benchmark: Series; pending: string[] }

/** Draw with what has arrived after this long, then again at this pace. */
const PARTIAL_MS = 1500;

/**
 * The portfolio's real daily value over a range (utils/equityCurve.ts).
 * Price history comes from the gateway's store, so after the first load a
 * range change takes milliseconds; new quotes only recompute the curve.
 */
export function useEquityCurve({ trades, prices, fx, range, benchmark, bondTickers }: {
    /** in today's shares */
    trades: Transaction[];
    prices: Record<string, number>;
    fx: CurrentFx;
    range: EquityRange;
    benchmark: string;
    /** no price history: drawn between their trade prices */
    bondTickers: ReadonlySet<string>;
}): EquityCurve & { loading: boolean; /** still being fetched, drawn from trade prices until then */ pending: string[] } {
    const today = localISODate();
    const from = useMemo(() => {
        const start = rangeStart(range, today);
        const first = trades.reduce((min, t) => (t.date < min ? t.date : min), today);
        return first > start ? first : start;
    }, [range, today, trades]);
    const securities = useMemo(() => securitiesInWindow(trades, from), [trades, from]);
    const key = useMemo(() => JSON.stringify([from, benchmark, securities.map(s => `${s.market}:${s.ticker}`).sort()]), [from, benchmark, securities]);
    const [loaded, setLoaded] = useState<Loaded | null>(null);

    useEffect(() => {
        if (securities.length === 0) return;
        let cancelled = false;
        // A few days earlier, so the first day has a price to start from
        const since = localISODate(new Date(Date.parse(`${from}T12:00:00`) - 12 * 86400000));
        const markets = new Set(securities.map(s => s.market));
        const benchCurrency = BENCHMARK_CURRENCY[benchmark] ?? 'TWD';
        const got = new Map<string, Series>();
        const load = (symbol: string) => fetchSeriesSince(symbol, since).catch(() => [] as Series).then(s => { got.set(symbol, s); });
        const quoted = securities.filter(s => !bondTickers.has(s.ticker)).map(s => ({ ...s, symbol: toYahooSymbol(s.ticker, s.market) }));
        const publish = () => {
            if (cancelled || got.size === 0) return;
            setLoaded({
                key, benchmark: got.get(benchmark) ?? [], fx: { USD: got.get('TWD=X'), JPY: got.get('JPYTWD=X') },
                series: Object.fromEntries(quoted.map(s => [`${s.market}:${s.ticker}`, got.get(s.symbol) ?? []])),
                pending: quoted.filter(s => !got.has(s.symbol)).map(s => s.ticker),
            });
        };
        // A stock seen for the first time takes the gateway a while; the others needn't wait for it
        const timer = setInterval(publish, PARTIAL_MS);
        void Promise.all([
            load(benchmark),
            ...(markets.has('US') || benchCurrency === 'USD' ? [load('TWD=X')] : []),
            ...(markets.has('JP') || benchCurrency === 'JPY' ? [load('JPYTWD=X')] : []),
            ...quoted.map(s => load(s.symbol)),
        ]).then(() => { clearInterval(timer); publish(); });
        return () => { cancelled = true; clearInterval(timer); };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- key covers the securities, range and benchmark
    }, [key]);

    const curve = useMemo(() => {
        if (!loaded || loaded.key !== key) return null;
        const currency = BENCHMARK_CURRENCY[benchmark] ?? 'TWD';
        return equityCurve({
            trades, series: loaded.series, fxSeries: loaded.fx, prices, fx, from, today,
            benchmark: loaded.benchmark.length > 1 ? { series: loaded.benchmark, currency } : undefined,
        });
    }, [loaded, key, trades, prices, fx, from, today, benchmark]);

    // While another range loads, the previous curve stays on screen
    const [last, setLast] = useState<EquityCurve | null>(null);
    if (curve && curve !== last) setLast(curve);
    const shown = curve ?? last;
    const pending = loaded?.key === key ? loaded.pending : [];
    return {
        points: shown?.points ?? [], pending, loading: securities.length > 0 && !curve,
        estimated: (shown?.estimated ?? []).filter(t => !bondTickers.has(t) && !pending.includes(t)),
    };
}
