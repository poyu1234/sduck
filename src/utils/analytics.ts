import type { RealizedEvent, Transaction } from '../types';
import { resolveTxFx, sortTransactions, type CurrentFx } from './portfolio';

/** Realized P&L (from the portfolio engine's per-SELL events) and net
 *  dividends within [startDate, endDate], both inclusive, in TWD. */
export const calculatePeriodStats = (
    transactions: Transaction[],
    realizedEvents: RealizedEvent[],
    fx: CurrentFx,
    startDate: string,
    endDate: string
) => {
    const inRange = (date: string) => date >= startDate && date <= endDate;

    let realizedPL = 0;
    let realizedFxPL = 0;
    for (const ev of realizedEvents) {
        if (!inRange(ev.date)) continue;
        realizedPL += ev.plTWD;
        realizedFxPL += ev.fxPLTWD;
    }

    let dividends = 0;
    for (const tx of transactions) {
        if (tx.type !== 'DIVIDEND' || !inRange(tx.date)) continue;
        dividends += (tx.price * tx.quantity - tx.fee - tx.tax) * resolveTxFx(tx, fx).rate;
    }

    return { realizedPL, realizedFxPL, dividends };
};

export const getStackedChartData = (transactions: Transaction[], fx: CurrentFx) => {
    // 1. Get all unique dates
    const sortedTx = sortTransactions(transactions);
    if (!sortedTx.length) return [];

    const data: Record<string, string | number>[] = [];

    // TWD-based Reducer
    // positions: ticker -> { qty, costTWD }
    const positions: Record<string, { qty: number, costTWD: number }> = {};

    // Cash Accumulators
    let cashTWD = 0;
    let cashUSD = 0;
    let cashJPY = 0;

    // Last known FX rates for converting cash pile to TWD
    let lastFxUSD = fx.USD;
    let lastFxJPY = fx.JPY;

    sortedTx.forEach(tx => {
        const { rate } = resolveTxFx(tx, fx);

        // Update FX Memory
        if (tx.market === 'US') lastFxUSD = rate;
        if (tx.market === 'JP') lastFxJPY = rate;

        if (!positions[tx.ticker]) positions[tx.ticker] = { qty: 0, costTWD: 0 };
        const pos = positions[tx.ticker];

        const totalAmount = (tx.price * tx.quantity);

        if (tx.type === 'DEPOSIT') {
            const net = totalAmount - tx.fee;
            if (tx.market === 'US') cashUSD += net;
            else if (tx.market === 'JP') cashJPY += net;
            else cashTWD += net;
        }
        else if (tx.type === 'WITHDRAW') {
            const net = totalAmount + tx.fee; // Money leaving + fee cost? Or Amount includes fee? Assuming simpler model.
            if (tx.market === 'US') cashUSD -= net;
            else if (tx.market === 'JP') cashJPY -= net;
            else cashTWD -= net;
        }
        else if (tx.type === 'BUY') {
            const costNative = totalAmount + tx.fee;
            const costTWD = costNative * rate;

            // Update Position
            pos.qty += tx.quantity;
            pos.costTWD += costTWD;

            // Deduct Cash
            if (tx.market === 'US') cashUSD -= costNative;
            else if (tx.market === 'JP') cashJPY -= costNative;
            else cashTWD -= costNative;

        } else if (tx.type === 'SELL') {
            // Proceeds
            const proceedsNative = totalAmount - tx.fee - tx.tax;

            // Reduce Position Cost
            if (pos.qty > 0) {
                const ratio = tx.quantity / pos.qty;
                const costSoldTWD = pos.costTWD * ratio;
                pos.qty -= tx.quantity;
                pos.costTWD -= costSoldTWD;
                if (pos.qty < 1e-6) { pos.qty = 0; pos.costTWD = 0; }
            }

            // Add Cash
            if (tx.market === 'US') cashUSD += proceedsNative;
            else if (tx.market === 'JP') cashJPY += proceedsNative;
            else cashTWD += proceedsNative;

        } else if (tx.type === 'DIVIDEND') {
            const divNative = totalAmount - tx.fee - tx.tax;

            // Add Cash
            if (tx.market === 'US') cashUSD += divNative;
            else if (tx.market === 'JP') cashJPY += divNative;
            else cashTWD += divNative;
        }

        // Now Formulate Data Point
        const point: Record<string, string | number> = { date: tx.date };

        // Add all active tickers (Cost Basis)
        Object.keys(positions).forEach(t => {
            // Skip 'CASH' pseudo-ticker if it exists in positions (shouldn't if data is clean, but safe to check)
            if (t === 'CASH') return;

            const val = Math.round(positions[t].costTWD);
            if (val > 0) {
                point[t] = val;
            }
        });

        // Add Cash Value (Converted to TWD)
        const totalCashVal = cashTWD + (cashUSD * lastFxUSD) + (cashJPY * lastFxJPY);
        // Clamp to 0. If cash is negative (missing deposits), we don't want it to 'eat' the inventory visual.
        // We only visualize "Cash on Hand".
        const cashDisplay = Math.max(0, Math.round(totalCashVal));

        if (cashDisplay > 0) {
            point['CASH'] = cashDisplay;
        }


        // Dedup: Overwrite last if same date
        if (data.length > 0 && data[data.length - 1].date === tx.date) {
            data[data.length - 1] = { ...data[data.length - 1], ...point };
        } else {
            data.push(point);
        }
    });

    return data;
};

export interface StackedCost {
    /** t = the date as a timestamp, for a real time axis; every key is present (0 when not held) */
    rows: ({ t: number } & Record<string, number>)[];
    /** drawn bottom to top: the largest tickers, then 其他 (OTHER), then CASH */
    keys: string[];
}

/** Keeps the `limit` tickers with the highest peak cost and folds the rest into OTHER; carries the last state to today. */
export function foldStackedCost(data: Record<string, string | number>[], today: string, limit = 7): StackedCost {
    const peak = new Map<string, number>();
    for (const d of data) for (const [k, v] of Object.entries(d)) if (k !== 'date' && k !== 'CASH') peak.set(k, Math.max(peak.get(k) ?? 0, Number(v)));
    const tickers = [...peak].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    const top = tickers.slice(0, tickers.length === limit + 1 ? limit + 1 : limit);
    const rest = tickers.slice(top.length);
    const hasCash = data.some(d => Number(d.CASH ?? 0) > 0);
    const keys = [...top, ...(rest.length > 0 ? ['OTHER'] : []), ...(hasCash ? ['CASH'] : [])];
    const row = (d: Record<string, string | number>, date: string) => {
        const r: Record<string, number> = { t: Date.parse(date) };
        for (const k of top) r[k] = Number(d[k] ?? 0);
        if (rest.length > 0) r.OTHER = rest.reduce((s, k) => s + Number(d[k] ?? 0), 0);
        if (hasCash) r.CASH = Number(d.CASH ?? 0);
        return r as StackedCost['rows'][number];
    };
    const rows = data.map(d => row(d, String(d.date)));
    const last = data.at(-1);
    if (last && String(last.date) < today) rows.push(row(last, today));
    return { rows, keys };
}
