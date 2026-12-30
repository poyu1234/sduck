// ------------------------------------------------------------
// Ex-dividend events for the securities the user has traded, over the
// recent past. Which of them still need recording is decided by the pure
// `pendingDividends` (utils/dividends.ts).
// ------------------------------------------------------------

import type { Transaction } from '../types';
import type { DividendEvent } from '../utils/dividends';
import { fetchTWExDividendCash, fetchTWExDividends, fetchUSDividends } from './api';
import { localISODate } from '../utils/format';
import { runPool } from '../utils/pool';

export const DIVIDEND_LOOKBACK_DAYS = 60;

export async function fetchDividendEvents(trades: Transaction[], lookbackDays = DIVIDEND_LOOKBACK_DAYS): Promise<DividendEvent[]> {
    const traded = (market: Transaction['market']) =>
        new Set(trades.filter(t => t.market === market && (t.type === 'BUY' || t.type === 'SELL')).map(t => t.ticker));
    const tw = traded('TW');
    const us = traded('US');
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - lookbackDays);
    const fromISO = localISODate(from);

    const twEvents = tw.size === 0 ? [] : (await fetchTWExDividends(from, to)).filter(e => tw.has(e.ticker));
    // 權息 rows: the per-stock detail has the cash part
    await runPool(twEvents.filter(e => e.cashPerShare === null), 2, async e => {
        e.cashPerShare = await fetchTWExDividendCash(e.ticker, e.exDate);
    });

    const usEvents: DividendEvent[] = [];
    await runPool([...us], 3, async ticker => {
        usEvents.push(...(await fetchUSDividends(ticker)).filter(e => e.exDate >= fromISO));
    });

    return [...twEvents, ...usEvents].filter(e => e.cashPerShare !== null && e.cashPerShare > 0);
}
