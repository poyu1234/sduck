import type { ElementType } from 'react';
import {
    ArrowLeftRight, CalendarDays, ChartColumnBig, FileUp, HandCoins, LayoutDashboard, Newspaper, PieChart, PiggyBank,
    ReceiptText, Repeat, Settings, ShieldCheck, SlidersHorizontal, Target, TrendingUp, Wallet,
} from 'lucide-react';
import { LEDGER_VIEWS, type LedgerView } from '../ledger/ledgerUi';

export type AppMode = 'invest' | 'ledger';
export type AppView = 'overview' | 'diversification' | 'returns' | 'strategy' | 'news' | 'transactions' | 'journal' | 'settings';

export interface NavItem {
    id: string;
    label: string;
    icon: ElementType;
    /** What the page answers; the command palette searches it too */
    hint?: string;
}

export const INVEST_NAV: (NavItem & { id: AppView })[] = [
    { id: 'overview', label: '資產總覽', icon: LayoutDashboard, hint: '淨值走勢 持股 市場狀態 近期事件' },
    { id: 'diversification', label: '分散與風險', icon: PieChart, hint: '產業 相關性 波動 風險貢獻' },
    { id: 'returns', label: '損益與股利', icon: TrendingUp, hint: '績效檢討 存股健檢 股利收入' },
    { id: 'strategy', label: '策略工具', icon: SlidersHorizontal, hint: '再平衡 壓力測試 長期試算' },
    { id: 'news', label: '新聞', icon: Newspaper },
    { id: 'transactions', label: '交易紀錄', icon: ArrowLeftRight, hint: '新增交易 匯入對帳單' },
    { id: 'journal', label: '日曆與日誌', icon: CalendarDays, hint: '投資論點 週檢討 月檢討' },
    { id: 'settings', label: '資料與設定', icon: Settings, hint: '備份 匯率 交易前檢查規則 資料修復' },
];

const LEDGER_ICONS: Record<LedgerView, ElementType> = {
    ledger_overview: LayoutDashboard, ledger_calendar: CalendarDays, ledger_analysis: ChartColumnBig, ledger_entries: ReceiptText,
    ledger_accounts: Wallet, ledger_debts: HandCoins, ledger_budget: Target, ledger_recurring: Repeat, ledger_piggy: PiggyBank,
    ledger_checks: ShieldCheck, ledger_import: FileUp,
};
export const LEDGER_NAV: (NavItem & { id: LedgerView })[] = LEDGER_VIEWS.map(v => ({ ...v, icon: LEDGER_ICONS[v.id] }));

/** The four pages a phone's bottom bar has room for */
export const MOBILE_NAV: Record<AppMode, string[]> = {
    invest: ['overview', 'returns', 'transactions', 'journal'],
    ledger: ['ledger_overview', 'ledger_calendar', 'ledger_analysis', 'ledger_accounts'],
};

/** Views of older versions, kept in localStorage */
const LEGACY_VIEWS: Record<string, AppView> = { analysis: 'returns', insights: 'returns' };
export const resolveView = (stored: string): AppView =>
    LEGACY_VIEWS[stored] ?? INVEST_NAV.find(n => n.id === stored)?.id ?? 'overview';

export const MODE_LABEL: Record<AppMode, string> = { invest: '投資', ledger: '記帳' };

/** Accent of each mode, so the two never look alike */
export const MODE_STYLE = {
    invest: {
        active: 'bg-blue-100/70 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200',
        solid: 'bg-blue-600 text-white',
        text: 'text-blue-600 dark:text-blue-300',
    },
    ledger: {
        active: 'bg-emerald-100/70 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200',
        solid: 'bg-emerald-600 text-white',
        text: 'text-emerald-600 dark:text-emerald-300',
    },
} as const;

/** ⌘K, or the search button */
export const OPEN_PALETTE_EVENT = 'sduck:open-palette';
export const openPalette = () => window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
