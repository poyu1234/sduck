import type { Market } from '../types';
import type { LedgerAccount, LedgerBudget, LedgerCurrency, LedgerEntry, PiggyBank } from '../types/ledger';

// ------------------------------------------------------------
// Bookkeeping math (pure). Amounts are in the entry's currency; TWD
// figures use the entry's own exchange rate when it has one (imports do),
// else today's rate. Account balances are kept in the account currency,
// converting through TWD when an entry is in another currency (an account
// can hold entries in several currencies, e.g. a card used abroad).
// ------------------------------------------------------------

export interface FxRates { USD: number; JPY: number }

const pad = (n: number) => String(n).padStart(2, '0');

/** Local time as stored on entries: "YYYY-MM-DD HH:MM:SS". */
export const localTime = (d: Date = new Date()) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
export const dayOf = (time: string) => time.slice(0, 10);
export const monthOf = (time: string) => time.slice(0, 7);
export const daysInMonth = (month: string) => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
export const addMonths = (month: string, n: number) => {
    const total = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
    return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
};

export const currentRate = (currency: LedgerCurrency, fx: FxRates) => (currency === 'TWD' ? 1 : fx[currency]);
/** TWD per unit of the entry's currency. */
export const entryRate = (e: Pick<LedgerEntry, 'currency' | 'exchangeRate'>, fx: FxRates) =>
    e.currency === 'TWD' ? 1 : e.exchangeRate ?? fx[e.currency];
export const entryTWD = (e: Pick<LedgerEntry, 'currency' | 'exchangeRate' | 'amount'>, fx: FxRates) => e.amount * entryRate(e, fx);

/** `amount` (in `currency`, at `rate` TWD per unit) in the account's currency. */
function inCurrency(amount: number, currency: LedgerCurrency, rate: number, target: LedgerCurrency, fx: FxRates): number {
    if (currency === target) return amount;
    const twd = amount * rate;
    return target === 'TWD' ? twd : twd / fx[target];
}

const MONEY_OUT: ReadonlySet<LedgerEntry['type']> = new Set(['expense', 'lend', 'repay']);
const MONEY_IN: ReadonlySet<LedgerEntry['type']> = new Set(['income', 'collect', 'borrow']);

/** How one entry moves account balances, in each account's currency. */
export function accountDeltas(e: LedgerEntry, accounts: ReadonlyMap<string, LedgerAccount>, fx: FxRates): [string, number][] {
    const out: [string, number][] = [];
    const rate = entryRate(e, fx);
    const from = e.accountId ? accounts.get(e.accountId) : undefined;
    if (from) {
        const sign = MONEY_OUT.has(e.type) || e.type === 'transfer' ? -1 : MONEY_IN.has(e.type) || e.type === 'adjust' ? 1 : 0;
        if (sign !== 0) out.push([from.id, sign * inCurrency(e.amount, e.currency, rate, from.currency, fx)]);
    }
    if (e.type === 'transfer' && e.toAccountId) {
        const to = accounts.get(e.toAccountId);
        if (to) {
            const toCurrency = e.toCurrency ?? e.currency;
            const toAmount = e.toAmount ?? e.amount - e.fee;
            const toRate = toCurrency === e.currency ? rate : currentRate(toCurrency, fx);
            out.push([to.id, inCurrency(toAmount, toCurrency, toRate, to.currency, fx)]);
        }
    }
    return out;
}

const byTime = (a: LedgerEntry, b: LedgerEntry) => (a.time !== b.time ? a.time.localeCompare(b.time) : a.createdAt - b.createdAt);
export const sortEntries = (entries: readonly LedgerEntry[]) => [...entries].sort(byTime);

/** Balance of every account (account currency), counting entries up to `upTo` (inclusive, local time). */
export function accountBalances(accounts: readonly LedgerAccount[], entries: readonly LedgerEntry[], fx: FxRates, upTo?: string): Map<string, number> {
    const map = new Map(accounts.map(a => [a.id, a]));
    const balances = new Map(accounts.map(a => [a.id, a.openingBalance]));
    for (const e of entries) {
        if (upTo !== undefined && e.time > upTo) continue;
        for (const [id, d] of accountDeltas(e, map, fx)) balances.set(id, (balances.get(id) ?? 0) + d);
    }
    return balances;
}

/** One account's entries, newest first, with the balance after each. */
export function accountLedger(account: LedgerAccount, entries: readonly LedgerEntry[], fx: FxRates): { entry: LedgerEntry; delta: number; balance: number }[] {
    const map = new Map([[account.id, account]]);
    let balance = account.openingBalance;
    const rows: { entry: LedgerEntry; delta: number; balance: number }[] = [];
    for (const e of sortEntries(entries.filter(x => x.accountId === account.id || x.toAccountId === account.id))) {
        const delta = accountDeltas(e, map, fx).reduce((s, [, d]) => s + d, 0);
        balance += delta;
        rows.push({ entry: e, delta, balance });
    }
    return rows.reverse();
}

// ---------------- spending & income ----------------

/** TWD spent by an entry: expenses, transfer fees, and debts written off as my own expense.
 *  Investment flows (see utils/ledgerTrades.ts) are not living spending. */
export function spentTWD(e: LedgerEntry, fx: FxRates): number {
    if (e.investment) return 0;
    if (e.type === 'expense') return entryTWD(e, fx);
    if (e.type === 'transfer') return e.fee * entryRate(e, fx);
    if (e.type === 'writeoff' && e.amount > 0) return entryTWD(e, fx);
    return 0;
}

/** TWD earned by an entry: income, and debts I owed that were forgiven (not investment returns). */
export function earnedTWD(e: LedgerEntry, fx: FxRates): number {
    if (e.investment) return 0;
    if (e.type === 'income') return entryTWD(e, fx);
    if (e.type === 'writeoff' && e.amount < 0) return -entryTWD(e, fx);
    return 0;
}

/** Category an entry's spending is filed under. */
export const spendingCategory = (e: LedgerEntry) =>
    e.type === 'transfer' ? '手續費' : e.category || (e.type === 'writeoff' ? '分攤' : '未分類');

export interface DayStat {
    date: string;
    spent: number;
    /** Spending that counts toward the budget */
    budgetSpent: number;
    income: number;
    count: number;
}

export function dailyStats(entries: readonly LedgerEntry[], fx: FxRates, from: string, to: string): Map<string, DayStat> {
    const days = new Map<string, DayStat>();
    for (const e of entries) {
        const date = dayOf(e.time);
        if (date < from || date > to || e.type === 'save') continue;
        const d = days.get(date) ?? { date, spent: 0, budgetSpent: 0, income: 0, count: 0 };
        const spent = spentTWD(e, fx);
        d.spent += spent;
        if (!e.excludeFromBudget) d.budgetSpent += spent;
        d.income += earnedTWD(e, fx);
        d.count++;
        days.set(date, d);
    }
    return days;
}

export interface CategoryStat { category: string; spent: number; budgetSpent: number; count: number }

export interface MonthStats {
    month: string;
    spent: number;
    budgetSpent: number;
    income: number;
    byCategory: CategoryStat[];
    incomeByCategory: { category: string; income: number }[];
}

export function monthStats(entries: readonly LedgerEntry[], fx: FxRates, month: string): MonthStats {
    const cats = new Map<string, CategoryStat>();
    const incomeCats = new Map<string, number>();
    let spent = 0, budgetSpent = 0, income = 0;
    for (const e of entries) {
        if (monthOf(e.time) !== month) continue;
        const s = spentTWD(e, fx);
        if (s > 0) {
            const key = spendingCategory(e);
            const c = cats.get(key) ?? { category: key, spent: 0, budgetSpent: 0, count: 0 };
            c.spent += s;
            c.count++;
            spent += s;
            if (!e.excludeFromBudget) { c.budgetSpent += s; budgetSpent += s; }
            cats.set(key, c);
        }
        const inc = earnedTWD(e, fx);
        if (inc > 0) {
            income += inc;
            const key = e.category || '未分類';
            incomeCats.set(key, (incomeCats.get(key) ?? 0) + inc);
        }
    }
    return {
        month, spent, budgetSpent, income,
        byCategory: [...cats.values()].sort((a, b) => b.spent - a.spent),
        incomeByCategory: [...incomeCats].map(([category, v]) => ({ category, income: v })).sort((a, b) => b.income - a.income),
    };
}

/** Spending and income per month, oldest first. */
export function monthSeries(entries: readonly LedgerEntry[], fx: FxRates, lastMonth: string, count: number) {
    const months = Array.from({ length: count }, (_, i) => addMonths(lastMonth, i - count + 1));
    const index = new Map(months.map((m, i) => [m, i]));
    const rows = months.map(month => ({ month, spent: 0, income: 0 }));
    for (const e of entries) {
        const i = index.get(monthOf(e.time));
        if (i === undefined) continue;
        rows[i].spent += spentTWD(e, fx);
        rows[i].income += earnedTWD(e, fx);
    }
    return rows;
}

// ---------------- budgets ----------------

export interface BudgetLine { category: string; budget: number; spent: number; remaining: number; ratio: number }

/** Budget vs. spending (budget-counted) for a month; category '' is the overall budget. */
export function budgetLines(budgets: readonly LedgerBudget[], stats: MonthStats): BudgetLine[] {
    const spentOf = (category: string) => category === ''
        ? stats.budgetSpent
        : stats.byCategory.find(c => c.category === category)?.budgetSpent ?? 0;
    return budgets
        .filter(b => b.amount > 0)
        .map(b => {
            const spent = spentOf(b.category);
            return { category: b.category, budget: b.amount, spent, remaining: b.amount - spent, ratio: b.amount > 0 ? spent / b.amount : 0 };
        })
        .sort((a, b) => (a.category === '' ? -1 : b.category === '' ? 1 : b.ratio - a.ratio));
}

export interface DailyAllowance {
    /** Monthly budget spread evenly over the month */
    base: number;
    /** What is left for today: (budget − spent before today) / days left including today */
    today: number;
    spentToday: number;
    daysLeft: number;
}

/** Daily budget for `today` (a date in `month`); null without an overall budget. */
export function dailyAllowance(monthlyBudget: number, month: string, days: ReadonlyMap<string, DayStat>, today: string): DailyAllowance | null {
    if (!(monthlyBudget > 0)) return null;
    const total = daysInMonth(month);
    const base = monthlyBudget / total;
    if (monthOf(today) !== month) return { base, today: base, spentToday: 0, daysLeft: today < `${month}-01` ? total : 0 };
    let before = 0;
    for (const d of days.values()) if (monthOf(d.date) === month && d.date < today) before += d.budgetSpent;
    const daysLeft = total - Number(today.slice(8, 10)) + 1;
    return { base, today: (monthlyBudget - before) / daysLeft, spentToday: days.get(today)?.budgetSpent ?? 0, daysLeft };
}

// ---------------- debts ----------------

export interface DebtSummary {
    name: string;
    /** TWD; positive = they owe me, negative = I owe them */
    balance: number;
    lent: number;
    collected: number;
    borrowed: number;
    repaid: number;
    writtenOff: number;
    lastTime: string;
    count: number;
}

/** What each person or group owes me (or I owe them), in TWD at each entry's rate. */
export function debtsByCounterparty(entries: readonly LedgerEntry[], fx: FxRates): DebtSummary[] {
    const map = new Map<string, DebtSummary>();
    for (const e of entries) {
        if (!['lend', 'collect', 'borrow', 'repay', 'writeoff'].includes(e.type) || !e.counterparty) continue;
        const d = map.get(e.counterparty) ?? { name: e.counterparty, balance: 0, lent: 0, collected: 0, borrowed: 0, repaid: 0, writtenOff: 0, lastTime: '', count: 0 };
        const v = entryTWD(e, fx);
        switch (e.type) {
            case 'lend': d.lent += v; d.balance += v; break;
            case 'collect': d.collected += v; d.balance -= v; break;
            case 'borrow': d.borrowed += v; d.balance -= v; break;
            case 'repay': d.repaid += v; d.balance += v; break;
            case 'writeoff': d.writtenOff += v; d.balance -= v; break;
        }
        d.count++;
        if (e.time > d.lastTime) d.lastTime = e.time;
        map.set(e.counterparty, d);
    }
    for (const d of map.values()) if (Math.abs(d.balance) < 0.005) d.balance = 0;
    return [...map.values()].sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance) || b.lastTime.localeCompare(a.lastTime));
}

// ---------------- piggy banks ----------------

export interface PiggyProgress {
    saved: number;
    ratio: number;
    remaining: number;
    /** To reach the target by its date, per month (null without a date or once reached) */
    perMonth: number | null;
}

export function piggyProgress(
    piggy: PiggyBank,
    entries: readonly LedgerEntry[],
    balances: ReadonlyMap<string, number>,
    accounts: readonly LedgerAccount[],
    fx: FxRates,
    today: string,
): PiggyProgress {
    let saved = 0;
    const account = piggy.accountId ? accounts.find(a => a.id === piggy.accountId) : undefined;
    if (account) {
        saved = inCurrency(balances.get(account.id) ?? 0, account.currency, currentRate(account.currency, fx), piggy.currency, fx);
    } else {
        for (const e of entries) {
            if (e.type === 'save' && e.piggyBankId === piggy.id) saved += inCurrency(e.amount, e.currency, entryRate(e, fx), piggy.currency, fx);
        }
    }
    const remaining = Math.max(piggy.target - saved, 0);
    let perMonth: number | null = null;
    if (piggy.targetDate && remaining > 0) {
        const months = (Number(piggy.targetDate.slice(0, 4)) - Number(today.slice(0, 4))) * 12
            + Number(piggy.targetDate.slice(5, 7)) - Number(today.slice(5, 7)) + (piggy.targetDate.slice(8) >= today.slice(8) ? 1 : 0);
        perMonth = remaining / Math.max(months, 1);
    }
    return { saved, ratio: piggy.target > 0 ? saved / piggy.target : 0, remaining, perMonth };
}

// ---------------- net worth ----------------

export interface StockSide {
    /** Market value of the stock holdings per market, TWD */
    byMarket: Partial<Record<Market, number>>;
    /** Stock mode's cash in TWD when the ledger has no cash / bank accounts (else 0: those accounts are that cash) */
    cashTWD: number;
}

export interface AccountLine { account: LedgerAccount; balance: number; balanceTWD: number; replacedByStocks: boolean }

export interface LedgerNetWorth {
    accounts: AccountLine[];
    /** Sum of account balances (stock-linked investment accounts left out) */
    accountsTWD: number;
    liquidTWD: number;          // cash, bank, e-wallet
    creditCardTWD: number;      // negative = owed; shown, but not part of totalTWD
    receivableTWD: number;
    payableTWD: number;         // positive number
    stocksTWD: number;
    stockCashTWD: number;
    /** Accounts (credit cards left out: an unpaid bill counts when it is paid) + debts + stocks */
    totalTWD: number;
}

export function ledgerNetWorth({ accounts, entries, fx, stock }: {
    accounts: readonly LedgerAccount[];
    entries: readonly LedgerEntry[];
    fx: FxRates;
    stock: StockSide | null;
}): LedgerNetWorth {
    const balances = accountBalances(accounts, entries, fx);
    const lines: AccountLine[] = accounts.map(account => {
        const balance = balances.get(account.id) ?? 0;
        return {
            account,
            balance,
            balanceTWD: balance * currentRate(account.currency, fx),
            replacedByStocks: !!stock && account.type === 'investment' && !!account.linkedMarket,
        };
    });
    const counted = lines.filter(l => !l.replacedByStocks);
    const sum = (pred: (l: AccountLine) => boolean) => counted.filter(pred).reduce((s, l) => s + l.balanceTWD, 0);
    const debts = debtsByCounterparty(entries, fx);
    const receivableTWD = debts.filter(d => d.balance > 0).reduce((s, d) => s + d.balance, 0);
    const payableTWD = -debts.filter(d => d.balance < 0).reduce((s, d) => s + d.balance, 0);
    const stocksTWD = stock ? Object.values(stock.byMarket).reduce((s, v) => s + (v ?? 0), 0) : 0;
    const stockCashTWD = stock ? stock.cashTWD : 0;
    const accountsTWD = sum(() => true);
    return {
        accounts: lines,
        accountsTWD,
        liquidTWD: sum(l => ['cash', 'bank', 'e_wallet'].includes(l.account.type)),
        creditCardTWD: sum(l => l.account.type === 'credit_card'),
        receivableTWD,
        payableTWD,
        stocksTWD,
        stockCashTWD,
        totalTWD: accountsTWD - sum(l => l.account.type === 'credit_card') + receivableTWD - payableTWD + stocksTWD + stockCashTWD,
    };
}

/** Ledger-only net worth (accounts without stock-linked ones and credit cards, plus debts) at each month end, at today's rates. */
export function netWorthHistory(accounts: readonly LedgerAccount[], entries: readonly LedgerEntry[], fx: FxRates, lastMonth: string, count: number) {
    const map = new Map(accounts.map(a => [a.id, a]));
    const skip = new Set(accounts.filter(a => (a.type === 'investment' && a.linkedMarket) || a.type === 'credit_card').map(a => a.id));
    const balances = new Map(accounts.map(a => [a.id, a.openingBalance]));
    let debt = 0;
    const months = Array.from({ length: count }, (_, i) => addMonths(lastMonth, i - count + 1));
    const sorted = sortEntries(entries);
    const out: { month: string; netWorth: number }[] = [];
    let i = 0;
    const total = () => {
        let s = debt;
        for (const [id, b] of balances) if (!skip.has(id)) s += b * currentRate(map.get(id)!.currency, fx);
        return s;
    };
    for (const month of months) {
        const end = `${month}-31 23:59:59`;
        while (i < sorted.length && sorted[i].time <= end) {
            const e = sorted[i++];
            for (const [id, d] of accountDeltas(e, map, fx)) balances.set(id, (balances.get(id) ?? 0) + d);
            const v = entryTWD(e, fx);
            if (e.type === 'lend' || e.type === 'repay') debt += v;
            else if (e.type === 'collect' || e.type === 'borrow' || e.type === 'writeoff') debt -= v;
        }
        out.push({ month, netWorth: total() });
    }
    return out;
}

/** Cash that went into (out) and came back from (in) investments in a month, TWD, seen from the non-investment accounts. */
export function investmentCashFlow(entries: readonly LedgerEntry[], accounts: readonly LedgerAccount[], fx: FxRates, month: string): { out: number; in: number } {
    const map = new Map(accounts.filter(a => !(a.type === 'investment' && a.linkedMarket)).map(a => [a.id, a]));
    let out = 0, inflow = 0;
    for (const e of entries) {
        if (!e.investment || monthOf(e.time) !== month) continue;
        for (const [id, d] of accountDeltas(e, map, fx)) {
            const twd = d * currentRate(map.get(id)!.currency, fx);
            if (twd < 0) out -= twd; else inflow += twd;
        }
    }
    return { out, in: inflow };
}

/** Categories used so far for a kind of entry, most used first, with their subcategories. */
export function categoryOptions(entries: readonly LedgerEntry[], type: 'expense' | 'income'): { category: string; count: number; subcategories: string[] }[] {
    const map = new Map<string, { count: number; subs: Map<string, number> }>();
    for (const e of entries) {
        if (e.type !== type || !e.category || e.tradeId) continue;
        const c = map.get(e.category) ?? { count: 0, subs: new Map() };
        c.count++;
        if (e.subcategory) c.subs.set(e.subcategory, (c.subs.get(e.subcategory) ?? 0) + 1);
        map.set(e.category, c);
    }
    return [...map].map(([category, c]) => ({
        category,
        count: c.count,
        subcategories: [...c.subs].sort((a, b) => b[1] - a[1]).map(([s]) => s),
    })).sort((a, b) => b.count - a.count);
}
