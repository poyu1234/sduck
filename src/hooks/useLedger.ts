import { createContext, useContext } from 'react';
import type { LedgerAccount, LedgerBudget, LedgerContact, LedgerEntry, LedgerRecurring, PiggyBank } from '../types/ledger';
import type { Market, Transaction } from '../types';
import type { FxRates, StockSide } from '../utils/ledger';

/** Everything the ledger pages share, computed once by LedgerApp. */
export interface LedgerData {
    accounts: LedgerAccount[];
    entries: LedgerEntry[];
    piggyBanks: PiggyBank[];
    budgets: LedgerBudget[];
    contacts: LedgerContact[];
    recurring: LedgerRecurring[];
    fx: FxRates;
    /** Account id → balance (account currency) */
    balances: Map<string, number>;
    accountById: Map<string, LedgerAccount>;
    /** Stock mode's holdings value per market and cash, for net worth */
    stock: StockSide;
    today: string;
    setAccounts: (fn: (prev: LedgerAccount[]) => LedgerAccount[]) => void;
    setPiggyBanks: (fn: (prev: PiggyBank[]) => PiggyBank[]) => void;
    setBudgets: (fn: (prev: LedgerBudget[]) => LedgerBudget[]) => void;
    setContacts: (fn: (prev: LedgerContact[]) => LedgerContact[]) => void;
    setRecurring: (fn: (prev: LedgerRecurring[]) => LedgerRecurring[]) => void;
    /** Add or replace entries (by id) */
    saveEntries: (entries: LedgerEntry[], message?: string) => void;
    /** Delete with an undo toast */
    deleteEntries: (ids: string[]) => void;
    /** Open the entry form: a new entry with these defaults, or an existing entry */
    openEntry: (draft?: Partial<LedgerEntry> & { split?: boolean }) => void;
    /** Delete a trade of the stock mode, with an undo toast */
    deleteTrade: (id: string) => void;
    /** Go to 交易紀錄: a new trade with these values, or an existing one to edit */
    openTrade: (target: TradeTarget | { id: string }) => void;
}

export type TradeTarget = Pick<Transaction, 'type' | 'ticker' | 'quantity' | 'date'> & { market: Market; price?: number; note?: string };

export const LedgerContext = createContext<LedgerData | null>(null);

export function useLedger(): LedgerData {
    const value = useContext(LedgerContext);
    if (!value) throw new Error('useLedger outside LedgerApp');
    return value;
}
