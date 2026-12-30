import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { addMonths, dailyAllowance, dailyStats, daysInMonth, dayOf, monthOf, monthStats, sortEntries } from '../../utils/ledger';
import { EntryList } from './EntryList';
import { LEDGER_ACCENT, weekdayOf } from './ledgerUi';

/** Whole number on wide cells, "1.2k" on phone-width cells. */
const DayAmount: React.FC<{ value: number; hidden: boolean; prefix?: string }> = ({ value, hidden, prefix = '' }) => {
    if (hidden) return <>{prefix}••</>;
    const full = Math.round(value).toLocaleString();
    const short = value >= 10000 ? `${Math.round(value / 1000)}k` : value >= 1000 ? `${(value / 1000).toFixed(1)}k` : full;
    return <><span className="sm:hidden">{prefix}{short}</span><span className="hidden sm:inline">{prefix}{full}</span></>;
};

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

/** Month grid of daily spending against the daily budget; a day opens its entries. */
export const LedgerCalendar: React.FC = () => {
    const { entries, budgets, fx, today, openEntry } = useLedger();
    const amounts = usePrivacy();
    const [month, setMonth] = useState(monthOf(today));
    const [selected, setSelected] = useState(today);

    const first = `${month}-01`;
    const last = `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
    const days = useMemo(() => dailyStats(entries, fx, first, last), [entries, fx, first, last]);
    const stats = useMemo(() => monthStats(entries, fx, month), [entries, fx, month]);
    const monthly = budgets.find(b => b.category === '')?.amount ?? 0;
    const allowance = dailyAllowance(monthly, month, days, today);
    const base = allowance?.base ?? null;
    // Without a budget, shade days against this month's median spending day
    const spendingDays = [...days.values()].map(d => d.budgetSpent).filter(v => v > 0).sort((a, b) => a - b);
    const reference = base ?? (spendingDays.length > 0 ? spendingDays[Math.floor(spendingDays.length / 2)] : 0);

    const offset = new Date(`${first}T00:00:00`).getDay();
    const cells: (string | null)[] = [...Array(offset).fill(null), ...Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
    while (cells.length % 7 !== 0) cells.push(null);

    const dayEntries = useMemo(() => sortEntries(entries.filter(e => dayOf(e.time) === selected)).reverse(), [entries, selected]);
    const shade = (spent: number) => {
        if (spent <= 0 || reference <= 0) return '';
        if (spent <= reference) return 'bg-emerald-50 dark:bg-emerald-900/20';
        if (spent <= reference * 2) return 'bg-amber-50 dark:bg-amber-900/20';
        return 'bg-rose-50 dark:bg-rose-900/25';
    };
    const remaining = monthly > 0 ? monthly - stats.budgetSpent : null;

    return (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <Card className="xl:col-span-2" title="收支月曆" action={
                <div className="flex items-center gap-1">
                    <button onClick={() => setMonth(m => addMonths(m, -1))} className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="上個月"><ChevronLeft size={16} /></button>
                    <span className="text-sm font-medium tabular-nums w-20 text-center">{month}</span>
                    <button onClick={() => setMonth(m => addMonths(m, 1))} className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="下個月"><ChevronRight size={16} /></button>
                    {month !== monthOf(today) && <button onClick={() => { setMonth(monthOf(today)); setSelected(today); }} className={`ml-1 text-xs ${LEDGER_ACCENT.text}`}>本月</button>}
                </div>
            }>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4 text-sm">
                    <Stat label="本月支出" value={amounts.money(stats.spent, 'TWD')} sub={stats.spent !== stats.budgetSpent ? `計入預算 ${amounts.money(stats.budgetSpent, 'TWD')}` : undefined} />
                    <Stat label="本月收入" value={amounts.money(stats.income, 'TWD')} />
                    <Stat label="預算剩餘" value={remaining === null ? '未設定' : amounts.money(remaining, 'TWD')} tone={remaining !== null && remaining < 0 ? 'bad' : undefined} sub={monthly > 0 ? `月預算 ${amounts.money(monthly, 'TWD')}` : undefined} />
                    <Stat
                        label={month === monthOf(today) ? '今天還能花' : '每日預算'}
                        value={allowance ? amounts.money(month === monthOf(today) ? allowance.today - allowance.spentToday : allowance.base, 'TWD') : '-'}
                        tone={allowance && month === monthOf(today) && allowance.today - allowance.spentToday < 0 ? 'bad' : undefined}
                        sub={allowance && month === monthOf(today) ? `今日額度 ${amounts.money(allowance.today, 'TWD')}・剩 ${allowance.daysLeft} 天` : base ? `平均每天 ${amounts.money(base, 'TWD')}` : undefined}
                    />
                </div>

                <div className="grid grid-cols-7 gap-1 text-center text-xs text-gray-500 dark:text-gray-400 mb-1">
                    {WEEK.map(w => <div key={w} className={w === '日' || w === '六' ? 'text-rose-400' : ''}>{w}</div>)}
                </div>
                <div className="grid grid-cols-7 gap-1">
                    {cells.map((date, i) => {
                        if (!date) return <div key={`blank-${i}`} />;
                        const d = days.get(date);
                        const isToday = date === today;
                        const isSelected = date === selected;
                        const over = base !== null && d && d.budgetSpent > base;
                        return (
                            <button
                                key={date}
                                onClick={() => setSelected(date)}
                                aria-pressed={isSelected}
                                aria-label={`${date} 支出 ${d ? Math.round(d.spent) : 0}`}
                                className={`min-h-[3.75rem] sm:min-h-[4.5rem] rounded-lg p-1 sm:p-1.5 text-left flex flex-col border transition-colors ${shade(d?.budgetSpent ?? 0)}
                                    ${isSelected ? 'border-emerald-500 ring-1 ring-emerald-500' : 'border-gray-100 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-500'}
                                    ${date > today ? 'opacity-50' : ''}`}
                            >
                                <span className={`text-xs ${isToday ? 'inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-600 text-white' : 'text-gray-500 dark:text-gray-400'}`}>{Number(date.slice(8))}</span>
                                {d && d.spent > 0 && (
                                    <span className={`mt-auto text-[11px] sm:text-xs font-medium tabular-nums truncate ${over ? 'text-rose-600 dark:text-rose-400' : 'text-gray-800 dark:text-gray-100'}`}>
                                        <DayAmount value={d.spent} hidden={amounts.hidden} />
                                    </span>
                                )}
                                {d && d.income > 0 && (
                                    <span className="text-[10px] tabular-nums text-sky-600 dark:text-sky-400 truncate"><DayAmount value={d.income} hidden={amounts.hidden} prefix="+" /></span>
                                )}
                            </button>
                        );
                    })}
                </div>
                <div className="flex flex-wrap gap-3 mt-3 text-[11px] text-gray-500 dark:text-gray-400">
                    <Legend className="bg-emerald-50 dark:bg-emerald-900/20" label={base ? '在每日預算內' : '低於本月中位數'} />
                    <Legend className="bg-amber-50 dark:bg-amber-900/20" label={base ? '超過每日預算' : '高於中位數'} />
                    <Legend className="bg-rose-50 dark:bg-rose-900/25" label={base ? '超過兩倍' : '高於兩倍'} />
                    <span>金額為台幣支出（含手續費、分攤），藍字為收入</span>
                </div>
            </Card>

            <Card title={`${selected}（${weekdayOf(selected)}）`} action={
                <Button size="sm" className={LEDGER_ACCENT.button} onClick={() => openEntry({ time: `${selected} ${selected === today ? new Date().toTimeString().slice(0, 8) : '12:00:00'}` })}>
                    <Plus size={14} className="mr-1" /> 記一筆
                </Button>
            }>
                {(() => {
                    const d = days.get(selected);
                    return d ? (
                        <div className="flex gap-4 text-sm mb-3 text-gray-600 dark:text-gray-300">
                            <span>支出 <b className="tabular-nums">{amounts.money(d.spent, 'TWD')}</b></span>
                            {d.income > 0 && <span>收入 <b className="tabular-nums text-sky-600 dark:text-sky-400">{amounts.money(d.income, 'TWD')}</b></span>}
                            {base !== null && <span className={d.budgetSpent > base ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}>{d.budgetSpent > base ? '超出' : '低於'}每日預算 {amounts.money(Math.abs(d.budgetSpent - base), 'TWD')}</span>}
                        </div>
                    ) : null;
                })()}
                <EntryList entries={dayEntries} empty="這天沒有紀錄" />
            </Card>
        </div>
    );
};

const Stat: React.FC<{ label: string; value: string; sub?: string; tone?: 'bad' }> = ({ label, value, sub, tone }) => (
    <div className="rounded-lg bg-gray-50 dark:bg-gray-700/40 px-3 py-2 min-w-0">
        <div className="text-[11px] text-gray-500 dark:text-gray-400">{label}</div>
        <div className={`font-semibold tabular-nums truncate ${tone === 'bad' ? 'text-rose-600 dark:text-rose-400' : 'text-gray-900 dark:text-gray-100'}`}>{value}</div>
        {sub && <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">{sub}</div>}
    </div>
);

const Legend: React.FC<{ className: string; label: string }> = ({ className, label }) => (
    <span className="flex items-center gap-1"><span className={`inline-block w-3 h-3 rounded border border-gray-200 dark:border-gray-600 ${className}`} />{label}</span>
);
