import type { Market, RealizedEvent, Transaction } from '../types';
import { resolveTxFx, sortTransactions, type CurrentFx } from './portfolio';

// ------------------------------------------------------------
// A position cycle: from the buy that takes a holding from 0 shares to the
// sell that brings it back to 0. Holding periods and per-position results
// are measured on these, since the average-cost engine keeps no lots.
// Trades must already be in today's shares (adjustForSplits).
// ------------------------------------------------------------

const EPSILON = 1e-6;

export interface PositionCycle {
    market: Market;
    ticker: string;
    start: string;
    /** Absent while the position is still open */
    end?: string;
    buys: number;
    sells: number;
    /** Sum of realizedEvents in the cycle, TWD */
    realizedPLTWD: number;
    /** Cost of the shares sold in the cycle, TWD */
    soldCostTWD: number;
    dividendsTWD: number;
    /** Trade ids in the cycle, oldest first */
    tradeIds: string[];
}

export const positionKey = (market: Market, ticker: string) => `${market}:${ticker}`;

/** Net dividend (or coupon) in TWD at the trade's own rate. */
export function dividendTWD(t: Transaction, fx: CurrentFx): number {
    return (t.price * t.quantity - (t.fee || 0) - (t.tax || 0)) * resolveTxFx(t, fx).rate;
}

export function daysBetween(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function positionCycles(trades: Transaction[], realizedEvents: RealizedEvent[], fx: CurrentFx): PositionCycle[] {
    const realizedById = new Map(realizedEvents.map(e => [e.txId, e]));
    const open = new Map<string, { cycle: PositionCycle; shares: number }>();
    const cycles: PositionCycle[] = [];
    for (const t of sortTransactions(trades)) {
        if (t.type !== 'BUY' && t.type !== 'SELL' && t.type !== 'DIVIDEND') continue;
        if (t.ticker === 'CASH') continue;
        const key = positionKey(t.market, t.ticker);
        let current = open.get(key);
        if (t.type === 'BUY') {
            if (!current) {
                current = {
                    shares: 0,
                    cycle: { market: t.market, ticker: t.ticker, start: t.date, buys: 0, sells: 0, realizedPLTWD: 0, soldCostTWD: 0, dividendsTWD: 0, tradeIds: [] },
                };
                open.set(key, current);
                cycles.push(current.cycle);
            }
            current.shares += t.quantity;
            current.cycle.buys++;
            current.cycle.tradeIds.push(t.id);
        } else if (current && t.type === 'SELL') {
            current.shares -= t.quantity;
            current.cycle.sells++;
            current.cycle.tradeIds.push(t.id);
            const realized = realizedById.get(t.id);
            if (realized) {
                current.cycle.realizedPLTWD += realized.plTWD;
                current.cycle.soldCostTWD += realized.costTWD;
            }
            if (current.shares <= EPSILON) {
                current.cycle.end = t.date;
                open.delete(key);
            }
        } else if (current && t.type === 'DIVIDEND') {
            current.cycle.dividendsTWD += dividendTWD(t, fx);
            current.cycle.tradeIds.push(t.id);
        }
    }
    return cycles;
}

/** The cycle a trade belongs to. */
export function cycleOf(cycles: PositionCycle[], tradeId: string): PositionCycle | undefined {
    return cycles.find(c => c.tradeIds.includes(tradeId));
}
