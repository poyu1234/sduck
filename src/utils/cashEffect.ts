import type { Transaction } from '../types';

// ------------------------------------------------------------
// How a trade moves the cash balances. TW trades and TWD-settled foreign
// trades move TWD cash (converted at the trade's rate); foreign-settled
// ones move the USD / JPY balance. Only trades flagged `cashApplied` ever
// moved cash, so only they are reversed on edit or delete.
// ------------------------------------------------------------

export type CashKey = 'cash_twd' | 'cash_usd' | 'cash_jpy';
export type CashDeltas = Partial<Record<CashKey, number>>;

/** Signed cash change of one trade, or null for records that don't touch cash. */
export function cashEffect(tx: Transaction): { key: CashKey; amount: number } | null {
    if (tx.type === 'DEPOSIT' || tx.type === 'WITHDRAW' || tx.ticker === 'CASH') return null;
    const gross = tx.price * tx.quantity;
    // Same netting as the portfolio engine: buys cost price + fee; a bond
    // trade also pays (buy) or receives (sell) its accrued interest
    const accrued = tx.type === 'BUY' || tx.type === 'SELL' ? tx.accruedInterest || 0 : 0;
    const native = tx.type === 'BUY' ? -(gross + tx.fee + accrued) : gross - tx.fee - (tx.tax || 0) + accrued;
    if (tx.market === 'TW') return { key: 'cash_twd', amount: native };
    if (tx.settlement === 'FOREIGN') return { key: tx.market === 'JP' ? 'cash_jpy' : 'cash_usd', amount: native };
    return { key: 'cash_twd', amount: native * tx.exchangeRate };
}

/** Cash change from replacing `before` with `after` (either may be null: add / delete). */
export function cashDelta(before: Transaction | null, after: Transaction | null): CashDeltas {
    const deltas: CashDeltas = {};
    const add = (tx: Transaction | null, sign: 1 | -1) => {
        if (!tx?.cashApplied) return;
        const effect = cashEffect(tx);
        if (effect) deltas[effect.key] = (deltas[effect.key] ?? 0) + sign * effect.amount;
    };
    add(before, -1);
    add(after, 1);
    for (const key of Object.keys(deltas) as CashKey[]) {
        if (Math.abs(deltas[key]!) < 1e-9) delete deltas[key];
    }
    return deltas;
}

/** Sum of several deltas. */
export const mergeDeltas = (list: CashDeltas[]): CashDeltas => {
    const out: CashDeltas = {};
    for (const d of list) for (const [k, v] of Object.entries(d) as [CashKey, number][]) out[k] = (out[k] ?? 0) + v;
    return out;
};

/** Balance after a delta, rounded to cents so float noise doesn't accumulate. */
export const applyDelta = (balance: number, delta: number) => Math.round((balance + delta) * 100) / 100;
