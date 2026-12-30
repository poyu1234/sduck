import type { Transaction } from '../types';

// ------------------------------------------------------------
// Duplicate trades. Two records with the same date, type, market,
// ticker, price and quantity are treated as the same trade — the rule
// statement import has always used. It is a warning, not a constraint:
// two identical fills on one day do happen, so callers ask before
// adding one rather than refusing outright.
// ------------------------------------------------------------

type TradeLike = Pick<Transaction, 'date' | 'type' | 'market' | 'ticker' | 'price' | 'quantity'>;

export const tradeKey = (t: TradeLike): string =>
    `${t.date}|${t.type}|${t.market}|${t.ticker.trim().toUpperCase()}|${t.price}|${t.quantity}`;

/** Existing trades identical to `candidate` (minus `excludeId`, the row being edited). */
export function findDuplicates(trades: Transaction[], candidate: TradeLike, excludeId?: string): Transaction[] {
    const key = tradeKey(candidate);
    return trades.filter(t => t.id !== excludeId && tradeKey(t) === key);
}

/** Groups of two or more identical trades, newest date first; each group oldest-entered first. */
export function findDuplicateGroups(trades: Transaction[]): Transaction[][] {
    const groups = new Map<string, Transaction[]>();
    for (const t of trades) {
        const key = tradeKey(t);
        const group = groups.get(key);
        if (group) group.push(t);
        else groups.set(key, [t]);
    }
    return [...groups.values()]
        .filter(g => g.length > 1)
        .map(g => [...g].sort((a, b) => a.createdAt - b.createdAt))
        .sort((a, b) => b[0].date.localeCompare(a[0].date));
}
