import type { EntryType, LedgerCurrency, LedgerEntry } from '../../types/ledger';

// Shared look of the 生活記帳 mode: green where the stock mode is blue.

export const LEDGER_ACCENT = {
    button: 'bg-emerald-600 hover:bg-emerald-700 text-white focus:ring-emerald-500',
    soft: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
    ring: 'focus:ring-emerald-500',
    text: 'text-emerald-600 dark:text-emerald-400',
    hero: 'bg-white dark:bg-gray-800 border border-gray-200/80 dark:border-gray-700/70',
} as const;

/** Sign and color of an entry's amount as shown in lists. */
export function entryDisplay(e: LedgerEntry): { sign: '+' | '−' | '' ; className: string } {
    switch (e.type) {
        case 'income':
        case 'collect':
        case 'borrow':
            return { sign: '+', className: 'text-sky-600 dark:text-sky-400' };
        case 'expense':
        case 'lend':
        case 'repay':
            return { sign: '−', className: 'text-gray-900 dark:text-gray-100' };
        case 'adjust':
        case 'save':
            return { sign: e.amount >= 0 ? '+' : '−', className: 'text-gray-500 dark:text-gray-400' };
        case 'writeoff':
            return { sign: '', className: 'text-gray-500 dark:text-gray-400' };
        default:
            return { sign: '', className: 'text-gray-700 dark:text-gray-300' };
    }
}

export const TYPE_BADGE_CLASS: Record<EntryType, string> = {
    expense: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300',
    income: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
    transfer: 'bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300',
    lend: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    collect: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    borrow: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300',
    repay: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300',
    writeoff: 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300',
    adjust: 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300',
    save: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
};

export const currencyDigits = (c: LedgerCurrency) => (c === 'USD' ? 2 : 0);

/** Text field look without a width, for fields sized by their row */
export const fieldClass = 'rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent';
export const inputClass = `w-full ${fieldClass}`;
export const labelClass = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
export const weekdayOf = (date: string) => WEEKDAY[new Date(`${date}T00:00:00`).getDay()];

export type LedgerView =
    | 'ledger_overview' | 'ledger_calendar' | 'ledger_analysis' | 'ledger_entries' | 'ledger_accounts' | 'ledger_debts'
    | 'ledger_budget' | 'ledger_recurring' | 'ledger_piggy' | 'ledger_checks' | 'ledger_import';

export const LEDGER_VIEWS: { id: LedgerView; label: string }[] = [
    { id: 'ledger_overview', label: '總覽' },
    { id: 'ledger_calendar', label: '收支月曆' },
    { id: 'ledger_analysis', label: '收支分析' },
    { id: 'ledger_entries', label: '明細' },
    { id: 'ledger_accounts', label: '帳戶' },
    { id: 'ledger_debts', label: '借貸' },
    { id: 'ledger_budget', label: '預算' },
    { id: 'ledger_recurring', label: '固定收支' },
    { id: 'ledger_piggy', label: '存錢筒' },
    { id: 'ledger_checks', label: '帳務檢查' },
    { id: 'ledger_import', label: '匯入與設定' },
];

/** The topbar's 記一筆 button (in App) asks LedgerApp to open the entry form. */
export const NEW_ENTRY_EVENT = 'sduck:new-ledger-entry';

/** Tabs of 帳務檢查. */
export type CheckTab = 'auto' | 'holdings' | 'bank';
const CHECK_TAB_EVENT = 'sduck:ledger-check';
let requested: CheckTab | null = null;

/** Opens a tab of 帳務檢查 from elsewhere; the page may not be mounted yet, so the request waits. */
export function requestCheck(tab: CheckTab): void {
    requested = tab;
    window.dispatchEvent(new Event(CHECK_TAB_EVENT));
}
export function onRequestCheck(open: (tab: CheckTab) => void): () => void {
    const take = () => { if (requested) { const tab = requested; requested = null; open(tab); } };
    take();
    window.addEventListener(CHECK_TAB_EVENT, take);
    return () => window.removeEventListener(CHECK_TAB_EVENT, take);
}
