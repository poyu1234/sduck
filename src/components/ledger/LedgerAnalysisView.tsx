import React, { useMemo, useState } from 'react';
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { LedgerEntry } from '../../types/ledger';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { useChartTheme, useTheme } from '../../hooks/useTheme';
import { getColorClass } from '../../utils/format';
import { addMonths, daysInMonth, monthOf } from '../../utils/ledger';
import { monthAnalysis, type CategoryTrend } from '../../utils/ledgerAnalysis';
import { STOCK_ACCOUNT_LABEL, isStockAccountId } from '../../utils/ledgerTrades';
import type { Market } from '../../types';
import { Card } from '../ui/Card';
import { LEDGER_ACCENT, fieldClass } from './ledgerUi';
import { LEDGER, SERIES } from '../../utils/palette';

const formatK = (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)));
const pct = (r: number) => `${Math.round(r * 100)}%`;
const SERIES_LABEL: Record<string, string> = { income: '收入', spent: '支出', net: '結餘' };

/** ▲12% / ▼8% against a baseline, in the up / down colors of the color mode; null without a baseline. */
const Change: React.FC<{ value: number; base: number; className?: string }> = ({ value, base, className = '' }) => {
    const { colorMode } = useTheme();
    if (!(base > 0)) return null;
    const r = value / base - 1;
    if (Math.abs(r) < 0.005) return <span className={`text-gray-500 dark:text-gray-400 ${className}`}>持平</span>;
    return <span className={`${getColorClass(r, colorMode)} ${className}`}>{r > 0 ? '▲' : '▼'}{Math.round(Math.abs(r) * 100)}%</span>;
};

/** 收支分析: one month's income and spending by category, against last month, the 3 months before and the budget. */
export const LedgerAnalysisView: React.FC<{ onNavigate: (view: string) => void }> = ({ onNavigate }) => {
    const { entries, budgets, fx, today } = useLedger();
    const amounts = usePrivacy();
    const chart = useChartTheme();
    const { colorMode } = useTheme();
    const thisMonth = monthOf(today);
    const [month, setMonth] = useState(thisMonth);
    const [open, setOpen] = useState<Set<string>>(() => new Set());

    const a = useMemo(() => monthAnalysis(entries, fx, month, budgets), [entries, fx, month, budgets]);
    const topMovers = new Set(a.changes.slice(0, 3).map(c => c.category));
    const maxCat = a.categories[0]?.spent ?? 0;
    const maxIncome = a.incomeCategories[0]?.income ?? 0;
    const empty = a.spent === 0 && a.income === 0;
    const dayShare = month === thisMonth ? Number(today.slice(8, 10)) / daysInMonth(month) : month < thisMonth ? 1 : 0;
    const toggle = (cat: string) => setOpen(prev => {
        const next = new Set(prev);
        if (next.has(cat)) next.delete(cat); else next.add(cat);
        return next;
    });

    if (entries.length === 0) {
        return (
            <Card title="收支分析">
                <div className="text-sm text-gray-600 dark:text-gray-300 space-y-3">
                    <p>還沒有任何記帳資料，記下收入與支出之後，這裡會依月份分析分類、趨勢與預算。</p>
                    <button onClick={() => onNavigate('ledger_import')} className={`px-3 py-2 rounded-md text-sm ${LEDGER_ACCENT.button}`}>從 iCost 匯入</button>
                </div>
            </Card>
        );
    }

    return (
        <div className="space-y-6">
            {/* Month switcher */}
            <div className="flex flex-wrap items-center gap-2">
                <button onClick={() => setMonth(m => addMonths(m, -1))} className="p-2 rounded-md border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="上個月"><ChevronLeft size={16} /></button>
                <input
                    type="month"
                    value={month}
                    onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value); }}
                    aria-label="分析月份"
                    className={`${fieldClass} w-40 tabular-nums`}
                />
                <button onClick={() => setMonth(m => addMonths(m, 1))} className="p-2 rounded-md border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="下個月"><ChevronRight size={16} /></button>
                {month !== thisMonth && (
                    <button onClick={() => setMonth(thisMonth)} className={`px-3 py-2 rounded-md text-sm ${LEDGER_ACCENT.soft}`}>回到本月</button>
                )}
                {month === thisMonth && <span className="text-xs text-gray-500 dark:text-gray-400">本月進行中（{pct(dayShare)}）</span>}
            </div>

            {/* Totals */}
            <div className={`rounded-2xl p-5 sm:p-6 ${LEDGER_ACCENT.hero}`}>
                <div className="text-sm text-gray-500 dark:text-gray-400">{month} 收支</div>
                <div className="mt-3 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-4">
                    <Stat label="收入" value={amounts.money(a.income, 'TWD')} hint={`上月 ${amounts.money(a.previous.income, 'TWD')}`} />
                    <Stat label="支出" value={amounts.money(a.spent, 'TWD')} hint={`上月 ${amounts.money(a.previous.spent, 'TWD')}・近 3 月平均 ${amounts.money(a.average3.spent, 'TWD')}`} />
                    <Stat label="結餘" value={amounts.signedMoney(a.net, 'TWD')} hint={`上月 ${amounts.signedMoney(a.previous.net, 'TWD')}`} />
                    <Stat label="儲蓄率" value={a.savingRate === null ? '—' : pct(a.savingRate)} hint={a.savingRate === null ? '這個月沒有收入' : '結餘 ÷ 收入'} />
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mt-4">
                    支出含轉帳手續費與分攤；買賣股票、股利等投資金流不算生活收支。外幣以每筆紀錄的匯率換算成台幣。
                    {a.excludedFromBudget > 0 && <> 其中 {amounts.money(a.excludedFromBudget, 'TWD')} 標記為不計入預算。</>}
                </div>
            </div>

            {empty && (
                <div className="rounded-lg border border-dashed border-gray-300 dark:border-gray-600 px-4 py-3 text-sm text-gray-500 dark:text-gray-400">
                    {month} 沒有收入或支出紀錄。{month > thisMonth ? '這是未來的月份。' : '可以切換到其他月份，或從下方趨勢圖點選月份。'}
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                <Card title="支出分類" className="lg:col-span-3">
                    {a.categories.length === 0 ? <div className="text-sm text-gray-500 dark:text-gray-400">這個月沒有支出</div> : (
                        <div className="space-y-1">
                            {a.categories.map(c => (
                                <CategoryRow key={c.category} c={c} max={maxCat} open={open.has(c.category)} onToggle={() => toggle(c.category)} mover={topMovers.has(c.category)} />
                            ))}
                            <div className="text-[11px] text-gray-500 dark:text-gray-400 pt-2">
                                占比為占本月支出；▲▼ 與上個月同分類比較。點分類展開子分類。
                            </div>
                        </div>
                    )}
                </Card>

                <div className="lg:col-span-2 space-y-6">
                    <Card title="變化最大的分類">
                        {a.changes.length === 0 ? (
                            <div className="text-sm text-gray-500 dark:text-gray-400">前 3 個月沒有支出可以比較</div>
                        ) : (
                            <div className="space-y-2 text-sm">
                                {a.changes.map(c => (
                                    <div key={c.category} className="flex items-baseline justify-between gap-2">
                                        <span className="min-w-0">
                                            <span className="text-gray-700 dark:text-gray-200">{c.category}</span>
                                            <span className="block text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                                                {amounts.money(c.spent, 'TWD')}・平均 {amounts.money(c.avgOfPrevious3Months, 'TWD')}
                                            </span>
                                        </span>
                                        <span className="text-right shrink-0 tabular-nums">
                                            <span className={`font-semibold ${getColorClass(c.delta, colorMode)}`}>{amounts.signedMoney(c.delta, 'TWD')}</span>
                                            <span className="block text-[11px] text-gray-500 dark:text-gray-400">
                                                {c.ratio === null ? '新出現' : c.spent === 0 ? '本月沒有' : `${c.ratio > 0 ? '+' : ''}${Math.round(c.ratio * 100)}%`}
                                            </span>
                                        </span>
                                    </div>
                                ))}
                                <div className="text-[11px] text-gray-500 dark:text-gray-400 pt-1">與前 3 個月平均比較，依差額大小排序。</div>
                            </div>
                        )}
                    </Card>

                    <Card title="收入分類">
                        {a.incomeCategories.length === 0 ? <div className="text-sm text-gray-500 dark:text-gray-400">這個月沒有收入</div> : (
                            <div className="space-y-2">
                                {a.incomeCategories.map(c => (
                                    <div key={c.category} className="text-sm">
                                        <div className="flex items-baseline justify-between gap-2">
                                            <span className="truncate text-gray-700 dark:text-gray-200">{c.category}</span>
                                            <span className="tabular-nums text-sky-600 dark:text-sky-400">
                                                {amounts.money(c.income, 'TWD')}<span className="ml-2 text-xs text-gray-500 dark:text-gray-400">{pct(c.share)}</span>
                                            </span>
                                        </div>
                                        <div className="h-1.5 rounded-full bg-gray-100 dark:bg-gray-700 mt-1 overflow-hidden">
                                            <div className="h-full bg-sky-500" style={{ width: `${maxIncome > 0 ? (c.income / maxIncome) * 100 : 0}%` }} />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </Card>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Card title="預算對照" action={<button onClick={() => onNavigate('ledger_budget')} className={`text-xs ${LEDGER_ACCENT.text}`}>調整預算 →</button>}>
                    {a.budgets.length === 0 ? (
                        <div className="text-sm text-gray-500 dark:text-gray-400">還沒有設定預算。設定每月總預算或分類預算後，這裡會比較每個月的實際支出。</div>
                    ) : (
                        <div className="space-y-3">
                            {a.budgets.map(l => (
                                <div key={l.category || '(overall)'} className="text-sm">
                                    <div className="flex items-baseline justify-between gap-2">
                                        <span className={l.category === '' ? 'font-medium text-gray-900 dark:text-white' : 'text-gray-700 dark:text-gray-200'}>{l.category || '總預算'}</span>
                                        <span className="tabular-nums text-xs text-gray-500 dark:text-gray-400">
                                            {amounts.money(l.spent, 'TWD')} / {amounts.money(l.budget, 'TWD')}（{pct(l.ratio)}）
                                        </span>
                                    </div>
                                    <div className="relative h-2 mt-1 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                                        <div className={`h-full ${l.ratio > 1 ? 'bg-rose-500' : l.ratio > dayShare + 0.1 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(l.ratio, 1) * 100}%` }} />
                                        {dayShare > 0 && dayShare < 1 && <div className="absolute top-0 h-full w-0.5 bg-gray-400" style={{ left: `${dayShare * 100}%` }} title="今天" />}
                                    </div>
                                    <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                                        {l.remaining >= 0 ? `剩餘 ${amounts.money(l.remaining, 'TWD')}` : `超出 ${amounts.money(-l.remaining, 'TWD')}`}
                                    </div>
                                </div>
                            ))}
                            <div className="text-[11px] text-gray-500 dark:text-gray-400 pt-1">
                                預算只算「計入預算」的支出{a.excludedFromBudget > 0 && <>；本月有 {amounts.money(a.excludedFromBudget, 'TWD')} 標記為不計入預算，未列入</>}。
                                {month === thisMonth && '灰線為今天在本月的位置。'}
                            </div>
                        </div>
                    )}
                </Card>

                <Card title="最大筆支出">
                    {a.biggest.length === 0 ? <div className="text-sm text-gray-500 dark:text-gray-400">這個月沒有支出</div> : (
                        <div className="divide-y divide-gray-100 dark:divide-gray-700/60">
                            {a.biggest.map(({ entry, spentTWD }) => <BigExpenseRow key={entry.id} entry={entry} spent={spentTWD} />)}
                        </div>
                    )}
                </Card>
            </div>

            <Card title={`近 12 個月收支（至 ${month}）`}>
                <div className="h-72 -ml-4">
                    <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart
                            data={a.trend}
                            onClick={e => { const m = (e as { activeLabel?: string } | null)?.activeLabel; if (m) setMonth(String(m)); }}
                            className="cursor-pointer"
                        >
                            <CartesianGrid vertical={false} stroke={chart.gridStroke} />
                            <XAxis axisLine={false} tickLine={false} dataKey="month" tick={chart.smallAxisTick} tickFormatter={m => String(m).slice(2)} />
                            <YAxis axisLine={false} tickLine={false} tick={chart.smallAxisTick} tickFormatter={v => amounts.axis(formatK(Number(v)))} />
                            <Tooltip
                                contentStyle={chart.tooltipStyle}
                                labelStyle={chart.tooltipLabelStyle}
                                formatter={(v, name) => [name === 'net' ? amounts.signedMoney(Number(v), 'TWD') : amounts.money(Number(v), 'TWD'), SERIES_LABEL[String(name)] ?? String(name)]}
                            />
                            <Bar dataKey="income" fill={SERIES[0]} radius={[3, 3, 0, 0]}>
                                {a.trend.map(r => <Cell key={r.month} fillOpacity={r.month === month ? 1 : 0.45} />)}
                            </Bar>
                            <Bar dataKey="spent" fill={LEDGER} radius={[3, 3, 0, 0]}>
                                {a.trend.map(r => <Cell key={r.month} fillOpacity={r.month === month ? 1 : 0.45} />)}
                            </Bar>
                            <Line
                                type="monotone"
                                dataKey="net"
                                stroke={chart.muted}
                                strokeWidth={2}
                                dot={props => {
                                    const { cx, cy, payload, index } = props as { cx?: number; cy?: number; payload?: { net: number }; index?: number };
                                    if (cx === undefined || cy === undefined || !payload) return <g key={`dot-${index}`} />;
                                    return <circle key={`dot-${index}`} cx={cx} cy={cy} r={3.5} fill={payload.net >= 0 ? chart.up : chart.down} stroke="none" />;
                                }}
                            />
                        </ComposedChart>
                    </ResponsiveContainer>
                </div>
                {/* Plain legend: Recharts' own one is measured on mount and can squash the plot */}
                <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-300 mt-1">
                    <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ backgroundColor: SERIES[0] }} />收入</span>
                    <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ backgroundColor: LEDGER }} />支出</span>
                    <span className="flex items-center gap-1.5">
                        <span className="w-3 h-0.5" style={{ backgroundColor: chart.muted }} />
                        結餘（<span className={getColorClass(1, colorMode)}>●</span> 正／<span className={getColorClass(-1, colorMode)}>●</span> 負）
                    </span>
                </div>
                <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-2">深色長條為目前分析的月份，點選圖上的月份可切換。</div>
            </Card>
        </div>
    );
};

const Stat: React.FC<{ label: string; value: string; hint?: string }> = ({ label, value, hint }) => (
    <div className="min-w-0">
        <div className="text-xs text-gray-500 dark:text-gray-400">{label}</div>
        <div className="text-xl sm:text-2xl font-bold tabular-nums truncate">{value}</div>
        {hint && <div className="text-xs text-gray-500 dark:text-gray-400 truncate" title={hint}>{hint}</div>}
    </div>
);

const CategoryRow: React.FC<{ c: CategoryTrend; max: number; open: boolean; onToggle: () => void; mover: boolean }> = ({ c, max, open, onToggle, mover }) => {
    const amounts = usePrivacy();
    const excluded = c.spent - c.budgetSpent;
    const hasSubs = c.subcategories.some(s => s.subcategory !== '');
    return (
        <div className="text-sm">
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={open}
                className="w-full text-left rounded-md px-1 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-700/40"
            >
                <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1 min-w-0">
                        <ChevronDown size={14} className={`shrink-0 text-gray-500 dark:text-gray-400 transition-transform ${open ? '' : '-rotate-90'} ${hasSubs ? '' : 'opacity-30'}`} />
                        <span className="truncate text-gray-700 dark:text-gray-200">{c.category}</span>
                        <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0">{c.count} 筆</span>
                        {mover && <span className={`shrink-0 text-[10px] rounded px-1.5 py-0.5 ${LEDGER_ACCENT.soft}`}>變化大</span>}
                    </span>
                    <span className="tabular-nums text-gray-900 dark:text-gray-100 shrink-0">
                        {amounts.money(c.spent, 'TWD')}<span className="ml-2 text-xs text-gray-500 dark:text-gray-400">{pct(c.share)}</span>
                    </span>
                </div>
                <div className="h-1.5 rounded-full bg-gray-100 dark:bg-gray-700 mt-1 overflow-hidden flex">
                    <div className="h-full bg-emerald-500" style={{ width: `${max > 0 ? (c.budgetSpent / max) * 100 : 0}%` }} />
                    {excluded > 0 && <div className="h-full bg-stone-400 dark:bg-stone-500" style={{ width: `${max > 0 ? (excluded / max) * 100 : 0}%` }} title="不計入預算" />}
                </div>
                <div className="flex flex-wrap gap-x-3 mt-1 text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                    <span>上月 {amounts.money(c.previousMonth, 'TWD')} <Change value={c.spent} base={c.previousMonth} /></span>
                    <span>近 3 月平均 {amounts.money(c.avgOfPrevious3Months, 'TWD')}</span>
                    {excluded > 0 && <span className="text-stone-500 dark:text-stone-400">不計入預算 {amounts.money(excluded, 'TWD')}</span>}
                </div>
            </button>
            {open && (
                <div className="ml-6 mt-1 mb-2 space-y-1 border-l border-emerald-200 dark:border-emerald-800/60 pl-3">
                    {c.subcategories.map(s => (
                        <div key={s.subcategory} className="flex items-baseline justify-between gap-2 text-xs">
                            <span className="truncate text-gray-600 dark:text-gray-300">{s.subcategory || '（無子分類）'}<span className="text-gray-500 dark:text-gray-400 ml-1">{s.count} 筆</span></span>
                            <span className="tabular-nums text-gray-700 dark:text-gray-200">
                                {amounts.money(s.spent, 'TWD')}<span className="ml-2 text-gray-500 dark:text-gray-400">{pct(c.spent > 0 ? s.spent / c.spent : 0)}</span>
                            </span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

const BigExpenseRow: React.FC<{ entry: LedgerEntry; spent: number }> = ({ entry: e, spent }) => {
    const { accountById, openEntry } = useLedger();
    const amounts = usePrivacy();
    const accountName = e.accountId
        ? (isStockAccountId(e.accountId) ? STOCK_ACCOUNT_LABEL[e.accountId.slice(6) as Market] : accountById.get(e.accountId)?.name ?? '（已刪除帳戶）')
        : '';
    const title = e.type === 'transfer' ? '轉帳手續費'
        : e.type === 'writeoff' ? `分攤・${e.counterparty}`
            : [e.category, e.subcategory].filter(Boolean).join('・') || '未分類';
    return (
        <div
            role="button"
            tabIndex={0}
            onClick={() => openEntry(e)}
            onKeyDown={ev => { if (ev.key === 'Enter') openEntry(e); }}
            className="flex items-center gap-3 px-1 py-2 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/40 rounded-md"
        >
            <span className="shrink-0 w-11 text-xs text-gray-500 dark:text-gray-400 tabular-nums">{e.time.slice(5, 10)}</span>
            <span className="flex-1 min-w-0">
                <span className="block truncate text-sm text-gray-800 dark:text-gray-100">{title}</span>
                <span className="block truncate text-[11px] text-gray-500 dark:text-gray-400">
                    {accountName}{e.note && <span className="privacy-blur">{accountName ? '・' : ''}{e.note}</span>}
                    {e.excludeFromBudget && <span className="ml-1 rounded px-1 bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300">不計入預算</span>}
                </span>
            </span>
            <span className="shrink-0 text-sm font-medium tabular-nums text-gray-900 dark:text-gray-100">
                {amounts.money(spent, 'TWD')}
                {e.currency !== 'TWD' && <span className="block text-[10px] text-right text-gray-500 dark:text-gray-400">{e.currency}</span>}
            </span>
        </div>
    );
};
