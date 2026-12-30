import { useEffect, useState } from 'react';
import type { Market } from '../types';
import type { MarketRegimeEntry } from '../types/strategy';
import { fetchHistoricalSeries } from '../services/api';
import { updateSetting } from '../services/dataStore';
import { computeRegime } from '../utils/marketRegime';
import { localISODate } from '../utils/format';
import { MARKET_BENCHMARK } from './useStockAnalysis';

const MARKETS: Market[] = ['TW', 'US', 'JP'];

// Module-level, per day: the overview remounts on every view switch
let cached: { day: string; result: Partial<Record<Market, MarketRegimeEntry>> } | null = null;
let inFlight: Promise<Partial<Record<Market, MarketRegimeEntry>>> | null = null;

async function load(day: string): Promise<Partial<Record<Market, MarketRegimeEntry>>> {
    const entries = await Promise.all(MARKETS.map(async m => {
        const symbol = MARKET_BENCHMARK[m];
        try {
            const series = await fetchHistoricalSeries(symbol, '2y');
            return [m, computeRegime(symbol, series, day)] as const;
        } catch {
            return [m, null] as const;
        }
    }));
    return Object.fromEntries(entries.filter(([, e]) => e !== null)) as Partial<Record<Market, MarketRegimeEntry>>;
}

const sameRegime = (a: MarketRegimeEntry | undefined, b: MarketRegimeEntry | undefined) =>
    !!a && !!b && a.state === b.state && a.date === b.date && a.asOf === b.asOf;

/**
 * Index trend per market (^TWII, ^GSPC, ^N225), refreshed once a day and
 * stored in setting market_regime for the MCP server and the pre-trade
 * check. A market whose index can't be fetched keeps its last snapshot.
 */
export function useMarketRegime(enabled = true): { regime: Partial<Record<Market, MarketRegimeEntry>>; loading: boolean } {
    const day = localISODate();
    const [state, setState] = useState(() => (cached?.day === day ? cached.result : null));

    useEffect(() => {
        if (!enabled || state) return;
        let cancelled = false;
        inFlight ??= load(day).finally(() => { inFlight = null; });
        inFlight.then(result => {
            // Incomplete answers (an index failed) are not cached, so a later mount retries
            if (Object.keys(result).length === MARKETS.length) cached = { day, result };
            if (Object.keys(result).length > 0) {
                updateSetting('market_regime', prev => (MARKETS.every(m => !result[m] || sameRegime(prev[m], result[m])) ? prev : { ...prev, ...result }));
            }
            if (!cancelled) setState(result);
        });
        return () => { cancelled = true; };
    }, [enabled, state, day]);

    return { regime: state ?? {}, loading: enabled && !state };
}
