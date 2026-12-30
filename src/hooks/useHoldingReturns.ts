import { useEffect, useMemo, useState } from 'react';
import { fetchHistoricalSeries, toYahooSymbol } from '../services/api';
import { priceReturn } from '../utils/returns';
import type { Holding } from '../types';

export interface HoldingReturns { r1y: number | null; r7d: number | null }

// Per symbol and hour (the series cache TTL), so remounts don't recompute
const cache = new Map<string, HoldingReturns>();
const keyOf = (h: Pick<Holding, 'market' | 'ticker'>) => `${h.market}:${h.ticker}:${Math.floor(Date.now() / 3_600_000)}`;

/** 1-year and 7-day price returns (native currency) of each quoted holding, by ticker. */
export function useHoldingReturns(holdings: Holding[], enabled = true): Record<string, HoldingReturns> {
    const signature = useMemo(() => holdings.map(h => `${h.market}:${h.ticker}`).sort().join(','), [holdings]);
    const [, setTick] = useState(0);

    useEffect(() => {
        if (!enabled) return;
        let cancelled = false;
        const todo = holdings.filter(h => !cache.has(keyOf(h)));
        Promise.all(todo.map(async h => {
            const series = await fetchHistoricalSeries(toYahooSymbol(h.ticker, h.market), '1y').catch(() => []);
            if (series.length === 0) return; // rate-limited: try again on a later mount
            cache.set(keyOf(h), { r1y: priceReturn(series, 365), r7d: priceReturn(series, 7) });
        })).then(() => { if (!cancelled && todo.length > 0) setTick(t => t + 1); });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- signature covers the holdings
    }, [signature, enabled]);

    const out: Record<string, HoldingReturns> = {};
    for (const h of holdings) {
        const r = cache.get(keyOf(h));
        if (r) out[h.ticker] = r;
    }
    return out;
}
