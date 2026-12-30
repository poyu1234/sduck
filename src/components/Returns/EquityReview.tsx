import React, { useMemo } from 'react';
import type { PortfolioSummary, Transaction } from '../../types';
import { EQUITY_RANGES, useEquityCurve, type EquityRange } from '../../hooks/useEquityCurve';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { usePrivacy } from '../../hooks/usePrivacy';
import { useTheme, gainLossColors } from '../../hooks/useTheme';
import { benchmarkLabel } from '../../utils/benchmarks';
import { equityStats, monthlyReturns, returnsByYear } from '../../utils/equityCurve';
import { formatPercent, getColorClass } from '../../utils/format';
import { INVEST, wash } from '../../utils/palette';
import { Card } from '../ui/Card';
import { Segmented } from '../ui/Segmented';
import { SeriesChart } from '../ui/SeriesChart';
import { Skeleton } from '../ui/Skeleton';

const signedPct = (v: number) => `${v > 0 ? '+' : ''}${formatPercent(v * 100)}`;
const short = (v: number) => `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}`;
const axisPct = (v: number) => `${v}%`;
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** What the portfolio really returned: month by month, and how far below its high it has been. */
export const EquityReview: React.FC<{
    summary: PortfolioSummary;
    /** in today's shares */
    transactions: Transaction[];
    bondTickers: ReadonlySet<string>;
}> = ({ summary, transactions, bondTickers }) => {
    const amounts = usePrivacy();
    const { colorMode } = useTheme();
    const { up, down } = gainLossColors(colorMode);
    const [range, setRange] = useLocalStorage<EquityRange>('sduck_review_range', '1y');
    const [benchmark] = useLocalStorage<string>('sduck_equity_benchmark', '^GSPC');
    const fx = useMemo(() => ({ USD: summary.fxRateUSD, JPY: summary.fxRateJPY }), [summary.fxRateUSD, summary.fxRateJPY]);
    const prices = useMemo(() => Object.fromEntries(summary.holdings.filter(h => !h.priceMissing).map(h => [h.ticker, h.currentPrice])), [summary.holdings]);
    const { points, loading, pending, estimated } = useEquityCurve({ trades: transactions, prices, fx, range, benchmark, bondTickers });
    const stats = useMemo(() => equityStats(points), [points]);
    const years = useMemo(() => returnsByYear(monthlyReturns(points)), [points]);
    const lines = useMemo(() => [{ id: 'dd', label: '距離高點', color: INVEST, values: points.map(p => p.drawdown * 100), area: false }], [points]);
    const dates = useMemo(() => points.map(p => p.date), [points]);
    const bench = benchmarkLabel(benchmark);

    // 10% in a month is full strength; zero has no color at all
    const cell = (v: number) => ({ backgroundColor: wash(v >= 0 ? up : down, Math.round(Math.min(1, Math.abs(v) / 0.1) * 60)) });

    if (transactions.length === 0) return null;
    const tiles = stats && [
        { label: '期間報酬', value: signedPct(stats.twr), tone: getColorClass(stats.twr, colorMode), sub: stats.annualized !== null ? `年化 ${signedPct(stats.annualized)}` : '未滿一年，不換算年化' },
        { label: `${bench} 同期`, value: stats.benchTwr === null ? '—' : signedPct(stats.benchTwr), tone: '', sub: stats.benchTwr === null ? '' : `相差 ${signedPct(stats.twr - stats.benchTwr)}` },
        { label: '比買指數多賺', value: stats.vsBenchmark === null ? '—' : amounts.signedMoney(stats.vsBenchmark, 'TWD'), tone: stats.vsBenchmark === null ? '' : getColorClass(stats.vsBenchmark, colorMode), sub: `同樣的日期、同樣的錢買 ${bench}` },
        { label: '最大回撤', value: formatPercent(stats.maxDrawdown * 100), tone: '', sub: stats.maxDrawdownDate ? `${stats.maxDrawdownDate} 最深` : '沒有回撤' },
    ];

    return (
        <Card title="實際績效" action={<Segmented label="期間" value={range} onChange={setRange} options={EQUITY_RANGES} />}>
            {points.length < 2 || !tiles ? (loading ? <Skeleton className="h-72" /> : <p className="text-sm text-gray-500 dark:text-gray-400">這段期間的資料還不夠計算報酬。</p>) : (
                <div className={`space-y-6 transition-opacity ${loading ? 'opacity-50' : ''}`} aria-busy={loading}>
                    <dl className="grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4">
                        {tiles.map(t => (
                            <div key={t.label} className="min-w-0">
                                <dt className="text-xs text-gray-500 dark:text-gray-400">{t.label}</dt>
                                <dd className={`text-xl font-semibold tabular-nums ${t.tone}`}>{t.value}</dd>
                                <dd className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">{t.sub}</dd>
                            </div>
                        ))}
                    </dl>

                    <div>
                        <h3 className="text-sm font-medium mb-2">每月報酬（%）</h3>
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[640px] text-xs tabular-nums border-separate border-spacing-0.5">
                                <thead>
                                    <tr className="text-gray-500 dark:text-gray-400">
                                        <th scope="col" className="font-normal text-left w-12">年</th>
                                        {MONTHS.map(m => <th key={m} scope="col" className="font-normal py-1">{m} 月</th>)}
                                        <th scope="col" className="font-medium">全年</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {years.map(y => (
                                        <tr key={y.year}>
                                            <th scope="row" className="font-medium text-left">{y.year}</th>
                                            {y.months.map((v, i) => (
                                                <td key={i} className="h-8 text-center rounded" style={v === null ? undefined : cell(v)}>{v === null ? '' : short(v)}</td>
                                            ))}
                                            <td className={`text-center font-semibold ${getColorClass(y.total, colorMode)}`}>{short(y.total)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div>
                        <h3 className="text-sm font-medium mb-1">距離歷史高點</h3>
                        <SeriesChart dates={dates} lines={lines} height={150} include={0} formatY={v => formatPercent(v)} formatAxis={axisPct}
                            label={`回撤走勢，最深 ${formatPercent(stats!.maxDrawdown * 100)}`} />
                    </div>

                    <p className="text-xs text-gray-500 dark:text-gray-400">
                        時間加權報酬（TWR）：依你每天實際的持股、台幣計價、含股利計算，不受加碼與提領影響，所以能直接和指數比較。頭尾月份與年份可能不完整。
                        {!loading && pending.length > 0 ? ` 還在下載 ${pending.join('、')} 的歷史股價，數字會自動更新。` : estimated.length > 0 ? ` ${estimated.join('、')} 找不到歷史股價，以成交價與現價估計。` : ''}
                    </p>
                </div>
            )}
        </Card>
    );
};
