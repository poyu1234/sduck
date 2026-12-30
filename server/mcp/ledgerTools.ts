// ------------------------------------------------------------
// MCP tools over the 生活記帳 ledger. Plain (db, args) functions like
// tools.ts; numbers come from the same pure modules the web app uses
// (utils/ledger.ts, utils/ledgerChecks.ts), so answers match the UI.
// ------------------------------------------------------------

import type { DatabaseSync } from 'node:sqlite';
import type { Market } from '../../src/types';
import type { EntryType, LedgerCurrency, LedgerEntry } from '../../src/types/ledger';
import { SETTING_DEFAULTS } from '../../src/types/data';
import {
    accountBalances, budgetLines, currentRate, dailyAllowance, dailyStats, debtsByCounterparty, entryTWD,
    ledgerNetWorth, localTime, monthOf, monthStats, piggyProgress, sortEntries, type FxRates,
} from '../../src/utils/ledger';
import { biggestExpenses, categoryTrends, previousMonthsStats } from '../../src/utils/ledgerAnalysis';
import { ledgerChecks } from '../../src/utils/ledgerChecks';
import { monthlyEquivalentTWD, nextOccurrence, pendingRecurring, recurringSummary, scheduleLabel, splitShares } from '../../src/utils/ledgerRecurring';
import { buildLedgerEntries, isCashOrBankAccount, isStockAccountId, ledgerCashByCurrency, STOCK_ACCOUNT_LABEL } from '../../src/utils/ledgerTrades';
import { computePortfolio } from '../../src/utils/portfolio';
import { generateId } from '../../src/utils/id';
import { applyBatch, getRev, readSnapshot, ValidationError, validateLedgerEntry } from '../db/store';

const round = (n: number, digits = 0) => Number(n.toFixed(digits));

/** The store, with ledgerEntries as the app sees them: investment flows marked, plus the cash side of settled trades. */
function load(db: DatabaseSync) {
    const raw = readSnapshot(db);
    const snapshot = { ...raw, ledgerEntries: buildLedgerEntries({ entries: raw.ledgerEntries, accounts: raw.ledgerAccounts, trades: raw.trades }) };
    const s = { ...SETTING_DEFAULTS, ...snapshot.settings };
    const fx: FxRates = { USD: s.fx_usd, JPY: s.fx_jpy };
    return { snapshot, settings: s, fx };
}

/** Stock side of net worth, from the investment engine. */
function stockSide(db: DatabaseSync) {
    const { snapshot, settings: s, fx } = load(db);
    const hasLedgerCash = snapshot.ledgerAccounts.some(isCashOrBankAccount);
    const summary = computePortfolio({
        transactions: snapshot.trades, splits: snapshot.splits, prices: s.prices, fx,
        cash: { TWD: s.cash_twd, USD: s.cash_usd, JPY: s.cash_jpy },
    });
    const byMarket: Partial<Record<Market, number>> = {};
    for (const h of summary.holdings) byMarket[h.market] = (byMarket[h.market] ?? 0) + h.marketValueTWD;
    const cashTWD = hasLedgerCash ? 0 : summary.totalCashInTWD;
    return { byMarket, cashTWD };
}

const nameOf = (accounts: { id: string; name: string }[]) => {
    const map = new Map(accounts.map(a => [a.id, a.name]));
    return (id?: string) => (id ? map.get(id) ?? (isStockAccountId(id) ? STOCK_ACCOUNT_LABEL[id.slice(6) as Market] : `(missing ${id})`) : undefined);
};

// ---------------- read tools ----------------

export function ledgerOverview(db: DatabaseSync, now: string = localTime()) {
    const { snapshot, fx } = load(db);
    const { ledgerAccounts: accounts, ledgerEntries: entries, ledgerBudgets: budgets, piggyBanks } = snapshot;
    const today = now.slice(0, 10);
    const month = monthOf(today);
    const nw = ledgerNetWorth({ accounts, entries, fx, stock: stockSide(db) });
    const stats = monthStats(entries, fx, month);
    const days = dailyStats(entries, fx, `${month}-01`, `${month}-31`);
    const overall = budgets.find(b => b.category === '')?.amount ?? 0;
    const allowance = dailyAllowance(overall, month, days, today);
    const balances = accountBalances(accounts, entries, fx);
    const issues = ledgerChecks({ accounts, entries, budgets, fx, now });
    return {
        currency: 'TWD',
        today,
        netWorth: {
            total: round(nw.totalTWD),
            cashBankEwallet: round(nw.liquidTWD),
            creditCards: round(nw.creditCardTWD),
            otherAccounts: round(nw.accountsTWD - nw.liquidTWD - nw.creditCardTWD),
            owedToMe: round(nw.receivableTWD),
            iOwe: round(nw.payableTWD),
            stocks: round(nw.stocksTWD),
            stockModeCash: round(nw.stockCashTWD),
            note: 'total = accounts + owedToMe - iOwe + stocks + stockModeCash; creditCards is shown but NOT in the total (an unpaid card bill counts when it is paid from a bank account). stocks = stock-mode holdings at the last refreshed quotes; investment accounts linked to a market are not double counted',
        },
        thisMonth: {
            month,
            spent: round(stats.spent),
            spentCountedInBudget: round(stats.budgetSpent),
            income: round(stats.income),
            topCategories: stats.byCategory.slice(0, 8).map(c => ({ category: c.category, spent: round(c.spent), count: c.count })),
            budgets: budgetLines(budgets, stats).map(l => ({ category: l.category || '(overall)', budget: l.budget, spent: round(l.spent), remaining: round(l.remaining) })),
            dailyAllowance: allowance && { averagePerDay: round(allowance.base), leftForToday: round(allowance.today - allowance.spentToday), daysLeft: allowance.daysLeft },
        },
        piggyBanks: piggyBanks.filter(p => !p.archived).map(p => {
            const pr = piggyProgress(p, entries, balances, accounts, fx, today);
            return { name: p.name, currency: p.currency, target: p.target, saved: round(pr.saved, 2), targetDate: p.targetDate ?? null, perMonthNeeded: pr.perMonth === null ? null : round(pr.perMonth) };
        }),
        checks: { errors: issues.filter(i => i.severity === 'error').length, warnings: issues.filter(i => i.severity === 'warning').length, info: issues.filter(i => i.severity === 'info').length },
        entryCount: entries.length,
        firstEntry: sortEntries(entries)[0]?.time.slice(0, 10) ?? null,
    };
}

export function ledgerMonth(db: DatabaseSync, { month }: { month?: string } = {}) {
    const { snapshot, fx } = load(db);
    const { ledgerEntries: entries, ledgerBudgets: budgets, ledgerAccounts: accounts } = snapshot;
    const m = month ?? monthOf(localTime());
    if (!/^\d{4}-\d{2}$/.test(m)) throw new ValidationError('month must be YYYY-MM');
    const stats = monthStats(entries, fx, m);
    const prior = previousMonthsStats(entries, fx, m);
    const prev = prior[0];
    const days = [...dailyStats(entries, fx, `${m}-01`, `${m}-31`).values()].sort((a, b) => a.date.localeCompare(b.date));
    const name = nameOf(accounts);
    const biggest = biggestExpenses(entries, fx, m, 10)
        .map(({ entry: e, spentTWD }) => ({ time: e.time, category: e.category, subcategory: e.subcategory, amountTWD: round(spentTWD), account: name(e.accountId), note: e.note, excludedFromBudget: e.excludeFromBudget }));
    return {
        month: m,
        currency: 'TWD',
        spent: round(stats.spent),
        spentCountedInBudget: round(stats.budgetSpent),
        income: round(stats.income),
        previousMonth: { spent: round(prev.spent), income: round(prev.income) },
        byCategory: categoryTrends(entries, fx, m, stats, prior).map(c => ({ category: c.category, spent: round(c.spent), count: c.count, previousMonth: round(c.previousMonth), avgOfPrevious3Months: round(c.avgOfPrevious3Months) })),
        incomeByCategory: stats.incomeByCategory.map(c => ({ category: c.category, income: round(c.income) })),
        budgets: budgetLines(budgets, stats).map(l => ({ category: l.category || '(overall)', budget: l.budget, spent: round(l.spent), remaining: round(l.remaining) })),
        days: days.map(d => ({ date: d.date, spent: round(d.spent), income: round(d.income), count: d.count })),
        biggestExpenses: biggest,
    };
}

export interface EntryFilter {
    from?: string;
    to?: string;
    type?: EntryType;
    category?: string;
    account?: string;
    counterparty?: string;
    query?: string;
    limit?: number;
}

export function listLedgerEntries(db: DatabaseSync, f: EntryFilter = {}) {
    const { snapshot, fx } = load(db);
    const name = nameOf(snapshot.ledgerAccounts);
    const account = f.account ? snapshot.ledgerAccounts.find(a => a.id === f.account || a.name === f.account) : undefined;
    if (f.account && !account) throw new ValidationError(`no account named ${f.account}`);
    const q = f.query?.toLowerCase();
    const all = sortEntries(snapshot.ledgerEntries).reverse().filter(e =>
        (!f.from || e.time.slice(0, 10) >= f.from) && (!f.to || e.time.slice(0, 10) <= f.to)
        && (!f.type || e.type === f.type) && (!f.category || e.category === f.category)
        && (!account || e.accountId === account.id || e.toAccountId === account.id)
        && (!f.counterparty || e.counterparty === f.counterparty)
        && (!q || [e.note, e.category, e.subcategory, e.counterparty].some(v => v.toLowerCase().includes(q))));
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 500);
    return {
        total: all.length,
        returned: Math.min(limit, all.length),
        entries: all.slice(0, limit).map(e => ({
            id: e.id, time: e.time, type: e.type, amount: e.amount, currency: e.currency, amountTWD: round(entryTWD(e, fx)),
            account: name(e.accountId), toAccount: name(e.toAccountId), ...(e.type === 'transfer' ? { fee: e.fee, toAmount: e.toAmount } : {}),
            category: e.category, subcategory: e.subcategory, counterparty: e.counterparty || undefined, note: e.note || undefined,
            ...(e.excludeFromBudget ? { excludeFromBudget: true } : {}),
            ...(e.investment ? { investmentFlow: true } : {}),
            ...(e.tradeId ? { fromStockTrade: e.tradeId } : {}),
        })),
    };
}

export function ledgerAccountsTool(db: DatabaseSync) {
    const { snapshot, fx } = load(db);
    const balances = accountBalances(snapshot.ledgerAccounts, snapshot.ledgerEntries, fx);
    const stock = stockSide(db);
    const last = new Map<string, string>();
    for (const e of snapshot.ledgerEntries) for (const id of [e.accountId, e.toAccountId]) if (id && e.time > (last.get(id) ?? '')) last.set(id, e.time);
    return {
        note: 'investment accounts linked to a market are worth the stock mode holdings (valuedAtStockMarketTWD); their recorded balance is not meaningful',
        accounts: snapshot.ledgerAccounts.map(a => {
            const balance = balances.get(a.id) ?? 0;
            if (a.type === 'investment' && a.linkedMarket) {
                return { id: a.id, name: a.name, type: a.type, linkedMarket: a.linkedMarket, valuedAtStockMarketTWD: round(stock.byMarket[a.linkedMarket] ?? 0), archived: a.archived, lastActivity: last.get(a.id) ?? null };
            }
            return {
                id: a.id, name: a.name, type: a.type, currency: a.currency, balance: round(balance, 2), balanceTWD: round(balance * currentRate(a.currency, fx)),
                ...(a.creditLimit ? { creditLimit: a.creditLimit } : {}),
                archived: a.archived, lastActivity: last.get(a.id) ?? null,
            };
        }),
    };
}

export function ledgerDebtsTool(db: DatabaseSync, { includeSettled = false }: { includeSettled?: boolean } = {}) {
    const { snapshot, fx } = load(db);
    const contacts = new Map(snapshot.ledgerContacts.map(c => [c.name, c]));
    const debts = debtsByCounterparty(snapshot.ledgerEntries, fx).filter(d => includeSettled || Math.abs(d.balance) >= 1);
    return {
        currency: 'TWD',
        note: 'balance > 0: they owe me; < 0: I owe them',
        owedToMe: round(debts.filter(d => d.balance > 0).reduce((s, d) => s + d.balance, 0)),
        iOwe: round(-debts.filter(d => d.balance < 0).reduce((s, d) => s + d.balance, 0)),
        counterparties: debts.map(d => ({
            name: d.name, kind: contacts.get(d.name)?.kind ?? 'person', members: contacts.get(d.name)?.members ?? [],
            balance: round(d.balance), lent: round(d.lent), collected: round(d.collected), borrowed: round(d.borrowed), repaid: round(d.repaid),
            writtenOff: round(d.writtenOff), lastActivity: d.lastTime, entries: d.count,
        })),
    };
}

/** Fixed income / expenses: the rules, what is due and unanswered, and the monthly totals. Read-only: recording stays the user's call in the app. */
export function ledgerRecurringTool(db: DatabaseSync, now: string = localTime()) {
    const { snapshot, fx } = load(db);
    const today = now.slice(0, 10);
    const accounts = new Map(snapshot.ledgerAccounts.map(a => [a.id, a.name]));
    const summary = recurringSummary(snapshot.ledgerRecurring, fx, today);
    return {
        today,
        monthlyIncomeTWD: round(summary.incomeTWD),
        monthlyExpenseTWD: round(summary.expenseTWD),
        due: pendingRecurring(snapshot.ledgerRecurring, today).map(p => ({ name: p.rule.name, date: p.date, type: p.rule.type, amount: p.rule.amount, currency: p.rule.currency })),
        rules: snapshot.ledgerRecurring.map(r => ({
            id: r.id, name: r.name, type: r.type, amount: r.amount, currency: r.currency,
            schedule: scheduleLabel(r), active: r.active,
            ...(r.accountId ? { account: accounts.get(r.accountId) ?? r.accountId } : {}),
            ...(r.category ? { category: r.category } : {}),
            ...(r.shares.length > 0 ? { paidForOthers: r.shares, ownShare: splitShares(r, r.amount).mine } : {}),
            next: r.active ? nextOccurrence(r, r.lastDate ?? '0000-00-00') : null,
            ...(r.endDate ? { endDate: r.endDate } : {}),
            monthlyTWD: round(monthlyEquivalentTWD(r, fx)),
        })),
    };
}

export function ledgerChecksTool(db: DatabaseSync, now: string = localTime()) {
    const { snapshot, fx } = load(db);
    const issues = ledgerChecks({ accounts: snapshot.ledgerAccounts, entries: snapshot.ledgerEntries, budgets: snapshot.ledgerBudgets, fx, now });
    return {
        issues: issues.map(i => ({
            severity: i.severity, kind: i.kind, title: i.title, detail: i.detail,
            ...(i.entryIds ? { entryCount: i.entryIds.length, entryIds: i.entryIds.slice(0, 20) } : {}),
            ...(i.groups ? { groups: i.groups.length } : {}),
        })),
    };
}

// ---------------- writes ----------------

export interface LedgerEntryInput {
    time?: string;
    date?: string;
    type: EntryType;
    amount: number;
    currency?: LedgerCurrency;
    exchangeRate?: number;
    account?: string;
    toAccount?: string;
    toAmount?: number;
    fee?: number;
    category?: string;
    subcategory?: string;
    counterparty?: string;
    note?: string;
    excludeFromBudget?: boolean;
}

function resolveEntry(db: DatabaseSync, input: LedgerEntryInput, base?: LedgerEntry): LedgerEntry {
    const { snapshot, fx } = load(db);
    const find = (ref: string | undefined, field: string) => {
        if (ref === undefined) return undefined;
        const a = snapshot.ledgerAccounts.find(x => x.id === ref || x.name === ref);
        if (!a) throw new ValidationError(`${field}: no account named ${ref} (see ledger_accounts)`);
        return a;
    };
    const account = find(input.account, 'account');
    const to = find(input.toAccount, 'toAccount');
    const time = input.time ?? (input.date ? `${input.date} 12:00:00` : base?.time ?? localTime());
    const currency = input.currency ?? base?.currency ?? account?.currency ?? 'TWD';
    const fee = input.fee ?? base?.fee ?? 0;
    const merged = {
        ...base,
        id: base?.id ?? generateId(),
        createdAt: base?.createdAt ?? Date.now(),
        time,
        type: input.type ?? base?.type,
        amount: input.amount ?? base?.amount,
        currency,
        exchangeRate: input.exchangeRate ?? base?.exchangeRate ?? (currency === 'TWD' ? undefined : fx[currency]),
        accountId: account?.id ?? base?.accountId,
        toAccountId: to?.id ?? base?.toAccountId,
        toAmount: input.toAmount ?? base?.toAmount ?? ((input.type ?? base?.type) === 'transfer' ? (input.amount ?? base?.amount ?? 0) - fee : undefined),
        fee,
        category: input.category ?? base?.category ?? '',
        subcategory: input.subcategory ?? base?.subcategory ?? '',
        counterparty: input.counterparty ?? base?.counterparty ?? '',
        note: input.note ?? base?.note ?? '',
        excludeFromBudget: input.excludeFromBudget ?? base?.excludeFromBudget ?? false,
    };
    return validateLedgerEntry(merged);
}

function cashSettingsForLedgerEntries(db: DatabaseSync, afterEntries: LedgerEntry[]) {
    const raw = readSnapshot(db);
    const s = { ...SETTING_DEFAULTS, ...raw.settings };
    const ledgerCash = ledgerCashByCurrency({
        accounts: raw.ledgerAccounts,
        entries: afterEntries,
        trades: raw.trades,
        fx: { USD: s.fx_usd, JPY: s.fx_jpy },
    });
    if (!ledgerCash) return undefined;
    return { cash_twd: ledgerCash.TWD, cash_usd: ledgerCash.USD, cash_jpy: ledgerCash.JPY };
}

export function addLedgerEntries(db: DatabaseSync, inputs: LedgerEntryInput[]) {
    if (inputs.length === 0) throw new ValidationError('no entries given');
    const entries = inputs.map(i => resolveEntry(db, i));
    const afterEntries = [...readSnapshot(db).ledgerEntries, ...entries];
    const cash = cashSettingsForLedgerEntries(db, afterEntries);
    const { rev } = applyBatch(db, { baseRev: getRev(db), ledgerEntries: { upsert: entries }, ...(cash ? { settings: cash } : {}) });
    return { added: entries, ...(cash ? { cashAfter: cash } : {}), rev };
}

export function updateLedgerEntry(db: DatabaseSync, id: string, changes: Partial<LedgerEntryInput>) {
    const existing = readSnapshot(db).ledgerEntries;
    const old = existing.find(e => e.id === id);
    if (!old) throw new ValidationError(id.startsWith('trade:') ? 'this entry comes from a stock trade: change the trade (update_trade) instead' : `no ledger entry with id ${id}`);
    const updated = resolveEntry(db, { ...changes, type: changes.type ?? old.type, amount: changes.amount ?? old.amount }, old);
    const afterEntries = existing.map(e => (e.id === id ? updated : e));
    const cash = cashSettingsForLedgerEntries(db, afterEntries);
    const { rev } = applyBatch(db, { baseRev: getRev(db), ledgerEntries: { upsert: [updated] }, ...(cash ? { settings: cash } : {}) });
    return { before: old, after: updated, ...(cash ? { cashAfter: cash } : {}), rev };
}

export function deleteLedgerEntry(db: DatabaseSync, id: string) {
    const existing = readSnapshot(db).ledgerEntries;
    const old = existing.find(e => e.id === id);
    if (!old) throw new ValidationError(id.startsWith('trade:') ? 'this entry comes from a stock trade: change the trade (update_trade / delete_trade) instead' : `no ledger entry with id ${id}`);
    const afterEntries = existing.filter(e => e.id !== id);
    const cash = cashSettingsForLedgerEntries(db, afterEntries);
    const { rev } = applyBatch(db, { baseRev: getRev(db), ledgerEntries: { delete: [id] }, ...(cash ? { settings: cash } : {}) });
    return { deleted: old, ...(cash ? { cashAfter: cash } : {}), rev };
}
