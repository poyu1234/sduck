import React, { useMemo, useState } from 'react';
import type { PortfolioSummary, Transaction } from '../../types';
import { PRE_TRADE_LABEL, type PreTradeCode } from '../../types/strategy';
import { useCollection, useSetting } from '../../services/dataStore';
import { performanceReview, periodStart, type GroupStats, type LegStats } from '../../utils/performanceReview';
import { CATEGORY_LABELS } from '../../utils/sectors';
import { formatPercent, getColorClass, localISODate } from '../../utils/format';
import { usePrivacy } from '../../hooks/usePrivacy';
import { useTheme } from '../../hooks/useTheme';
import { DateRangeSelect } from '../ui/DateRangeSelect';

type Period = 'week' | 'month' | 'custom';
const PERIODS: { id: Period; label: string }[] = [{ id: 'week', label: '近 7 天' }, { id: 'month', label: '本月' }, { id: 'custom', label: '自訂' }];

const ratio = (x: number | null) => (x === null ? '—' : formatPercent(x * 100));

/** 績效檢討: results per sell, closed positions, and whether the process was followed. */
export const PerformanceReview: React.FC<{ summary: PortfolioSummary; transactions: Transaction[] }> = ({ summary, transactions }) => {
    const amounts = usePrivacy();
    const { colorMode } = useTheme();
    const [theses] = useCollection('theses');
    const [health] = useSetting('holding_health');
    const today = localISODate();
    const [period, setPeriod] = useState<Period>('month');
    const [custom, setCustom] = useState({ start: periodStart('month', today), end: today });
    const from = period === 'custom' ? custom.start : periodStart(period, today);
    const to = period === 'custom' ? custom.end : today;
    const fx = useMemo(() => ({ USD: summary.fxRateUSD, JPY: summary.fxRateJPY }), [summary.fxRateUSD, summary.fxRateJPY]);

    const r = useMemo(() => performanceReview({
        trades: transactions,
        realizedEvents: summary.realizedEvents,
        theses,
        fx,
        from,
        to,
        sectorOf: (m, t) => health[`${m}:${t}`]?.sector,
        sectorLabel: k => CATEGORY_LABELS[k] ?? k,
    }), [transactions, summary.realizedEvents, theses, fx, from, to, health]);

    const tone = (v: number) => getColorClass(v, colorMode);
    const s: LegStats = r.sells;
    const tiles = [
        { label: '賣出筆數', value: String(s.count), hint: `賺 ${s.wins}／賠 ${s.losses}` },
        { label: '勝率', value: ratio(s.winRate), hint: '獲利的賣出 ÷ 全部賣出' },
        { label: '每筆期望值', value: s.expectancyTWD === null ? '—' : amounts.signedMoney(s.expectancyTWD, 'TWD'), hint: '已實現損益 ÷ 賣出筆數', tone: s.expectancyTWD ?? 0 },
        { label: 'Profit factor', value: s.profitFactor === null ? '—' : s.profitFactor.toFixed(2), hint: '總獲利 ÷ 總虧損' },
        { label: '已實現損益', value: amounts.signedMoney(s.totalTWD, 'TWD'), hint: `其中匯率 ${amounts.signedMoney(s.fxTWD, 'TWD')}`, tone: s.totalTWD },
        { label: '股利', value: amounts.money(r.dividendsTWD, 'TWD'), hint: '期間內入帳' },
    ];
    const process = [
        { label: '新部位有寫論點', value: r.buys.newPositions === 0 ? '—' : `${r.buys.newWithThesis} / ${r.buys.newPositions}`, bad: r.buys.newWithThesis < r.buys.newPositions },
        { label: '買進經過交易前檢查', value: r.buys.count === 0 ? '—' : `${r.buys.checked} / ${r.buys.count}`, bad: r.buys.checked < r.buys.count },
        { label: '有警告仍買進', value: String(r.buys.withWarnings), bad: r.buys.withWarnings > 0 },
        { label: '論點到期未檢討', value: `${r.theses.due}（逾期兩週 ${r.theses.overdue}）`, bad: r.theses.overdue > 0 },
        { label: '期間內檢討次數', value: String(r.theses.reviewsInPeriod), bad: false },
        { label: '結案有寫教訓', value: r.theses.closedInPeriod === 0 ? '—' : `${r.theses.closedWithLessons} / ${r.theses.closedInPeriod}`, bad: r.theses.closedWithLessons < r.theses.closedInPeriod },
    ];

    const groupTable = (title: string, rows: GroupStats[]) => rows.length === 0 ? null : (
        <div>
            <div className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{title}</div>
            <table className="w-full text-xs">
                <tbody>
                    {rows.map(g => (
                        <tr key={g.key} className="border-b border-gray-100 dark:border-gray-700/60 last:border-0">
                            <td className="py-1 text-gray-700 dark:text-gray-200">{g.label}</td>
                            <td className="py-1 text-right tabular-nums text-gray-500">{g.count} 筆</td>
                            <td className="py-1 text-right tabular-nums text-gray-600 dark:text-gray-300">{ratio(g.winRate)}</td>
                            <td className={`py-1 text-right tabular-nums ${tone(g.totalTWD)}`}>{amounts.signedMoney(g.totalTWD, 'TWD')}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
                {PERIODS.map(p => (
                    <button key={p.id} onClick={() => setPeriod(p.id)}
                        className={`px-3 py-1 rounded-full text-xs font-medium ${period === p.id ? 'bg-blue-600 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}>
                        {p.label}
                    </button>
                ))}
                {period === 'custom'
                    ? <DateRangeSelect startDate={custom.start} endDate={custom.end} onChange={(a, b) => setCustom({ start: a, end: b })} />
                    : <span className="text-xs text-gray-500 dark:text-gray-400">{from} ~ {to}</span>}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                {tiles.map(t => (
                    <div key={t.label} className="rounded-lg bg-gray-50 dark:bg-gray-700/40 p-3" title={t.hint}>
                        <div className="text-xs text-gray-500 dark:text-gray-400">{t.label}</div>
                        <div className={`text-lg font-bold tabular-nums ${t.tone !== undefined ? tone(t.tone) : 'text-gray-900 dark:text-white'}`}>{t.value}</div>
                        <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">{t.hint}</div>
                    </div>
                ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="space-y-4">
                    {s.count === 0 ? <div className="text-sm text-gray-500 dark:text-gray-400">這段期間沒有賣出</div> : (<>
                        {groupTable('依市場', r.byMarket)}
                        {groupTable('依論點類型', r.byKind)}
                        {groupTable('依產業', r.bySector)}
                    </>)}
                    {r.closedPositions.length > 0 && (
                        <div>
                            <div className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">全部出清的部位</div>
                            <ul className="space-y-1 text-xs">
                                {r.closedPositions.map(c => (
                                    <li key={`${c.market}:${c.ticker}:${c.end}`} className="flex flex-wrap items-center gap-x-2">
                                        <span className="font-medium text-gray-700 dark:text-gray-200">{c.ticker}</span>
                                        <span className="text-gray-500 dark:text-gray-400">持有 {c.holdingDays} 天{c.thesisKind ? ` · ${c.thesisKind}` : ''}</span>
                                        <span className={`tabular-nums ${tone(c.realizedPLTWD + c.dividendsTWD)}`}>{amounts.signedMoney(c.realizedPLTWD + c.dividendsTWD, 'TWD')}</span>
                                        {c.returnPct !== null && <span className="tabular-nums text-gray-500">{formatPercent(c.returnPct * 100)}</span>}
                                        {c.lessonsWritten === false && <span className="text-amber-600 dark:text-amber-400">還沒寫教訓</span>}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
                <div className="space-y-4">
                    <div>
                        <div className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">流程遵守</div>
                        <table className="w-full text-xs">
                            <tbody>
                                {process.map(p => (
                                    <tr key={p.label} className="border-b border-gray-100 dark:border-gray-700/60 last:border-0">
                                        <td className="py-1 text-gray-700 dark:text-gray-200">{p.label}</td>
                                        <td className={`py-1 text-right tabular-nums ${p.bad ? 'text-amber-600 dark:text-amber-400 font-medium' : 'text-gray-600 dark:text-gray-300'}`}>{p.value}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {r.warnedBuys.length > 0 && (
                        <div>
                            <div className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">有警告仍買進</div>
                            <ul className="space-y-1 text-xs">
                                {r.warnedBuys.map(w => (
                                    <li key={`${w.date}:${w.market}:${w.ticker}`} className="text-gray-600 dark:text-gray-300">
                                        <span className="font-medium text-gray-700 dark:text-gray-200">{w.date} {w.ticker}</span>
                                        {' '}{w.warnings.map((c: PreTradeCode) => PRE_TRADE_LABEL[c]).join('、')}
                                        {Math.abs(w.laterRealizedTWD) >= 1 && <span className={`ml-1 tabular-nums ${tone(w.laterRealizedTWD)}`}>之後已實現 {amounts.signedMoney(w.laterRealizedTWD, 'TWD')}</span>}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
            </div>
            <div className="text-[11px] text-gray-500 dark:text-gray-400">* 每一筆賣出（含部分減碼）算一筆結果；全部出清的部位另列持有天數。產業依存股健檢最近一次的資料。</div>
        </div>
    );
};
