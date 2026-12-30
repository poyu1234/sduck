import { useMemo } from 'react';
import type { Bond, Holding, Transaction } from '../types';
import { useDividendOutlook } from './useCalendarData';
import {
    dividendStability, netPerShare, perShareByYear, projectDividends, receivedDividends, splitAdjustedPerShare, summarizeDividends,
    type DividendPayment, type DividendSummary, type Stability,
} from '../utils/dividendAnalysis';
import type { DividendEvent } from '../utils/dividends';
import { localISODate } from '../utils/format';
import { splitFactor } from '../utils/splits';
import { useCollection } from '../services/dataStore';

export interface DividendData {
    received: DividendPayment[];
    projected: DividendPayment[];
    summary: DividendSummary;
    announced: DividendEvent[];
    stability: { ticker: string; market: Holding['market']; stability: Stability; years: number; change: number | null; source: '自己的紀錄' | 'Nasdaq' }[];
    loading: boolean;
}

/** Received, announced and projected dividends for the held positions. */
export function useDividendData({ trades, holdings, fx, bonds, bondTickers, annualRate, enabled = true }: {
    /** in today's shares */
    trades: Transaction[];
    holdings: Holding[];
    fx: { USD: number; JPY: number };
    bonds: Bond[];
    bondTickers: ReadonlySet<string>;
    annualRate?: Record<string, number | null | undefined>;
    enabled?: boolean;
}): DividendData {
    const quoted = useMemo(() => holdings.filter(h => !bondTickers.has(h.ticker)), [holdings, bondTickers]);
    const outlook = useDividendOutlook(quoted, enabled);
    const [splits] = useCollection('splits');
    const today = localISODate();

    return useMemo(() => {
        const received = receivedDividends(trades, fx, bondTickers);
        const projected = projectDividends({ trades, holdings, fx, today, announced: outlook.announced, bonds, annualRate });
        const summary = summarizeDividends(projected, received, holdings, today);
        const stability = quoted.filter(h => h.quantity > 0).flatMap(h => {
            const own = trades.filter(t => t.type === 'DIVIDEND' && t.market === h.market && t.ticker === h.ticker)
                .map(t => ({ date: t.date, perShare: netPerShare(trades, t) }));
            const published = splitAdjustedPerShare(
                (outlook.usHistory[h.ticker] ?? []).filter(e => h.market === 'US' && (e.cashPerShare ?? 0) > 0).map(e => ({ date: e.exDate, perShare: e.cashPerShare! })),
                date => splitFactor(splits, h.market, h.ticker, date),
            );
            if (own.length === 0 && published.length === 0) return [];
            const ownYears = perShareByYear(own);
            const pubYears = perShareByYear(published);
            const usePublished = pubYears.size > ownYears.size;
            return [{ ticker: h.ticker, market: h.market, ...dividendStability(usePublished ? pubYears : ownYears, today), source: usePublished ? 'Nasdaq' as const : '自己的紀錄' as const }];
        });
        return { received, projected, summary, announced: outlook.announced, stability, loading: outlook.loading };
    }, [trades, holdings, fx, bonds, bondTickers, annualRate, outlook, quoted, today, splits]);
}
