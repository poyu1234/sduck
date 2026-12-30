import React from 'react';
import { ArrowRight, Trash2 } from 'lucide-react';
import type { LedgerEntry } from '../../types/ledger';
import { ENTRY_TYPE_LABEL, CURRENCY_SYMBOL } from '../../types/ledger';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { dayOf, entryTWD, spentTWD } from '../../utils/ledger';
import { TYPE_BADGE_CLASS, currencyDigits, entryDisplay, weekdayOf } from './ledgerUi';
import { STOCK_ACCOUNT_LABEL, isStockAccountId } from '../../utils/ledgerTrades';
import type { Market } from '../../types';


interface EntryListProps {
    entries: LedgerEntry[];
    /** Day headers with the day's spending */
    groupByDay?: boolean;
    /** Show the time (HH:MM) instead of the date */
    showTime?: boolean;
    /** Extra column, e.g. the running balance of an account */
    trailing?: (e: LedgerEntry) => React.ReactNode;
    empty?: string;
}

/** Entries as compact rows (newest first as given); a click opens the entry form. */
export const EntryList: React.FC<EntryListProps> = ({ entries, groupByDay = false, showTime = true, trailing, empty = '沒有紀錄' }) => {
    const { fx } = useLedger();
    const amounts = usePrivacy();
    if (entries.length === 0) return <div className="py-6 text-center text-sm text-gray-500 dark:text-gray-400">{empty}</div>;

    if (!groupByDay) {
        return <div className="divide-y divide-gray-100 dark:divide-gray-700/60">{entries.map(e => <EntryRow key={e.id} entry={e} showTime={showTime} trailing={trailing} />)}</div>;
    }
    const days: { date: string; list: LedgerEntry[] }[] = [];
    for (const e of entries) {
        const date = dayOf(e.time);
        if (days.length === 0 || days[days.length - 1].date !== date) days.push({ date, list: [] });
        days[days.length - 1].list.push(e);
    }
    return (
        <div className="space-y-3">
            {days.map(({ date, list }) => {
                const spent = list.reduce((s, e) => s + spentTWD(e, fx), 0);
                return (
                    <div key={date}>
                        <div className="flex items-center justify-between px-1 pb-1 text-xs font-medium text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-700/60">
                            <span>{date}（{weekdayOf(date)}）</span>
                            {spent > 0 && <span className="tabular-nums">支出 {amounts.money(spent, 'TWD')}</span>}
                        </div>
                        <div className="divide-y divide-gray-100 dark:divide-gray-700/60">
                            {list.map(e => <EntryRow key={e.id} entry={e} showTime={showTime} trailing={trailing} />)}
                        </div>
                    </div>
                );
            })}
        </div>
    );
};

const EntryRow: React.FC<{ entry: LedgerEntry; showTime: boolean; trailing?: (e: LedgerEntry) => React.ReactNode }> = ({ entry: e, showTime, trailing }) => {
    const { accountById, fx, openEntry, deleteEntries } = useLedger();
    const amounts = usePrivacy();
    const { sign, className } = entryDisplay(e);
    const nameOf = (id: string) => (isStockAccountId(id) ? STOCK_ACCOUNT_LABEL[id.slice(6) as Market] : accountById.get(id)?.name ?? '（已刪除帳戶）');
    const from = e.accountId ? nameOf(e.accountId) : '';
    const to = e.toAccountId ? nameOf(e.toAccountId) : '';
    const title = e.tradeId ? e.note : e.type === 'transfer'
        ? (e.category === 'repay' ? '繳卡費' : '轉帳')
        : ['lend', 'collect', 'borrow', 'repay', 'writeoff'].includes(e.type)
            ? `${ENTRY_TYPE_LABEL[e.type]}・${e.counterparty}`
            : e.type === 'adjust' ? '餘額校正' : e.type === 'save' ? '存錢筒' : [e.category, e.subcategory].filter(Boolean).join('・') || '未分類';
    const value = Math.abs(e.amount);
    return (
        <div
            role="button"
            tabIndex={0}
            onClick={() => openEntry(e)}
            onKeyDown={ev => { if (ev.key === 'Enter') openEntry(e); }}
            className="group flex items-center gap-3 px-1 py-2 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/40 rounded-md"
        >
            <span className={`shrink-0 w-11 text-center text-[10px] font-medium rounded px-1 py-0.5 ${e.investment ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300' : TYPE_BADGE_CLASS[e.type]}`} title={e.investment ? '投資相關的金流：影響帳戶餘額，但不算生活收支' : undefined}>{e.tradeId ? '投資' : ENTRY_TYPE_LABEL[e.type]}</span>
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-sm text-gray-900 dark:text-gray-100 truncate">
                    <span className="truncate">{title}</span>
                    {e.excludeFromBudget && <span className="shrink-0 text-[10px] text-gray-500 dark:text-gray-400" title="不計入預算">不計預算</span>}
                </div>
                <div className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400 truncate">
                    <span className="tabular-nums shrink-0">{showTime ? e.time.slice(11, 16) : `${dayOf(e.time)}（${weekdayOf(dayOf(e.time))}）`}</span>
                    {from && <span className="truncate">・{from}</span>}
                    {to && <><ArrowRight size={11} className="shrink-0" /><span className="truncate">{to}</span></>}
                    {e.note && !e.tradeId && <span className="truncate privacy-blur">・{e.note}</span>}
                    {e.investment && !e.tradeId && <span className="shrink-0 text-[10px] text-blue-500">・投資金流</span>}
                </div>
            </div>
            <div className="text-right shrink-0">
                <div className={`text-sm font-medium tabular-nums ${className}`}>
                    {sign}{amounts.money(value, e.currency, currencyDigits(e.currency))}
                </div>
                {e.currency !== 'TWD' && !amounts.hidden && (
                    <div className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums" title={e.exchangeRate ? `匯率 ${e.exchangeRate}` : '以今日匯率換算'}>
                        ≈ NT${Math.round(Math.abs(entryTWD(e, fx))).toLocaleString()}
                    </div>
                )}
                {e.type === 'transfer' && e.fee > 0 && <div className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">手續費 {CURRENCY_SYMBOL[e.currency]}{e.fee}</div>}
            </div>
            {trailing && <div className="shrink-0 w-24 text-right">{trailing(e)}</div>}
            {!e.tradeId && <button
                onClick={ev => { ev.stopPropagation(); deleteEntries([e.id]); }}
                className="shrink-0 text-gray-300 hover:text-red-500 dark:text-gray-600 dark:hover:text-red-400 opacity-0 group-hover:opacity-100 focus:opacity-100"
                aria-label={`刪除 ${e.time} ${title}`}
                title="刪除（可復原）"
            >
                <Trash2 size={14} />
            </button>}
        </div>
    );
};
