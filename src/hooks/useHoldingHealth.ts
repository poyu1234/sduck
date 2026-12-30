import { useEffect, useMemo } from 'react';
import type { Holding, StockAnalysis } from '../types';
import type { HoldingHealthEntry } from '../types/strategy';
import type { DividendData } from './useDividendData';
import { useSetting } from '../services/dataStore';
import { getStockName, getUSAssetClass } from '../services/api';
import { classifySecurity } from '../utils/assetClasses';
import { assessDividendHealth } from '../utils/dividendHealth';
import { localISODate } from '../utils/format';

const withoutDate = (m: Record<string, HoldingHealthEntry>) =>
    JSON.stringify(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)).map(([k, { asOf: _asOf, ...rest }]) => [k, rest]));

/**
 * 存股健檢 for the held positions, from the dividend data and the per-stock
 * analysis the page already loads. Once both have finished, the result is
 * stored (setting holding_health) so the MCP server, the pre-trade check
 * and the period review can use it; unchanged results aren't rewritten.
 */
export function useHoldingHealth({ holdings, stability, analysis, ready, bondTickers }: {
    holdings: Holding[];
    stability: DividendData['stability'];
    analysis: Record<string, StockAnalysis>;
    /** Dividend outlook and stock analysis have finished loading */
    ready: boolean;
    bondTickers: ReadonlySet<string>;
}): Record<string, HoldingHealthEntry> {
    const [, setStored] = useSetting('holding_health');
    const today = localISODate();
    const health = useMemo(() => Object.fromEntries(holdings.filter(h => h.quantity > 0).map(h => {
        const a = analysis[h.ticker];
        const cls = classifySecurity(h.market, h.ticker, {
            name: getStockName(h.market, h.ticker),
            usClass: h.market === 'US' ? getUSAssetClass(h.ticker) : undefined,
            isBond: bondTickers.has(h.ticker),
        });
        const s = stability.find(x => x.market === h.market && x.ticker === h.ticker);
        const sector = a?.sector && a.sector !== 'Unknown' ? a.sector : undefined;
        return [`${h.market}:${h.ticker}`, assessDividendHealth({
            isEtf: cls.endsWith('_etf'),
            isBond: cls === 'bond',
            ...(s ? { stability: { stability: s.stability, years: s.years, change: s.change } } : {}),
            annualDividend: a?.dividendRate ?? null,
            eps: a?.trailingEps ?? a?.forwardEps ?? null,
            epsHistory: a?.epsHistory,
            sector,
            today,
        })];
    })) as Record<string, HoldingHealthEntry>, [holdings, analysis, stability, bondTickers, today]);

    useEffect(() => {
        if (!ready || holdings.length === 0) return;
        setStored(prev => (withoutDate(prev) === withoutDate(health) && Object.values(prev).every(e => e.asOf === today) ? prev : health));
    }, [ready, health, holdings.length, setStored, today]);

    return health;
}
