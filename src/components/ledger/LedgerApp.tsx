import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { LedgerEntry } from '../../types/ledger';
import { getStoreData, useCollection } from '../../services/dataStore';
import { LedgerContext, type LedgerData } from '../../hooks/useLedger';
import { localTime, type FxRates, type StockSide } from '../../utils/ledger';
import { notify } from '../../utils/notify';
import { EntryForm } from './EntryForm';
import { LedgerOverview } from './LedgerOverview';
import { LedgerCalendar } from './LedgerCalendar';
import { LedgerAnalysisView } from './LedgerAnalysisView';
import { LedgerEntries } from './LedgerEntries';
import { LedgerAccounts } from './LedgerAccounts';
import { LedgerDebts } from './LedgerDebts';
import { LedgerBudgets } from './LedgerBudgets';
import { PiggyBanks } from './PiggyBanks';
import { LedgerRecurringView } from './LedgerRecurringView';
import { LedgerChecksView } from './LedgerChecksView';
import { LedgerImport } from './LedgerImport';
import { NEW_ENTRY_EVENT, type LedgerView } from './ledgerUi';

const UNDO_MS = 6000;

interface LedgerAppProps {
    view: LedgerView;
    onNavigate: (view: LedgerView) => void;
    stock: StockSide;
    /** Built once by App (it also needs them for investment cash): stored entries with
     *  investment flows marked plus the cash side of settled trades, and account balances */
    entries: LedgerEntry[];
    balances: Map<string, number>;
    fx: FxRates;
    onDeleteTrade: LedgerData['deleteTrade'];
    onOpenTrade: LedgerData['openTrade'];
}

/** The 生活記帳 mode: shares the ledger with every page and owns the entry form. */
export const LedgerApp: React.FC<LedgerAppProps> = ({ view, onNavigate, stock, entries, balances, fx, onDeleteTrade, onOpenTrade }) => {
    const [accounts, setAccounts] = useCollection('ledgerAccounts');
    const [, setEntries] = useCollection('ledgerEntries');
    const [piggyBanks, setPiggyBanks] = useCollection('piggyBanks');
    const [budgets, setBudgets] = useCollection('ledgerBudgets');
    const [contacts, setContacts] = useCollection('ledgerContacts');
    const [recurring, setRecurring] = useCollection('ledgerRecurring');
    const accountById = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts]);
    const [draft, setDraft] = useState<(Partial<LedgerEntry> & { split?: boolean }) | null>(null);
    const today = localTime().slice(0, 10);

    const saveEntries = useCallback((list: LedgerEntry[], message?: string) => {
        const ids = new Set(list.map(e => e.id));
        setEntries(prev => [...prev.filter(e => !ids.has(e.id)), ...list]);
        if (message) notify(message, { kind: 'success' });
    }, [setEntries]);

    const deleteEntries = useCallback((ids: string[]) => {
        const set = new Set(ids);
        const removed = getStoreData().ledgerEntries.filter(e => set.has(e.id));
        if (removed.length === 0) return;
        setEntries(prev => prev.filter(e => !set.has(e.id)));
        notify(`已刪除 ${removed.length} 筆紀錄`, {
            kind: 'info',
            duration: UNDO_MS,
            action: {
                label: '復原',
                onClick: () => {
                    const present = new Set(getStoreData().ledgerEntries.map(e => e.id));
                    setEntries(prev => [...prev, ...removed.filter(e => !present.has(e.id))]);
                },
            },
        });
    }, [setEntries]);

    const openEntry = useCallback((d?: Partial<LedgerEntry> & { split?: boolean }) => {
        if (d?.tradeId) {
            notify('這筆來自投資模式的交易，請到「投資 → 交易紀錄」修改', { kind: 'info' });
            return;
        }
        setDraft(d ?? {});
    }, []);

    // The topbar's 記一筆 button lives in App
    useEffect(() => {
        const open = () => setDraft({});
        window.addEventListener(NEW_ENTRY_EVENT, open);
        return () => window.removeEventListener(NEW_ENTRY_EVENT, open);
    }, []);

    const value: LedgerData = {
        accounts, entries, piggyBanks, budgets, contacts, recurring, fx, balances, accountById, stock, today,
        setAccounts, setPiggyBanks, setBudgets, setContacts, setRecurring, saveEntries, deleteEntries, openEntry,
        deleteTrade: onDeleteTrade, openTrade: onOpenTrade,
    };
    const navigate = (v: string) => onNavigate(v as LedgerView);

    return (
        <LedgerContext.Provider value={value}>
            {view === 'ledger_overview' && <LedgerOverview onNavigate={navigate} />}
            {view === 'ledger_calendar' && <LedgerCalendar />}
            {view === 'ledger_analysis' && <LedgerAnalysisView onNavigate={navigate} />}
            {view === 'ledger_entries' && <LedgerEntries />}
            {view === 'ledger_accounts' && <LedgerAccounts />}
            {view === 'ledger_debts' && <LedgerDebts />}
            {view === 'ledger_budget' && <LedgerBudgets />}
            {view === 'ledger_recurring' && <LedgerRecurringView />}
            {view === 'ledger_piggy' && <PiggyBanks />}
            {view === 'ledger_checks' && <LedgerChecksView onNavigate={navigate} />}
            {view === 'ledger_import' && <LedgerImport />}

            {draft && <EntryForm key={draft.id ?? 'new'} initial={draft} onClose={() => setDraft(null)} />}
        </LedgerContext.Provider>
    );
};
