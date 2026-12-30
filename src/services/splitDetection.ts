// ------------------------------------------------------------
// Split detection. Yahoo!ファイナンス history pages mark splits
// ("分割：1株→100株"), so JP positions can be checked automatically;
// US/TW splits are entered by hand (DataRepair). Detected splits are
// only suggested — applying one is the user's call, since a user who
// already rewrote their old trades by hand would otherwise count it twice.
// ------------------------------------------------------------

import type { StockSplit, Transaction } from '../types';
import { fetchYahooJapanHistory } from './api';
import { pendingSplits } from '../utils/splits';

export type DetectedSplit = { market: 'JP'; ticker: string; date: string; ratio: number };

const MAX_LOOKBACK_YEARS = 10;

/** Unrecorded splits of JP securities the user traded before the split. */
export async function detectSplits(transactions: Transaction[], recorded: StockSplit[]): Promise<DetectedSplit[]> {
    const firstTrade = new Map<string, string>();
    for (const t of transactions) {
        if (t.market !== 'JP' || (t.type !== 'BUY' && t.type !== 'SELL')) continue;
        const prev = firstTrade.get(t.ticker);
        if (!prev || t.date < prev) firstTrade.set(t.ticker, t.date);
    }
    const floor = new Date();
    floor.setFullYear(floor.getFullYear() - MAX_LOOKBACK_YEARS);

    const found = await Promise.all([...firstTrade].map(async ([ticker, date]) => {
        const since = new Date(`${date}T00:00:00`);
        const { splits } = await fetchYahooJapanHistory(ticker, since < floor ? floor : since);
        return splits.map(s => ({ market: 'JP' as const, ticker, date: s.date, ratio: s.ratio }));
    }));
    return pendingSplits(found.flat(), recorded, transactions) as DetectedSplit[];
}
