import { useState, useEffect, useMemo } from 'react';
import type { Transaction } from '../types';
import { fetchBatchPrices } from '../services/api';

interface MissedGain {
    ticker: string;
    soldDate: string;
    soldPrice: number;
    currentPrice: number;
    quantity: number;
    missedGain: number; // (Current - Sold) * Qty
    market: 'US' | 'TW' | 'JP';
}

interface WhatIfResult {
    totalMissedGainTWD: number;
    details: MissedGain[];
    loading: boolean;
}

// Computed results keyed by an input signature, so remounting the insights
// view doesn't refetch prices and recompute from scratch.
const whatIfCache = new Map<string, WhatIfResult>();

export function useWhatIfAnalysis(transactions: Transaction[], fxRateUSD: number, fxRateJPY: number) {
    const [result, setResult] = useState<WhatIfResult>({
        totalMissedGainTWD: 0,
        details: [],
        loading: false
    });

    const sells = useMemo(() => transactions.filter(t => t.type === 'SELL'), [transactions]);

    // Content signature: recompute when any sell's substance changes (not just
    // the transaction count) or the FX rates move; the 5-minute bucket matches
    // the TTL of the price cache so shown prices stay reasonably fresh.
    const signature = useMemo(() => JSON.stringify({
        s: sells.map(t => [t.ticker, t.market, t.date, t.price, t.quantity]),
        fx: [fxRateUSD, fxRateJPY],
        bucket: Math.floor(Date.now() / 300_000),
    }), [sells, fxRateUSD, fxRateJPY]);

    useEffect(() => {
        const cached = whatIfCache.get(signature);
        if (cached) {
            setResult(cached);
            return;
        }

        let cancelled = false;

        const calculate = async () => {
            if (sells.length === 0) {
                setResult({ totalMissedGainTWD: 0, details: [], loading: false });
                return;
            }

            setResult(prev => ({ ...prev, loading: true }));

            // One batched request (TWSE batch endpoint / parallel Finnhub)
            // instead of a fetch per sold ticker.
            const unique = new Map<string, 'TW' | 'US' | 'JP'>();
            sells.forEach(t => unique.set(t.ticker, t.market));
            const batch = await fetchBatchPrices(
                Array.from(unique, ([ticker, market]) => ({ ticker, market }))
            );
            if (cancelled) return;

            const details: MissedGain[] = [];
            let totalTWD = 0;

            sells.forEach(t => {
                const currentPrice = batch.prices[t.ticker];
                if (currentPrice === undefined) return;

                const gainRaw = (currentPrice - t.price) * t.quantity;

                // Convert to TWD at today's rate (theoretical current value)
                let gainTWD = gainRaw;
                if (t.market === 'US') gainTWD = gainRaw * fxRateUSD;
                if (t.market === 'JP') gainTWD = gainRaw * fxRateJPY;

                details.push({
                    ticker: t.ticker,
                    soldDate: t.date,
                    soldPrice: t.price,
                    currentPrice,
                    quantity: t.quantity,
                    missedGain: gainTWD,
                    market: t.market
                });

                totalTWD += gainTWD;
            });

            // Sort by missed gain desc (biggest regret first)
            details.sort((a, b) => b.missedGain - a.missedGain);

            const next: WhatIfResult = {
                totalMissedGainTWD: totalTWD,
                details,
                loading: false
            };

            // Don't cache while some tickers are missing (rate-limited sources),
            // so a later remount retries them.
            if (batch.errors.length === 0) {
                whatIfCache.set(signature, next);
                if (whatIfCache.size > 20) whatIfCache.delete(whatIfCache.keys().next().value!);
            }
            setResult(next);
        };

        calculate();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- signature covers every input's content
    }, [signature]);

    return result;
}
