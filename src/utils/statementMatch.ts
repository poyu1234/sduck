import type { Transaction } from '../types';
import { tradeKey } from './duplicates';

// ------------------------------------------------------------
// Which rows of a broker statement are already recorded (pure).
//
// The same trade rarely looks the same twice: the statement prints the
// settlement date, an average price with more decimals, or two fills the user
// typed as one. Every recorded trade can answer for one row only, so two
// real fills with the same numbers aren't both taken for the one on file.
//
//   duplicate  identical to a recorded trade
//   likely     the same security, side and shares, with a nearby date or price
//   repeated   printed again further down in the same statement
//   new        nothing like it is recorded
// ------------------------------------------------------------

export type TradeLike = Pick<Transaction, 'date' | 'type' | 'market' | 'ticker' | 'price' | 'quantity'> & Partial<Pick<Transaction, 'tax' | 'fee'>>;
export type RowStatus = 'new' | 'duplicate' | 'likely' | 'repeated';
export interface RowMatch { status: RowStatus; matches: Transaction[] }

/** Trade date to settlement date over a weekend (T+2), or a holiday typed a little off */
const TRADE_DAYS = 5;
/** Ex-date to payment date */
const DIVIDEND_DAYS = 60;
const PRICE_TOLERANCE = 0.01;

export const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400_000;
const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * tolerance + 1e-9;
const securityKey = (t: TradeLike) => `${t.type}|${t.market}|${t.ticker.trim().toUpperCase()}`;

/** The same event written down differently? Identical trades count too. */
export function looksLikeSameTrade(a: TradeLike, b: TradeLike): boolean {
    if (securityKey(a) !== securityKey(b)) return false;
    const days = daysApart(a.date, b.date);
    if (a.type === 'DIVIDEND') {
        if (days > DIVIDEND_DAYS) return false;
        // Per share or as one sum, before or after tax
        const totals = (t: TradeLike) => [t.price * t.quantity, t.price * t.quantity - (t.tax ?? 0) - (t.fee ?? 0)];
        return totals(a).some(x => totals(b).some(y => near(x, y, 0.005)));
    }
    return days <= TRADE_DAYS && near(a.quantity, b.quantity, 1e-6) && near(a.price, b.price, PRICE_TOLERANCE);
}

const closest = (row: TradeLike, pool: Transaction[]) =>
    pool.filter(t => looksLikeSameTrade(row, t)).sort((a, b) => daysApart(a.date, row.date) - daysApart(b.date, row.date) || Math.abs(a.price - row.price) - Math.abs(b.price - row.price))[0];

const sum = (list: TradeLike[]) => {
    const quantity = list.reduce((s, t) => s + t.quantity, 0);
    return { quantity, price: list.reduce((s, t) => s + t.quantity * t.price, 0) / quantity };
};

export function matchStatement(rows: readonly TradeLike[], recorded: readonly Transaction[]): RowMatch[] {
    const out = rows.map((): RowMatch => ({ status: 'new', matches: [] }));
    const open = new Set(recorded);
    const take = (i: number, status: RowStatus, matches: Transaction[]) => {
        out[i] = { status, matches };
        matches.forEach(t => open.delete(t));
    };
    const waiting = () => rows.flatMap((_, i) => (out[i].status === 'new' ? [i] : []));

    for (const i of waiting()) {
        const same = [...open].find(t => tradeKey(t) === tradeKey(rows[i]));
        if (same) take(i, 'duplicate', [same]);
    }
    // A second identical row that no recorded trade answers for
    const seen = new Set(rows.flatMap((r, i) => (out[i].status === 'duplicate' ? [tradeKey(r)] : [])));
    for (const i of waiting()) {
        const key = tradeKey(rows[i]);
        if (seen.has(key)) take(i, 'repeated', []);
        seen.add(key);
    }
    for (const i of waiting()) {
        const t = closest(rows[i], [...open]);
        if (t) take(i, 'likely', [t]);
    }
    // Several fills on one side, one trade on the other
    const groups = new Map<string, number[]>();
    for (const i of waiting()) {
        if (rows[i].type === 'DIVIDEND') continue;
        const key = `${securityKey(rows[i])}|${rows[i].date}`;
        groups.set(key, [...(groups.get(key) ?? []), i]);
    }
    for (const group of groups.values()) {
        if (group.length < 2) continue;
        const t = closest({ ...rows[group[0]], ...sum(group.map(i => rows[i])) }, [...open]);
        if (t) { group.forEach(i => { out[i] = { status: 'likely', matches: [t] }; }); open.delete(t); }
    }
    for (const i of waiting()) {
        const row = rows[i];
        if (row.type === 'DIVIDEND') continue;
        const byDay = new Map<string, Transaction[]>();
        for (const t of open) {
            if (securityKey(t) === securityKey(row) && daysApart(t.date, row.date) <= TRADE_DAYS) byDay.set(t.date, [...(byDay.get(t.date) ?? []), t]);
        }
        const fills = [...byDay.values()].find(list => list.length > 1 && looksLikeSameTrade(row, { ...list[0], ...sum(list) }));
        if (fills) take(i, 'likely', fills);
    }
    return out;
}

/**
 * Recorded trades that look like one trade entered twice in different words
 * (identical ones have their own list, duplicates.ts). Regular monthly buys
 * are too far apart to show up; the user decides about the rest.
 */
export function findLikelyDuplicates(trades: readonly Transaction[]): Transaction[][] {
    const pairs: Transaction[][] = [];
    const used = new Set<string>();
    const bySecurity = new Map<string, Transaction[]>();
    for (const t of trades) if (t.type === 'BUY' || t.type === 'SELL' || t.type === 'DIVIDEND') bySecurity.set(securityKey(t), [...(bySecurity.get(securityKey(t)) ?? []), t]);
    for (const list of bySecurity.values()) {
        const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
        for (let i = 0; i < sorted.length; i++) {
            if (used.has(sorted[i].id)) continue;
            for (let j = i + 1; j < sorted.length && daysApart(sorted[i].date, sorted[j].date) <= (sorted[i].type === 'DIVIDEND' ? 25 : TRADE_DAYS); j++) {
                const [a, b] = [sorted[i], sorted[j]];
                if (used.has(b.id) || tradeKey(a) === tradeKey(b) || !looksLikeSameTrade(a, b)) continue;
                pairs.push([a, b]);
                used.add(a.id).add(b.id);
                break;
            }
        }
    }
    return pairs.sort((a, b) => b[0].date.localeCompare(a[0].date));
}
