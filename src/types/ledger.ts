import type { Market } from './index';

// ------------------------------------------------------------
// Day-to-day bookkeeping (生活記帳). Separate tables from the investment
// trades; the net-worth view adds the stock portfolio's market value.
// ------------------------------------------------------------

export const LEDGER_CURRENCIES = ['TWD', 'USD', 'JPY'] as const;
export type LedgerCurrency = typeof LEDGER_CURRENCIES[number];

export const ACCOUNT_TYPES = ['cash', 'bank', 'credit_card', 'e_wallet', 'investment', 'other'] as const;
export type AccountType = typeof ACCOUNT_TYPES[number];

export interface LedgerAccount {
    id: string;
    name: string;
    type: AccountType;
    /** Balance currency; entries in another currency are converted through TWD */
    currency: LedgerCurrency;
    /** Balance before the first entry (account currency) */
    openingBalance: number;
    /** Credit cards: the limit, in the account currency */
    creditLimit?: number;
    /** Investment accounts standing for a stock market: net worth uses the
     *  stock mode's market value for it instead of the recorded balance */
    linkedMarket?: Market;
    archived: boolean;
    sortOrder: number;
    note: string;
    createdAt: number;
}

/**
 * - expense / income: money out of / into `accountId`
 * - transfer: `amount` leaves `accountId` (fee included), `toAmount`
 *   (in `toCurrency`, default `currency`) arrives in `toAccountId`
 * - lend: I pay for / give money to `counterparty` (they owe me)
 * - collect: `counterparty` pays me back
 * - borrow: `counterparty` pays for me / gives me money (I owe them)
 * - repay: I pay `counterparty` back
 * - writeoff: settles a debt without money moving: amount > 0 turns what
 *   they owe me into my own expense, amount < 0 turns what I owe into income
 * - adjust: balance correction of `accountId` (signed)
 * - save: puts money aside in piggy bank `piggyBankId` (signed; no balance change)
 */
export const ENTRY_TYPES = ['expense', 'income', 'transfer', 'lend', 'collect', 'borrow', 'repay', 'writeoff', 'adjust', 'save'] as const;
export type EntryType = typeof ENTRY_TYPES[number];

export interface LedgerEntry {
    id: string;
    /** Local time, "YYYY-MM-DD HH:MM:SS" */
    time: string;
    type: EntryType;
    accountId?: string;
    toAccountId?: string;
    /** Positive, except for adjust / save / writeoff, where the sign carries meaning */
    amount: number;
    toAmount?: number;
    toCurrency?: LedgerCurrency;
    /** Transfer fee (already inside `amount`), counted as spending */
    fee: number;
    currency: LedgerCurrency;
    /** TWD per unit of `currency` at the time; absent for TWD (or unknown: today's rate is used) */
    exchangeRate?: number;
    category: string;
    subcategory: string;
    /** Person or group on the other side of a lend / borrow / collect / repay / writeoff */
    counterparty: string;
    piggyBankId?: string;
    note: string;
    /** Left out of budgets and daily spending (rent, tuition, one-off purchases) */
    excludeFromBudget: boolean;
    /** Stable key of an imported row, so re-importing the same export skips it */
    importKey?: string;
    createdAt: number;
    /** Derived, never stored: the investment trade this entry stands for (read-only in the ledger) */
    tradeId?: string;
    /** Derived, never stored: cash moving to / from investments — it moves balances but
     *  is not living income or spending (the stock mode owns investment results) */
    investment?: boolean;
}

export interface PiggyBank {
    id: string;
    name: string;
    target: number;
    currency: LedgerCurrency;
    targetDate?: string;
    /** Saved amount = this account's balance (a dedicated savings account);
     *  without one, it is the sum of `save` entries */
    accountId?: string;
    archived: boolean;
    note: string;
    createdAt: number;
}

/** Monthly budget in TWD; category '' is the overall budget. */
export interface LedgerBudget {
    id: string;
    category: string;
    amount: number;
    createdAt: number;
}

export interface LedgerContact {
    id: string;
    name: string;
    kind: 'person' | 'group';
    /** Group members (names), for splitting */
    members: string[];
    archived: boolean;
    note: string;
    createdAt: number;
}

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
    cash: '現金',
    bank: '銀行',
    credit_card: '信用卡',
    e_wallet: '電子支付／儲值',
    investment: '投資',
    other: '其他',
};

export const ENTRY_TYPE_LABEL: Record<EntryType, string> = {
    expense: '支出',
    income: '收入',
    transfer: '轉帳',
    lend: '借出',
    collect: '收回',
    borrow: '借入',
    repay: '還款',
    writeoff: '結清',
    adjust: '餘額校正',
    save: '存錢筒',
};

export const CURRENCY_SYMBOL: Record<LedgerCurrency, string> = { TWD: 'NT$', USD: 'US$', JPY: '¥' };

/**
 * A fixed income or expense that comes back on a schedule: salary, rent,
 * subscriptions. Nothing is recorded automatically — when an occurrence is
 * due the app asks, and recording creates ordinary entries.
 */
export const RECURRING_FREQUENCIES = ['weekly', 'monthly', 'yearly'] as const;
export type RecurringFrequency = typeof RECURRING_FREQUENCIES[number];

export interface LedgerRecurring {
    id: string;
    name: string;
    type: 'expense' | 'income';
    /** What leaves / enters the account each time (the whole bill, others' shares included) */
    amount: number;
    currency: LedgerCurrency;
    accountId?: string;
    category: string;
    subcategory: string;
    note: string;
    excludeFromBudget: boolean;
    frequency: RecurringFrequency;
    /** Every `interval` weeks / months / years */
    interval: number;
    /** First occurrence; later ones keep its weekday / day of month (clamped to the month's end) */
    startDate: string;
    endDate?: string;
    /** Expenses paid for others too (a shared subscription): each share becomes a `lend`, the rest is my expense */
    shares: { name: string; amount: number }[];
    /** Last occurrence already recorded or skipped */
    lastDate?: string;
    active: boolean;
    createdAt: number;
}

export const FREQUENCY_UNIT: Record<RecurringFrequency, string> = { weekly: '週', monthly: '個月', yearly: '年' };
