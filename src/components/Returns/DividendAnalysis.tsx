import React, { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from 'recharts';
import { CalendarDays } from 'lucide-react';
import type { DividendData } from '../../hooks/useDividendData';
import type { HealthState, HoldingHealthEntry } from '../../types/strategy';
import { monthlyDividendBars, STABILITY_LABEL, type MonthBar } from '../../utils/dividendAnalysis';
import { formatPercent, localISODate } from '../../utils/format';
import { usePrivacy } from '../../hooks/usePrivacy';
import { useChartTheme } from '../../hooks/useTheme';
import { SERIES, tint } from '../../utils/palette';
import { openCalendar } from '../Calendar/calendarBus';

const STATUS_LABEL = { received: '已入帳', announced: '已公告', estimated: '預估' } as const;
const STABILITY_TONE: Record<string, string> = {
    growing: 'text-emerald-600 dark:text-emerald-400', stable: 'text-blue-600 dark:text-blue-400',
    cut: 'text-amber-600 dark:text-amber-400', irregular: 'text-gray-500', insufficient: 'text-gray-500 dark:text-gray-400',
};

const HEALTH_TONE: Record<HealthState, string> = {
    OK: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
    WARN: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
    REVIEW: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
};
const HEALTH_LABEL: Record<HealthState, string> = { OK: '正常', WARN: '留意', REVIEW: '重新評估' };
const HEALTH_ORDER: Record<HealthState, number> = { REVIEW: 0, WARN: 1, OK: 2 };

/** Dividend income: next 12 months, yields, monthly history and outlook, contributors, and 存股健檢. */
export const DividendAnalysis: React.FC<{ data: DividendData; health: Record<string, HoldingHealthEntry> }> = ({ data, health }) => {
    const amounts = usePrivacy();
    const chart = useChartTheme();
    const today = localISODate();
    const bars = useMemo(() => monthlyDividendBars(data.received, data.projected, today), [data.received, data.projected, today]);
    const [selected, setSelected] = useState<string | null>(null);
    const month: MonthBar | undefined = bars.find(b => b.month === (selected ?? today.slice(0, 7)));
    const { summary } = data;
    const undated = data.projected.filter(p => !p.date);
    const healthRows = useMemo(() => Object.entries(health)
        .filter(([, e]) => !e.notApplicable)
        .map(([key, e]) => ({ key, ticker: key.split(':')[1], entry: e, stability: data.stability.find(s => `${s.market}:${s.ticker}` === key) }))
        .sort((a, b) => HEALTH_ORDER[a.entry.state] - HEALTH_ORDER[b.entry.state] || a.ticker.localeCompare(b.ticker)), [health, data.stability]);

    const tiles = [
        { label: '未來 12 個月股利', value: amounts.money(summary.next12mTWD, 'TWD'), hint: `近 12 個月實收 ${amounts.money(summary.trailing12mTWD, 'TWD')}` },
        { label: '每月平均', value: amounts.money(summary.monthlyAvgTWD, 'TWD'), hint: '未來 12 個月 ÷ 12' },
        { label: 'Current yield', value: summary.currentYield !== null ? formatPercent(summary.currentYield * 100) : 'N/A', hint: '未來 12 個月 ÷ 目前持股市值' },
        { label: 'Yield on cost', value: summary.yieldOnCost !== null ? formatPercent(summary.yieldOnCost * 100) : 'N/A', hint: '未來 12 個月 ÷ 持股成本' },
    ];

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {tiles.map(t => (
                    <div key={t.label} className="rounded-lg bg-gray-50 dark:bg-gray-700/40 p-3" title={t.hint}>
                        <div className="text-xs text-gray-500 dark:text-gray-400">{t.label}</div>
                        <div className="text-xl font-bold text-gray-900 dark:text-white tabular-nums">{t.value}</div>
                        <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">{t.hint}</div>
                    </div>
                ))}
            </div>

            <div>
                <div className="flex items-center justify-between mb-1">
                    <div className="text-sm font-medium text-gray-700 dark:text-gray-200">每月股利（近 24 個月與未來 12 個月）</div>
                    <div className="flex gap-3 text-[11px] text-gray-500 dark:text-gray-400">
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: SERIES[2] }} />已入帳</span>
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: tint(SERIES[2], 60) }} />已公告</span>
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: tint(SERIES[2], 22) }} />預估</span>
                    </div>
                </div>
                <div className="h-[220px] -ml-2">
                    <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={bars} onClick={(e) => { const m = (e as { activeLabel?: string } | null)?.activeLabel; if (m) setSelected(String(m)); }}>
                            <CartesianGrid vertical={false} stroke={chart.gridStroke} />
                            <XAxis axisLine={false} tickLine={false} dataKey="month" tick={chart.smallAxisTick} tickFormatter={m => String(m).slice(2).replace('-', '/')} interval="preserveStartEnd" minTickGap={16} />
                            <YAxis axisLine={false} tickLine={false} tick={chart.smallAxisTick} width={44} tickFormatter={v => amounts.axis(Number(v) >= 1000 ? `${(Number(v) / 1000).toFixed(0)}k` : String(Math.round(Number(v))))} />
                            <Tooltip
                                contentStyle={chart.tooltipStyle}
                                labelStyle={chart.tooltipLabelStyle}
                                cursor={{ fill: chart.gridStroke, opacity: 0.4 }}
                                formatter={(v, name) => [amounts.money(Number(v), 'TWD'), STATUS_LABEL[name as keyof typeof STATUS_LABEL] ?? name]}
                            />
                            <ReferenceLine x={today.slice(0, 7)} stroke={chart.muted} strokeDasharray="3 3" />
                            <Bar dataKey="received" stackId="d" fill={SERIES[2]} isAnimationActive={false} className="cursor-pointer" />
                            <Bar dataKey="announced" stackId="d" fill={tint(SERIES[2], 60)} isAnimationActive={false} className="cursor-pointer" />
                            <Bar dataKey="estimated" stackId="d" fill={tint(SERIES[2], 22)} isAnimationActive={false} className="cursor-pointer" />
                        </BarChart>
                    </ResponsiveContainer>
                </div>
                {month && (
                    <div className="mt-2 rounded-lg border border-gray-100 dark:border-gray-700 p-3">
                        <div className="flex items-center justify-between mb-1.5">
                            <div className="text-sm font-medium text-gray-700 dark:text-gray-200">{month.month.replace('-', ' 年 ')} 月</div>
                            <button onClick={() => openCalendar(month.payments[0]?.date ?? `${month.month}-01`)} className="flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline">
                                <CalendarDays size={13} />在月曆中查看
                            </button>
                        </div>
                        {month.payments.length === 0 ? <div className="text-xs text-gray-500 dark:text-gray-400">這個月沒有股利（點長條圖切換月份）</div> : (
                            <ul className="text-sm divide-y divide-gray-100 dark:divide-gray-700/60">
                                {month.payments.map((p, i) => (
                                    <li key={`${p.ticker}:${p.date}:${i}`} className="py-1 flex items-center gap-2">
                                        <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums w-12">{p.date!.slice(5)}</span>
                                        <span className="font-medium text-gray-800 dark:text-gray-100">{p.ticker}</span>
                                        {p.kind === 'coupon' && <span className="text-[10px] rounded bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300 px-1">債券</span>}
                                        <span className={`text-[10px] rounded px-1 ${p.status === 'received' ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300' : p.status === 'announced' ? 'bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300' : 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-300'}`}>{STATUS_LABEL[p.status]}</span>
                                        <span className="ml-auto tabular-nums text-gray-700 dark:text-gray-200">{amounts.money(p.amountTWD, 'TWD')}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div>
                    <div className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">未來 12 個月貢獻</div>
                    {summary.contributors.length === 0 ? <div className="text-sm text-gray-500 dark:text-gray-400">沒有預估的股利</div> : (
                        <ul className="space-y-1.5 text-xs">
                            {summary.contributors.slice(0, 10).map(c => (
                                <li key={c.ticker} className="flex items-center gap-2">
                                    <span className="w-16 shrink-0 font-medium text-gray-700 dark:text-gray-200 truncate">{c.ticker}</span>
                                    <div className="flex-1 h-2 bg-gray-100 dark:bg-gray-700 rounded overflow-hidden">
                                        <div className="h-full rounded" style={{ width: `${c.share / summary.contributors[0].share * 100}%`, backgroundColor: c.kind === 'coupon' ? SERIES[5] : SERIES[2] }} />
                                    </div>
                                    <span className="w-20 text-right tabular-nums text-gray-500 dark:text-gray-400">{amounts.money(c.amountTWD, 'TWD')}</span>
                                    <span className="w-12 text-right tabular-nums text-gray-700 dark:text-gray-200">{formatPercent(c.share * 100)}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <div>
                    <div className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">存股健檢</div>
                    {healthRows.length === 0 ? <div className="text-sm text-gray-500 dark:text-gray-400">{data.loading ? '讀取中…' : '沒有配息的持股'}</div> : (
                        <table className="w-full text-xs">
                            <thead>
                                <tr className="text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
                                    <th className="text-left font-medium py-1">代號</th>
                                    <th className="text-left font-medium py-1">狀態</th>
                                    <th className="text-left font-medium py-1">原因</th>
                                    <th className="text-right font-medium py-1" title="年配息 ÷ 近四季 EPS（日股用預估 EPS）">配息率</th>
                                    <th className="text-right font-medium py-1" title="最近一個完整年度對前一年的每股股利">配息年增減</th>
                                </tr>
                            </thead>
                            <tbody>
                                {healthRows.map(({ key, ticker, entry, stability }) => (
                                    <tr key={key} className="border-b border-gray-100 dark:border-gray-700/60 last:border-0 align-top">
                                        <td className="py-1 font-medium text-gray-700 dark:text-gray-200">{ticker}</td>
                                        <td className="py-1"><span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${HEALTH_TONE[entry.state]}`}>{HEALTH_LABEL[entry.state]}</span></td>
                                        <td className="py-1 text-gray-600 dark:text-gray-300">
                                            {entry.findings.length > 0 ? entry.findings.map(f => <div key={f.trigger}>{f.message}</div>)
                                                : <span className={STABILITY_TONE[stability?.stability ?? 'insufficient']}>{STABILITY_LABEL[stability?.stability ?? 'insufficient']}</span>}
                                        </td>
                                        <td className="py-1 text-right tabular-nums text-gray-600 dark:text-gray-300">{entry.payoutRatio !== undefined ? formatPercent(entry.payoutRatio * 100) : '—'}</td>
                                        <td className="py-1 text-right tabular-nums text-gray-600 dark:text-gray-300">{stability?.change != null ? `${stability.change > 0 ? '+' : ''}${formatPercent(stability.change * 100)}` : '—'}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>

            <div className="text-[11px] text-gray-500 dark:text-gray-400 space-y-0.5">
                <div>* 預估：已公告的除息（台股 TWSE／TPEx 預告、美股 Nasdaq）優先，其次以過去 12 個月自己的股利紀錄（每股）× 目前股數推到明年同月；日股沒有預告來源。依今日匯率換算，已扣除過去紀錄的稅（沒有紀錄的美股以 30% 預扣估算）。</div>
                {undated.length > 0 && <div>* {undated.map(p => p.ticker).join('、')} 沒有股利紀錄，依 Yahoo 的年化股利估算，沒有日期，只計入總額。</div>}
                <div>* 存股健檢：減配 10% 以上、配息率超過 120% 或 EPS 為負要重新評估；小幅減配、配息率超過 100%、連續兩季 EPS 年減且配息沒成長、配息不定期列為留意。ETF 只看配息本身。只是提醒，不會自動賣出。配息紀錄看最近完整年度的每股股利（近五年至少三年有配息），跨越股票分割時可能失真。{data.loading ? ' 正在讀取已公告的除息資料…' : ''}</div>
            </div>
        </div>
    );
};
