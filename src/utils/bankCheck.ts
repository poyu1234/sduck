import type { LedgerAccount, LedgerCurrency, LedgerEntry } from '../types/ledger';
import { accountLedger, dayOf, type FxRates } from './ledger';
import { daysApart } from './statementMatch';
import type { BankRow } from './statementTable';

// ------------------------------------------------------------
// 存摺 against one ledger account (pure): which lines are recorded, which
// are missing on either side, and whether the balances agree.
//
// Lines rarely match one to one. A broker's settlement is one line for a
// day's trades, two days later; a transfer and its fee are two lines for one
// entry; an amount gets typed wrong. Each of these is tried in turn, exact
// and close ones first, and an entry can answer for one line only.
// ------------------------------------------------------------

export type BankMatchKind = 'exact' | 'grouped' | 'amount_differs';
export interface BankLine extends BankRow { index: number; /** in − out */ amount: number }
export interface LedgerLine { entry: LedgerEntry; amount: number }
export interface BankMatch { kind: BankMatchKind; bank: BankLine[]; ledger: LedgerLine[]; /** ledger − bank */ difference: number }
export interface LedgerOnly extends LedgerLine {
    reason: 'duplicate' | 'pending' | 'adjust' | 'unknown';
    /** The entry it probably repeats */
    twin?: LedgerEntry;
}

export interface BankCheck {
    from: string;
    to: string;
    matches: BankMatch[];
    bankOnly: BankLine[];
    ledgerOnly: LedgerOnly[];
    /** Balance before the first line and after the last one; null when the statement prints none */
    opening: { bank: number; ledger: number } | null;
    closing: { bank: number; ledger: number } | null;
    /** Lines whose balance doesn't follow from the line before: something was left out or misread */
    breaks: number[];
}

const DAYS = 4;
/** Trades carry the trade date; the bank line comes at T+2, later over a holiday */
const TRADE_DAYS = 12;
const cents = (c: LedgerCurrency) => (c === 'USD' ? 0.005 : 0.5);
const round = (n: number) => Math.round(n * 100) / 100;

/** Oldest first, and withdrawals told from deposits by the balance when it says otherwise. */
export function orderBankRows(rows: readonly BankRow[]): { lines: BankLine[]; breaks: number[] } {
    const follows = (list: readonly BankRow[]) => list.filter((r, i) => i > 0 && r.balance !== null && list[i - 1].balance !== null
        && Math.abs(Math.abs(r.balance - list[i - 1].balance!) - (r.in || r.out)) < 0.011).length;
    const reversed = [...rows].reverse();
    const descending = rows.length > 1 && (rows[0].date > rows.at(-1)!.date
        || (rows[0].date === rows.at(-1)!.date && follows(reversed) > follows(rows)));
    const sorted = (descending ? reversed : [...rows]).map((r, i) => ({ r, i })).sort((a, b) => a.r.date.localeCompare(b.r.date) || a.i - b.i).map(x => x.r);
    const breaks: number[] = [];
    const lines = sorted.map((r, index): BankLine => {
        const before = sorted[index - 1]?.balance ?? null;
        let amount = r.in - r.out;
        if (before !== null && r.balance !== null) {
            const moved = r.balance - before;
            if (Math.abs(moved + amount) < 0.011 && Math.abs(moved) > 0.011) amount = -amount;
            else if (Math.abs(moved - amount) >= 0.011) breaks.push(index);
        }
        return { ...r, in: Math.max(amount, 0), out: Math.max(-amount, 0), index, amount };
    });
    return { lines, breaks };
}

/** Same digits in another order, or one 0 too many: the usual typing slips. */
function looksMistyped(a: number, b: number): boolean {
    const [x, y] = [Math.abs(a), Math.abs(b)];
    if (x === y || x < 10 || y < 10) return false;
    const digits = (n: number) => [...String(Math.round(n))].sort().join('');
    return digits(x) === digits(y) || Math.abs(x - y * 10) < 0.01 || Math.abs(y - x * 10) < 0.01;
}

export const bankImportKey = (accountId: string, line: BankLine, lines: readonly BankLine[]): string => {
    const base = (l: BankLine) => `${l.date}:${round(l.amount)}:${l.balance ?? l.description.replace(/\s+/g, '').slice(0, 40)}`;
    const n = lines.filter(l => l.index < line.index && base(l) === base(line)).length;
    return `bank:${accountId}:${base(line)}${n > 0 ? `:${n}` : ''}`;
};

export function checkBankStatement({ account, rows, entries, fx }: {
    account: LedgerAccount;
    rows: readonly BankRow[];
    /** All ledger entries, those derived from trades included */
    entries: readonly LedgerEntry[];
    fx: FxRates;
}): BankCheck | null {
    if (rows.length === 0) return null;
    const { lines, breaks } = orderBankRows(rows);
    const from = lines[0].date;
    const to = lines.at(-1)!.date;
    const unit = cents(account.currency);
    const history = accountLedger(account, entries, fx).reverse(); // oldest first
    const windowOf = (e: LedgerEntry) => (e.tradeId ? TRADE_DAYS : DAYS);
    const inReach = history.filter(r => Math.abs(r.delta) > 0.001)
        .filter(r => { const d = dayOf(r.entry.time); return (d >= from || daysApart(d, from) <= windowOf(r.entry)) && (d <= to || daysApart(d, to) <= DAYS); })
        .map((r): LedgerLine => ({ entry: r.entry, amount: r.delta }));

    const openBank = new Set(lines);
    const openLedger = new Set(inReach.filter(l => l.entry.type !== 'adjust'));
    const matches: BankMatch[] = [];
    const accept = (kind: BankMatchKind, bank: BankLine[], ledger: LedgerLine[]) => {
        bank.forEach(b => openBank.delete(b));
        ledger.forEach(l => openLedger.delete(l));
        matches.push({ kind, bank, ledger, difference: round(ledger.reduce((s, l) => s + l.amount, 0) - bank.reduce((s, b) => s + b.amount, 0)) });
    };
    /** Trades settle after their date, never before; everything else a few days either way */
    const distance = (b: BankLine, l: LedgerLine) => {
        const d = daysApart(b.date, dayOf(l.entry.time));
        return l.entry.tradeId && dayOf(l.entry.time) > b.date ? Infinity : d <= windowOf(l.entry) ? d : Infinity;
    };
    /** Closest pairs first, over the whole statement */
    const pairUp = (kind: BankMatchKind, fits: (b: BankLine, l: LedgerLine) => boolean) => {
        const pairs: { b: BankLine; l: LedgerLine; d: number }[] = [];
        for (const b of openBank) for (const l of openLedger) {
            const d = distance(b, l);
            if (d !== Infinity && fits(b, l)) pairs.push({ b, l, d });
        }
        pairs.sort((x, y) => x.d - y.d || x.b.index - y.b.index);
        for (const { b, l } of pairs) if (openBank.has(b) && openLedger.has(l)) accept(kind, [b], [l]);
    };

    // Added from this statement before (and perhaps edited since)
    const reachable = new Map([...openLedger].map(l => [l.entry.id, l]));
    const byKey = new Map(history.filter(r => r.entry.importKey?.startsWith('bank:'))
        .map(r => [r.entry.importKey!, reachable.get(r.entry.id) ?? { entry: r.entry, amount: r.delta }]));
    for (const b of lines) {
        const l = byKey.get(bankImportKey(account.id, b, lines));
        if (l) accept(Math.abs(l.amount - b.amount) <= unit ? 'exact' : 'amount_differs', [b], [l]);
    }
    pairUp('exact', (b, l) => Math.abs(b.amount - l.amount) <= unit);

    // One settlement line for a day's trades: everything netted, or buys and sells apart
    const tradeDays = new Map<string, LedgerLine[]>();
    for (const l of openLedger) if (l.entry.tradeId) tradeDays.set(dayOf(l.entry.time), [...(tradeDays.get(dayOf(l.entry.time)) ?? []), l]);
    for (const day of tradeDays.values()) {
        for (const set of [day, day.filter(l => l.amount < 0), day.filter(l => l.amount > 0)]) {
            const left = set.filter(l => openLedger.has(l));
            if (left.length < 2 || left.length !== set.length) continue;
            const total = left.reduce((s, l) => s + l.amount, 0);
            // Fees are rounded per order, so a few dollars are nothing
            const hit = [...openBank].filter(b => distance(b, left[0]) !== Infinity && Math.abs(b.amount - total) <= Math.max(5 * unit, 2 * left.length * unit)).sort((a, b) => distance(a, left[0]) - distance(b, left[0]))[0];
            if (hit) accept('grouped', [hit], left);
        }
    }
    // Two or three on one side add up to one on the other (a transfer and its fee)
    const combine = <T,>(items: T[], amountOf: (t: T) => number, target: number): T[] | null => {
        for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
            const two = amountOf(items[i]) + amountOf(items[j]);
            if (Math.abs(two - target) <= unit) return [items[i], items[j]];
            for (let k = j + 1; k < items.length; k++) if (Math.abs(two + amountOf(items[k]) - target) <= unit) return [items[i], items[j], items[k]];
        }
        return null;
    };
    const MAX_CANDIDATES = 12;
    for (const l of [...openLedger]) {
        const near = [...openBank].filter(b => distance(b, l) <= 1 && Math.sign(b.amount) === Math.sign(l.amount)).slice(0, MAX_CANDIDATES);
        const found = combine(near.filter(b => near.some(o => o !== b && o.date === b.date)), b => b.amount, l.amount);
        if (found && found.every(b => b.date === found[0].date)) accept('grouped', found, [l]);
    }
    for (const b of [...openBank]) {
        const near = [...openLedger].filter(l => distance(b, l) <= 1 && Math.sign(b.amount) === Math.sign(l.amount)).slice(0, MAX_CANDIDATES);
        const found = combine(near, l => l.amount, b.amount);
        if (found && found.every(l => dayOf(l.entry.time) === dayOf(found[0].entry.time))) accept('grouped', [b], found);
    }

    // Trades with a slightly different fee, a forgotten transfer fee, a typing slip
    pairUp('amount_differs', (b, l) => {
        if (Math.sign(b.amount) !== Math.sign(l.amount)) return false;
        const off = Math.abs(b.amount - l.amount);
        if (l.entry.tradeId) return off <= Math.max(20 * unit, Math.abs(b.amount) * 0.002);
        if (daysApart(b.date, dayOf(l.entry.time)) > 1) return false;
        return looksMistyped(b.amount, l.amount) || (l.entry.type === 'transfer' && off <= 60 * unit && off < Math.abs(b.amount) * 0.1);
    });

    const matched = matches.flatMap(m => m.ledger.map(l => l));
    const recordedIn = (l: LedgerLine) => { const d = dayOf(l.entry.time); return d >= from && d <= to; };
    const ledgerOnly = [...openLedger, ...inReach.filter(l => l.entry.type === 'adjust')].filter(recordedIn)
        .sort((a, b) => a.entry.time.localeCompare(b.entry.time))
        .map((l): LedgerOnly => {
            if (l.entry.type === 'adjust') return { ...l, reason: 'adjust' };
            const twin = matched.find(m => Math.abs(m.amount - l.amount) <= unit && daysApart(dayOf(m.entry.time), dayOf(l.entry.time)) <= 3)?.entry;
            if (twin) return { ...l, reason: 'duplicate', twin };
            return { ...l, reason: daysApart(dayOf(l.entry.time), to) <= (l.entry.tradeId ? 4 : 1) ? 'pending' : 'unknown' };
        });

    const before = history.filter(r => dayOf(r.entry.time) < from).at(-1)?.balance ?? account.openingBalance;
    const after = history.filter(r => dayOf(r.entry.time) <= to).at(-1)?.balance ?? account.openingBalance;
    const first = lines[0], last = lines.at(-1)!;
    return {
        from, to, matches: matches.sort((a, b) => a.bank[0].index - b.bank[0].index), bankOnly: [...openBank], ledgerOnly, breaks,
        opening: first.balance !== null ? { bank: round(first.balance - first.amount), ledger: round(before) } : null,
        closing: last.balance !== null ? { bank: last.balance, ledger: round(after) } : null,
    };
}

// ---------------- recording what is missing ----------------

export type BankDraft = Pick<LedgerEntry, 'type' | 'category' | 'subcategory'> & { toAccountId?: string; fromAccountId?: string };
export interface BankSuggestion { draft: BankDraft; /** Not something to type into the ledger */ invest?: string }

const INVEST = /交割|證券款|股款|股息|股利|配息|除息|債息|基金|申購/;
const normalize = (s: string) => s.normalize('NFKC').replace(/[\s\d*#:/.-]+/g, '').toLowerCase();

/** What a missing line probably is: like the last time this description came up, else by its words. */
export function suggestBankEntry(line: BankLine, account: LedgerAccount, accounts: readonly LedgerAccount[], entries: readonly LedgerEntry[]): BankSuggestion {
    const out = line.amount < 0;
    const text = normalize(line.description);
    const blank: BankDraft = { type: out ? 'expense' : 'income', category: '', subcategory: '' };
    if (INVEST.test(line.description)) return { draft: { ...blank, category: '投資' }, invest: '看起來是投資款項：請到交易紀錄補上那筆交易並選這個交割帳戶，不要記成收支' };
    if (text.length >= 2) {
        const before = [...entries].filter(e => !e.tradeId && e.note && normalize(e.note).includes(text) && (out ? e.accountId === account.id && (e.type === 'expense' || e.type === 'transfer') : (e.type === 'income' && e.accountId === account.id) || (e.type === 'transfer' && e.toAccountId === account.id)))
            .sort((a, b) => b.time.localeCompare(a.time))[0];
        if (before) return { draft: { type: before.type, category: before.category, subcategory: before.subcategory, ...(before.type === 'transfer' ? (out ? { toAccountId: before.toAccountId } : { fromAccountId: before.accountId }) : {}) } };
    }
    const only = (type: LedgerAccount['type']) => { const list = accounts.filter(a => !a.archived && a.type === type && a.id !== account.id && a.currency === account.currency); return list.length === 1 ? list[0].id : undefined; };
    // The user's own name for it
    const known = (words: RegExp, fallback: string) => entries.find(e => e.type === 'income' && words.test(e.category))?.category ?? fallback;
    const cash = only('cash'), card = only('credit_card');
    if (/提款|提現|領現|cd轉?提|atm.*提|現金提/i.test(line.description) && out && cash) return { draft: { type: 'transfer', category: 'transfer', subcategory: '', toAccountId: cash } };
    if (/存現|現金存|無摺存/.test(line.description) && !out && cash) return { draft: { type: 'transfer', category: 'transfer', subcategory: '', fromAccountId: cash } };
    if (/信用卡|卡費|卡款/.test(line.description) && out && card) return { draft: { type: 'transfer', category: 'repay', subcategory: '', toAccountId: card } };
    if (/利息|息$/.test(line.description) && !out) return { draft: { ...blank, category: known(/利息/, '利息') } };
    if (/薪|獎金/.test(line.description) && !out) return { draft: { ...blank, category: known(/薪/, '薪資') } };
    if (/手續費|跨行費/.test(line.description) && out) return { draft: { ...blank, category: '手續費' } };
    return { draft: blank };
}

/** The ledger entry for a missing line. */
export function bankEntry(line: BankLine, lines: readonly BankLine[], account: LedgerAccount, draft: BankDraft, fx: FxRates, identity: { id: string; createdAt: number }): LedgerEntry {
    const amount = Math.abs(line.amount);
    const incoming = draft.type === 'transfer' && !!draft.fromAccountId;
    return {
        ...identity,
        time: `${line.date} 12:00:00`,
        type: draft.type,
        accountId: incoming ? draft.fromAccountId : account.id,
        ...(draft.type === 'transfer' ? { toAccountId: incoming ? account.id : draft.toAccountId, toAmount: amount } : {}),
        amount, fee: 0, currency: account.currency,
        ...(account.currency !== 'TWD' ? { exchangeRate: fx[account.currency] } : {}),
        category: draft.category, subcategory: draft.subcategory, counterparty: '', note: line.description, excludeFromBudget: false,
        importKey: bankImportKey(account.id, line, lines),
    };
}
