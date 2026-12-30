import React, { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ChevronRight } from 'lucide-react';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { useChartTheme } from '../../hooks/useTheme';
import { Card } from '../ui/Card';
import { SeriesChart } from '../ui/SeriesChart';
import { compactTWD } from '../../utils/chartScale';
import { LEDGER, SERIES } from '../../utils/palette';
import { RecurringInbox } from './RecurringInbox';
import {
    addMonths, budgetLines, dailyAllowance, dailyStats, daysInMonth, investmentCashFlow, ledgerNetWorth, monthOf, monthSeries, monthStats,
    netWorthHistory, sortEntries,
} from '../../utils/ledger';
import { ledgerChecks } from '../../utils/ledgerChecks';
import { localTime } from '../../utils/ledger';
import { EntryList } from './EntryList';
import { LEDGER_ACCENT } from './ledgerUi';

const formatK = (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)));

export const LedgerOverview: React.FC<{ onNavigate: (view: string) => void }> = ({ onNavigate }) => {
    const { accounts, entries, budgets, fx, stock, today } = useLedger();
    const amounts = usePrivacy();
    const chart = useChartTheme();
    const month = monthOf(today);

    const nw = useMemo(() => ledgerNetWorth({ accounts, entries, fx, stock }), [accounts, entries, fx, stock]);
    const stats = useMemo(() => monthStats(entries, fx, month), [entries, fx, month]);
    const prev = useMemo(() => monthStats(entries, fx, addMonths(month, -1)), [entries, fx, month]);
    const series = useMemo(() => monthSeries(entries, fx, month, 12), [entries, fx, month]);
    const history = useMemo(() => netWorthHistory(accounts, entries, fx, month, 12), [accounts, entries, fx, month]);
    const days = useMemo(() => dailyStats(entries, fx, `${month}-01`, `${month}-31`), [entries, fx, month]);
    const monthly = budgets.find(b => b.category === '')?.amount ?? 0;
    const allowance = dailyAllowance(monthly, month, days, today);
    const lines = useMemo(() => budgetLines(budgets, stats), [budgets, stats]);
    const issues = useMemo(() => ledgerChecks({ accounts, entries, budgets, fx, now: localTime() }), [accounts, entries, budgets, fx]);
    const recent = useMemo(() => sortEntries(entries).slice(-8).reverse(), [entries]);
    const invest = useMemo(() => investmentCashFlow(entries, accounts, fx, month), [entries, accounts, fx, month]);

    const savingRate = stats.income > 0 ? (stats.income - stats.spent) / stats.income : null;
    const dayShare = Number(today.slice(8, 10)) / daysInMonth(month);
    const overall = lines.find(l => l.category === '');
    const prevByCat = new Map(prev.byCategory.map(c => [c.category, c.spent]));
    const maxCat = stats.byCategory[0]?.spent ?? 0;

    const other = nw.accountsTWD - nw.liquidTWD - nw.creditCardTWD;
    // Colored parts add up to the bar; the rest is listed only
    const parts: { label: string; value: number; color?: string; hint?: string }[] = [
        { label: '現金與存款', value: nw.liquidTWD, color: LEDGER },
        ...(Math.abs(other) >= 1 ? [{ label: '其他帳戶', value: other, color: SERIES[3] }] : []),
        { label: '股票', value: nw.stocksTWD, color: SERIES[0], hint: '連到市場的投資帳戶不重複計算' },
        ...(nw.stockCashTWD ? [{ label: '投資模式現金', value: nw.stockCashTWD, color: SERIES[6] }] : []),
        { label: '別人欠我', value: nw.receivableTWD, color: SERIES[1] },
        ...(nw.payableTWD ? [{ label: '我欠別人', value: -nw.payableTWD }] : []),
        ...(nw.creditCardTWD ? [{ label: '信用卡（不計入）', value: nw.creditCardTWD }] : []),
    ];
    const assets = parts.reduce((s, p) => s + (p.color ? Math.max(0, p.value) : 0), 0) || 1;

    if (entries.length === 0 && accounts.length === 0) {
        return (
            <Card title="開始記帳">
                <div className="text-sm text-gray-600 dark:text-gray-300 space-y-3">
                    <p>還沒有任何記帳資料。可以從 iCost 匯入過去的紀錄，或先建立帳戶再開始記一筆。</p>
                    <div className="flex gap-2">
                        <button onClick={() => onNavigate('ledger_import')} className={`px-3 py-2 rounded-md text-sm ${LEDGER_ACCENT.button}`}>從 iCost 匯入</button>
                        <button onClick={() => onNavigate('ledger_accounts')} className="px-3 py-2 rounded-md text-sm border border-gray-300 dark:border-gray-600">建立帳戶</button>
                    </div>
                </div>
            </Card>
        );
    }

    return (
        <div className="space-y-6">
            <RecurringInbox compact onManage={() => onNavigate('ledger_recurring')} />
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                {/* What you open this page for: how much is left to spend */}
                <section aria-label="本月收支" className={`lg:col-span-2 rounded-2xl px-4 sm:px-6 py-5 flex flex-col ${LEDGER_ACCENT.hero}`}>
                    {overall && allowance ? (
                        <>
                            <div className="text-sm text-gray-500 dark:text-gray-400">今天還能花</div>
                            <div className={`text-4xl sm:text-5xl font-bold tracking-tight tabular-nums leading-tight ${allowance.today - allowance.spentToday < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>
                                {amounts.money(allowance.today - allowance.spentToday, 'TWD')}
                            </div>
                            <div className="text-sm text-gray-500 dark:text-gray-400 tabular-nums">今天花了 {amounts.money(allowance.spentToday, 'TWD')}・本月預算剩 {amounts.money(overall.remaining, 'TWD')}</div>
                            <div className="relative mt-4" title={`預算用了 ${Math.round(overall.ratio * 100)}%，月份過了 ${Math.round(dayShare * 100)}%`}>
                                <div className="h-2.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                                    <div className={`h-full rounded-full ${overall.ratio > 1 ? 'bg-red-500' : overall.ratio > dayShare + 0.1 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(overall.ratio, 1) * 100}%` }} />
                                </div>
                                <div className="absolute -top-1 h-[18px] w-0.5 rounded bg-gray-900 dark:bg-white" style={{ left: `${dayShare * 100}%` }} />
                            </div>
                            <div className="flex justify-between text-xs text-gray-500 dark:text-gray-400 mt-2 tabular-nums"><span>預算用了 {Math.round(overall.ratio * 100)}%</span><span>月份過了 {Math.round(dayShare * 100)}%</span></div>
                        </>
                    ) : (
                        <>
                            <div className="text-sm text-gray-500 dark:text-gray-400">{Number(month.slice(5))} 月支出</div>
                            <div className="text-4xl sm:text-5xl font-bold tracking-tight tabular-nums leading-tight">{amounts.money(stats.spent, 'TWD')}</div>
                            <button onClick={() => onNavigate('ledger_budget')} className={`self-start mt-1 text-sm ${LEDGER_ACCENT.text} hover:underline`}>設定每月預算，看今天還能花多少</button>
                        </>
                    )}
                    <dl className="mt-auto pt-5 grid grid-cols-3 gap-x-4">
                        <Figure label="支出" value={amounts.money(stats.spent, 'TWD')} hint={prev.spent > 0 ? `上月 ${amounts.money(prev.spent, 'TWD')}` : undefined} />
                        <Figure label="收入" value={amounts.money(stats.income, 'TWD')} hint={prev.income > 0 ? `上月 ${amounts.money(prev.income, 'TWD')}` : undefined} />
                        <Figure label="結餘" value={amounts.signedMoney(stats.income - stats.spent, 'TWD')} hint={savingRate !== null ? `儲蓄率 ${Math.round(savingRate * 100)}%` : undefined} />
                    </dl>
                    {(invest.out > 0 || invest.in > 0) && (
                        <p className="mt-3 text-xs text-gray-500 dark:text-gray-400" title="買賣股票、股利等投資金流：會改變帳戶餘額，但不算生活收支；損益請看投資模式">
                            投資金流另計：投入 {amounts.money(invest.out, 'TWD')}・回收 {amounts.money(invest.in, 'TWD')}
                        </p>
                    )}
                </section>

                <section aria-label="個人總資產" className={`lg:col-span-3 rounded-2xl px-4 sm:px-6 py-5 ${LEDGER_ACCENT.hero}`}>
                    <div className="text-sm text-gray-500 dark:text-gray-400">個人總資產</div>
                    <div className="text-3xl sm:text-4xl font-bold tracking-tight tabular-nums leading-tight">{amounts.money(nw.totalTWD, 'TWD')}</div>
                    <div className="mt-4 flex gap-0.5 h-3 rounded-full overflow-hidden" aria-hidden="true">
                        {parts.filter(p => p.color && p.value > 0).map(p => <div key={p.label} style={{ width: `${p.value / assets * 100}%`, backgroundColor: p.color }} title={`${p.label} ${Math.round(p.value / assets * 100)}%`} />)}
                    </div>
                    <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2 text-sm">
                        {parts.map(p => (
                            <div key={p.label} className="flex items-center gap-2 min-w-0" title={p.hint}>
                                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: p.color ?? 'transparent' }} />
                                <dt className="text-gray-600 dark:text-gray-300 truncate">{p.label}</dt>
                                <dd className="ml-auto font-medium tabular-nums">{amounts.money(p.value, 'TWD')}</dd>
                            </div>
                        ))}
                    </dl>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-4">股票用投資模式最近一次報價，外幣用今日匯率。信用卡未繳金額不計入，繳款時才從銀行扣。</p>
                </section>
            </div>

            {issues.some(i => i.severity !== 'info') && (
                <button onClick={() => onNavigate('ledger_checks')} className="w-full flex items-center gap-2 rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-900/20 px-4 py-2.5 text-sm text-amber-800 dark:text-amber-200 text-left">
                    <AlertTriangle size={16} className="shrink-0" />
                    <span className="flex-1">帳務檢查有 {issues.filter(i => i.severity !== 'info').length} 項需要注意：{issues[0].title}</span>
                    <ChevronRight size={16} />
                </button>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Card title="近 12 個月收支" action={
                    <div className="flex gap-3 text-xs text-gray-600 dark:text-gray-300">
                        {[['支出', LEDGER], ['收入', SERIES[0]]].map(([l, c]) => <span key={l} className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: c }} />{l}</span>)}
                    </div>
                }>
                    <div className="h-64 -ml-4">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={series}>
                                <CartesianGrid vertical={false} stroke={chart.gridStroke} />
                                <XAxis axisLine={false} tickLine={false} dataKey="month" tick={chart.smallAxisTick} tickFormatter={m => String(m).slice(2)} />
                                <YAxis axisLine={false} tickLine={false} tick={chart.smallAxisTick} tickFormatter={v => amounts.axis(formatK(Number(v)))} />
                                <Tooltip contentStyle={chart.tooltipStyle} labelStyle={chart.tooltipLabelStyle} formatter={(v, name) => [amounts.money(Number(v), 'TWD'), name === 'spent' ? '支出' : '收入']} />
                                <Bar dataKey="spent" fill={LEDGER} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                                <Bar dataKey="income" fill={SERIES[0]} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                </Card>
                <Card title="記帳帳戶淨值（不含股票）">
                    <SeriesChart
                        dates={history.map(h => `${h.month}-01`)} lines={[{ id: 'nw', label: '月底淨值', color: LEDGER, values: history.map(h => h.netWorth), area: true }]}
                        height={240} label="近 12 個月的帳戶淨值" formatY={v => amounts.money(v, 'TWD')} formatAxis={v => amounts.axis(compactTWD(v))} formatDate={d => `${d.slice(0, 7)} 月底`}
                    />
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">各月底的帳戶餘額加上借貸，以今日匯率換算。</p>
                </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Card title={`${month} 支出分類`}>
                    {stats.byCategory.length === 0 ? <div className="text-sm text-gray-500 dark:text-gray-400">本月還沒有支出</div> : (
                        <div className="space-y-2">
                            {stats.byCategory.slice(0, 10).map(c => {
                                const before = prevByCat.get(c.category) ?? 0;
                                const budget = lines.find(l => l.category === c.category);
                                return (
                                    <div key={c.category} className="text-sm">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="truncate text-gray-700 dark:text-gray-200">{c.category}<span className="text-xs text-gray-500 dark:text-gray-400 ml-1">{c.count} 筆</span></span>
                                            <span className="tabular-nums text-gray-900 dark:text-gray-100">
                                                {amounts.money(c.spent, 'TWD')}
                                                {before > 0 && <span className={`ml-2 text-xs ${c.spent > before ? 'text-rose-500' : 'text-emerald-600'}`}>{c.spent > before ? '▲' : '▼'}{Math.round(Math.abs(c.spent / before - 1) * 100)}%</span>}
                                            </span>
                                        </div>
                                        <div className="h-1.5 rounded-full bg-gray-100 dark:bg-gray-700 mt-1 overflow-hidden">
                                            <div className={`h-full ${budget && budget.ratio > 1 ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${maxCat > 0 ? (c.spent / maxCat) * 100 : 0}%` }} />
                                        </div>
                                    </div>
                                );
                            })}
                            <div className="text-[11px] text-gray-500 dark:text-gray-400 pt-1">▲▼ 與上個月同分類比較</div>
                        </div>
                    )}
                </Card>
                <Card title="最近紀錄" action={<button onClick={() => onNavigate('ledger_entries')} className={`text-xs ${LEDGER_ACCENT.text}`}>全部明細 →</button>}>
                    <EntryList entries={recent} showTime={false} />
                </Card>
            </div>
        </div>
    );
};

const Figure: React.FC<{ label: string; value: string; hint?: string }> = ({ label, value, hint }) => (
    <div className="min-w-0">
        <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
        <dd className="text-base font-semibold tabular-nums truncate">{value}</dd>
        {hint && <dd className="text-xs text-gray-500 dark:text-gray-400 tabular-nums truncate">{hint}</dd>}
    </div>
);
