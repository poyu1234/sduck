import type { LedgerEntry, LedgerRecurring } from '../types/ledger';
import { currentRate, type FxRates } from './ledger';

// Fixed income and expenses (薪資、房租、訂閱): when each occurrence falls,
// which ones are waiting for an answer, and the entries recording one makes.
// Pure; nothing here writes.

const pad = (n: number) => String(n).padStart(2, '0');
const parts = (iso: string) => ({ y: +iso.slice(0, 4), m: +iso.slice(5, 7), d: +iso.slice(8, 10) });
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The k-th occurrence (0 = startDate). Month-based ones keep the start's day, clamped to the month's end. */
export function occurrenceAt(rule: Pick<LedgerRecurring, 'frequency' | 'interval' | 'startDate'>, k: number): string {
    const step = Math.max(1, Math.round(rule.interval)) * k;
    const { y, m, d } = parts(rule.startDate);
    if (rule.frequency === 'weekly') {
        return new Date(Date.UTC(y, m - 1, d) + step * 7 * 86400000).toISOString().slice(0, 10);
    }
    const months = (rule.frequency === 'yearly' ? 12 : 1) * step;
    const index = m - 1 + months;
    const yy = y + Math.floor(index / 12);
    const mm = (index % 12) + 1;
    return `${yy}-${pad(mm)}-${pad(Math.min(d, lastDay(yy, mm)))}`;
}

/** Occurrences with from < date <= to (from omitted: from the start), within the rule's end date. */
export function occurrencesBetween(rule: LedgerRecurring, from: string | undefined, to: string, limit = 60): string[] {
    const out: string[] = [];
    for (let k = 0; k < 5000 && out.length < limit; k++) {
        const date = occurrenceAt(rule, k);
        if (date > to || (rule.endDate && date > rule.endDate)) break;
        if (from === undefined || date > from) out.push(date);
    }
    return out;
}

/** The first occurrence after `after` (or null once the rule has ended). */
export function nextOccurrence(rule: LedgerRecurring, after: string): string | null {
    for (let k = 0; k < 5000; k++) {
        const date = occurrenceAt(rule, k);
        if (rule.endDate && date > rule.endDate) return null;
        if (date > after) return date;
    }
    return null;
}

export interface PendingRecurring {
    /** "<ruleId>:<date>" */
    id: string;
    rule: LedgerRecurring;
    date: string;
}

/** A rule that was left alone for a long time asks about its latest occurrences only. */
const MAX_PENDING_PER_RULE = 6;

/** Occurrences up to today that were neither recorded nor skipped, oldest first. */
export function pendingRecurring(rules: readonly LedgerRecurring[], today: string): PendingRecurring[] {
    const out: PendingRecurring[] = [];
    for (const rule of rules) {
        if (!rule.active) continue;
        const dates = occurrencesBetween(rule, rule.lastDate, today, 5000).slice(-MAX_PENDING_PER_RULE);
        for (const date of dates) out.push({ id: `${rule.id}:${date}`, rule, date });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.rule.name.localeCompare(b.rule.name));
}

/** Others' shares that count (named, positive), and what is left as my own part. */
export function splitShares(rule: Pick<LedgerRecurring, 'type' | 'shares'>, amount: number): { shares: { name: string; amount: number }[]; mine: number } {
    const shares = rule.type === 'expense' ? rule.shares.filter(s => s.name.trim() && s.amount > 0) : [];
    const others = shares.reduce((s, x) => s + x.amount, 0);
    return { shares, mine: Math.max(0, Math.round((amount - others) * 100) / 100) };
}

/**
 * The entries recording one occurrence makes: an income, or my part as an
 * expense plus a `lend` per person I paid for. `importKey` ties each entry to
 * the occurrence, so recording it twice (two browsers) can't double it.
 */
export function recurringEntries(rule: LedgerRecurring, date: string, opts: { amount?: number; id: () => string; now: number; exchangeRate?: number }): LedgerEntry[] {
    const amount = opts.amount ?? rule.amount;
    const base = {
        time: `${date} 12:00:00`,
        fee: 0,
        currency: rule.currency,
        ...(rule.currency !== 'TWD' && opts.exchangeRate ? { exchangeRate: opts.exchangeRate } : {}),
        ...(rule.accountId ? { accountId: rule.accountId } : {}),
        subcategory: '',
        counterparty: '',
        excludeFromBudget: false,
    };
    const note = [rule.name, rule.note.trim()].filter(Boolean).join('；');
    const key = (i: number) => `recurring:${rule.id}:${date}:${i}`;
    if (rule.type === 'income') {
        return [{ ...base, id: opts.id(), type: 'income', amount, category: rule.category, subcategory: rule.subcategory, note, importKey: key(0), createdAt: opts.now }];
    }
    const { shares, mine } = splitShares(rule, amount);
    const out: LedgerEntry[] = [];
    if (mine > 0) {
        out.push({ ...base, id: opts.id(), type: 'expense', amount: mine, category: rule.category, subcategory: rule.subcategory, note, excludeFromBudget: rule.excludeFromBudget, importKey: key(0), createdAt: opts.now });
    }
    shares.forEach((s, i) => {
        out.push({ ...base, id: opts.id(), type: 'lend', amount: s.amount, counterparty: s.name.trim(), category: rule.category, note: `${note}（代付）`, importKey: key(i + 1), createdAt: opts.now + 1 + i });
    });
    return out;
}

const PER_MONTH = { weekly: 52 / 12, monthly: 1, yearly: 1 / 12 } as const;

/** What the rule comes to per month in TWD: my own part for expenses, the whole amount for income. */
export function monthlyEquivalentTWD(rule: LedgerRecurring, fx: FxRates): number {
    const own = rule.type === 'expense' ? splitShares(rule, rule.amount).mine : rule.amount;
    return (own * currentRate(rule.currency, fx) * PER_MONTH[rule.frequency]) / Math.max(1, rule.interval);
}

export function recurringSummary(rules: readonly LedgerRecurring[], fx: FxRates, today: string) {
    const live = rules.filter(r => r.active && (!r.endDate || r.endDate >= today));
    const sum = (type: LedgerRecurring['type']) => live.filter(r => r.type === type).reduce((s, r) => s + monthlyEquivalentTWD(r, fx), 0);
    return { incomeTWD: sum('income'), expenseTWD: sum('expense'), count: live.length };
}

/** "每月 5 日", "每 2 週 週五", "每年 3/15" */
export function scheduleLabel(rule: Pick<LedgerRecurring, 'frequency' | 'interval' | 'startDate'>): string {
    const { m, d } = parts(rule.startDate);
    const n = Math.max(1, rule.interval);
    if (rule.frequency === 'weekly') {
        const weekday = ['日', '一', '二', '三', '四', '五', '六'][new Date(`${rule.startDate}T00:00:00Z`).getUTCDay()];
        return `${n === 1 ? '每週' : `每 ${n} 週`}週${weekday}`;
    }
    if (rule.frequency === 'monthly') return `${n === 1 ? '每月' : `每 ${n} 個月`} ${d} 日`;
    return `${n === 1 ? '每年' : `每 ${n} 年`} ${m}/${d}`;
}
