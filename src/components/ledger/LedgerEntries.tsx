import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { EntryType } from '../../types/ledger';
import { ENTRY_TYPES, ENTRY_TYPE_LABEL } from '../../types/ledger';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { Card } from '../ui/Card';
import { earnedTWD, sortEntries, spentTWD } from '../../utils/ledger';
import { EntryList } from './EntryList';

const PAGE = 100;
const selectClass = 'text-sm border rounded-md px-2 py-1.5 bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-1 focus:ring-emerald-500';

/** Every entry, newest first, with search and filters. */
export const LedgerEntries: React.FC = () => {
    const { entries, accounts, fx } = useLedger();
    const amounts = usePrivacy();
    const [query, setQuery] = useState('');
    const [type, setType] = useState<EntryType | 'ALL'>('ALL');
    const [accountId, setAccountId] = useState('ALL');
    const [month, setMonth] = useState('');
    const [page, setPage] = useState(0);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        return sortEntries(entries).reverse().filter(e =>
            (type === 'ALL' || e.type === type)
            && (accountId === 'ALL' || e.accountId === accountId || e.toAccountId === accountId)
            && (!month || e.time.startsWith(month))
            && (!q || [e.category, e.subcategory, e.note, e.counterparty, e.time.slice(0, 10), String(e.amount)].some(v => v.toLowerCase().includes(q))));
    }, [entries, query, type, accountId, month]);
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
    const current = Math.min(page, pages - 1);
    const spent = filtered.reduce((s, e) => s + spentTWD(e, fx), 0);
    const earned = filtered.reduce((s, e) => s + earnedTWD(e, fx), 0);
    const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0); };

    return (
        <Card title={`明細（${filtered.length} 筆）`} action={
            <div className="flex flex-wrap items-center gap-2">
                <label className="relative">
                    <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400" />
                    <input value={query} onChange={e => reset(setQuery)(e.target.value)} placeholder="分類、備註、對象、日期" aria-label="搜尋明細" className={`${selectClass} pl-7 w-44`} />
                </label>
                <select value={type} onChange={e => reset(setType)(e.target.value as EntryType | 'ALL')} className={selectClass} aria-label="類型">
                    <option value="ALL">全部類型</option>
                    {ENTRY_TYPES.map(t => <option key={t} value={t}>{ENTRY_TYPE_LABEL[t]}</option>)}
                </select>
                <select value={accountId} onChange={e => reset(setAccountId)(e.target.value)} className={selectClass} aria-label="帳戶">
                    <option value="ALL">全部帳戶</option>
                    {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <input type="month" value={month} onChange={e => reset(setMonth)(e.target.value)} className={selectClass} aria-label="月份" />
            </div>
        } className="">
            <div className="flex gap-4 text-sm text-gray-600 dark:text-gray-300 mb-3">
                <span>支出 <b className="tabular-nums">{amounts.money(spent, 'TWD')}</b></span>
                <span>收入 <b className="tabular-nums text-sky-600 dark:text-sky-400">{amounts.money(earned, 'TWD')}</b></span>
            </div>
            <EntryList entries={filtered.slice(current * PAGE, (current + 1) * PAGE)} groupByDay empty={entries.length === 0 ? '還沒有記帳資料' : '沒有符合的紀錄'} />
            {pages > 1 && (
                <div className="flex items-center justify-end gap-2 pt-4 text-sm text-gray-600 dark:text-gray-300">
                    <button onClick={() => setPage(Math.max(0, current - 1))} disabled={current === 0} className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40" aria-label="上一頁"><ChevronLeft size={16} /></button>
                    <span className="tabular-nums">{current + 1} / {pages}</span>
                    <button onClick={() => setPage(Math.min(pages - 1, current + 1))} disabled={current >= pages - 1} className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40" aria-label="下一頁"><ChevronRight size={16} /></button>
                </div>
            )}
        </Card>
    );
};
