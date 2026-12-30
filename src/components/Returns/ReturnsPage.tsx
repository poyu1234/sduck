import React, { useMemo, useState } from 'react';
import { XAxis, YAxis, CartesianGrid, AreaChart, Area, Brush, Tooltip, ResponsiveContainer } from 'recharts';
import type { Bond, PortfolioSummary, Transaction } from '../../types';
import { Card } from '../ui/Card';
import { DateRangeSelect } from '../ui/DateRangeSelect';
import { calculatePeriodStats, foldStackedCost, getStackedChartData } from '../../utils/analytics';
import { getColorClass, localISODate } from '../../utils/format';
import { usePrivacy } from '../../hooks/usePrivacy';
import { useChartTheme, useTheme } from '../../hooks/useTheme';
import { TradingHeatmap } from '../TradingHeatmap';
import { WhatIfCard } from '../WhatIfCard';
import { ReturnsBreakdown } from './ReturnsBreakdown';
import { DividendAnalysis } from './DividendAnalysis';
import { EquityReview } from './EquityReview';
import { PerformanceReview } from './PerformanceReview';
import { INVEST, OTHER, SERIES, tint } from '../../utils/palette';
import { useDividendData } from '../../hooks/useDividendData';
import { useStockAnalysis } from '../../hooks/useStockAnalysis';
import { useHoldingHealth } from '../../hooks/useHoldingHealth';

const NO_BONDS: ReadonlySet<string> = new Set();

interface ReturnsPageProps {
    summary: PortfolioSummary;
    /** Trades restated in today's shares */
    transactions: Transaction[];
    bondTickers?: ReadonlySet<string>;
    bonds: Bond[];
    riskFree: number;
    /** the "record this dividend" inbox, rendered by App */
    dividendInbox?: React.ReactNode;
}

/** 損益與股利: where the P&L came from, dividends, and trading history. */
export const ReturnsPage: React.FC<ReturnsPageProps> = ({ summary, transactions, bondTickers = NO_BONDS, bonds, riskFree, dividendInbox }) => {
    const { colorMode } = useTheme();
    const chart = useChartTheme();
    const amounts = usePrivacy();
    const fx = useMemo(() => ({ USD: summary.fxRateUSD, JPY: summary.fxRateJPY }), [summary.fxRateUSD, summary.fxRateJPY]);
    const marketTrades = useMemo(() => transactions.filter(t => !bondTickers.has(t.ticker)), [transactions, bondTickers]);
    const marketHoldings = useMemo(() => summary.holdings.filter(h => !bondTickers.has(h.ticker)), [summary.holdings, bondTickers]);
    // Yahoo's annual dividend rate, for holdings without a dividend record of their own
    const { analysis, loading: analysisLoading } = useStockAnalysis(marketHoldings, marketTrades, fx, { riskFree });
    const annualRate = useMemo(() => Object.fromEntries(Object.entries(analysis).map(([t, a]) => [t, a.dividendRate])), [analysis]);
    const dividendData = useDividendData({ trades: transactions, holdings: summary.holdings, fx, bonds, bondTickers, annualRate });
    const health = useHoldingHealth({ holdings: summary.holdings, stability: dividendData.stability, analysis, ready: !analysisLoading && !dividendData.loading, bondTickers });

    // --- Period P&L ---
    const today = localISODate();
    const firstTxDate = useMemo(
        () => transactions.reduce((min, t) => (t.date < min ? t.date : min), today),
        [transactions, today]
    );
    // start stays null until the user picks one, so it follows the first trade
    const [range, setRange] = useState<{ start: string | null; end: string }>({ start: null, end: today });
    const startDate = range.start ?? firstTxDate;
    const endDate = range.end;
    const period = useMemo(
        () => calculatePeriodStats(transactions, summary.realizedEvents, fx, startDate, endDate),
        [transactions, summary.realizedEvents, fx, startDate, endDate]
    );

    // A color per ticker while there are colors left; the small ones share 其他
    const stacked = useMemo(() => foldStackedCost(getStackedChartData(transactions, fx), today, SERIES.length - 1), [transactions, fx, today]);
    const layers = stacked.keys.map((key, i) => ({
        key,
        label: key === 'CASH' ? '現金' : key === 'OTHER' ? '其他' : key,
        color: key === 'CASH' ? tint(OTHER, 45) : key === 'OTHER' ? OTHER : SERIES[i],
    }));
    const monthOf = (t: number) => localISODate(new Date(t)).slice(2, 7).replace('-', '/');

    return (
        <div className="space-y-6">
            <EquityReview summary={summary} transactions={transactions} bondTickers={bondTickers} />

            <Card title="損益組成">
                <ReturnsBreakdown summary={summary} transactions={transactions} bondTickers={bondTickers} />
            </Card>

            <Card title="股利">
                <DividendAnalysis data={dividendData} health={health} />
            </Card>

            {dividendInbox}

            <Card title="績效檢討">
                <PerformanceReview summary={summary} transactions={transactions} />
            </Card>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <Card title="期間損益">
                    <DateRangeSelect startDate={startDate} endDate={endDate} onChange={(s, e) => setRange({ start: s, end: e })} />
                    <div className="mt-5 text-sm text-gray-500 dark:text-gray-400">已實現損益 + 股利</div>
                    <div className={`text-3xl font-bold tabular-nums ${getColorClass(period.realizedPL + period.dividends, colorMode)}`}>
                        {amounts.signedMoney(period.realizedPL + period.dividends, 'TWD')}
                    </div>
                    <dl className="mt-3 text-sm space-y-1">
                        {[
                            { label: '已實現', value: period.realizedPL },
                            ...(Math.abs(period.realizedFxPL) >= 1 ? [{ label: '其中匯率影響', value: period.realizedFxPL }] : []),
                            { label: '股利', value: period.dividends },
                        ].map(r => (
                            <div key={r.label} className="flex justify-between gap-3">
                                <dt className="text-gray-500 dark:text-gray-400">{r.label}</dt>
                                <dd className="tabular-nums">{amounts.signedMoney(r.value, 'TWD')}</dd>
                            </div>
                        ))}
                    </dl>
                </Card>
                <Card title="交易活動（近一年）" className="lg:col-span-2">
                    <TradingHeatmap transactions={transactions} className="w-full pb-2" />
                </Card>
            </div>

            <Card title="持股成本變化">
                {stacked.rows.length > 0 ? (
                    <>
                        <div className="h-[300px] -ml-4">
                            <ResponsiveContainer width="100%" height="100%">
                                <AreaChart data={stacked.rows}>
                                    <CartesianGrid vertical={false} stroke={chart.gridStroke} />
                                    <XAxis axisLine={false} tickLine={false} dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={chart.axisTick} tickFormatter={monthOf} minTickGap={40} />
                                    <YAxis axisLine={false} tickLine={false} tick={chart.axisTick} tickFormatter={val => amounts.axis(`${(Number(val) / 1000).toFixed(0)}k`)} />
                                    <Tooltip
                                        contentStyle={chart.tooltipStyle}
                                        labelStyle={chart.tooltipLabelStyle}
                                        labelFormatter={t => localISODate(new Date(Number(t)))}
                                        formatter={(value, name) => (Number(value) > 0 ? [amounts.money(Number(value), 'TWD'), layers.find(l => l.key === name)?.label ?? name] : [null, null])}
                                        itemSorter={item => -Number(item.value)}
                                    />
                                    <Brush dataKey="t" height={22} stroke={INVEST} fill="var(--viz-surface)" tickFormatter={monthOf} />
                                    {/* Cost only moves on a trade: steps, not slopes */}
                                    {layers.map(l => <Area key={l.key} type="stepAfter" dataKey={l.key} stackId="1" stroke="var(--viz-surface)" strokeWidth={1} fill={l.color} fillOpacity={1} isAnimationActive={false} />)}
                                </AreaChart>
                            </ResponsiveContainer>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-gray-600 dark:text-gray-300">
                            {layers.map(l => <span key={l.key} className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: l.color }} />{l.label}</span>)}
                        </div>
                    </>
                ) : (
                    <div className="h-40 flex items-center justify-center text-sm text-gray-500 dark:text-gray-400">記下第一筆買進後，這裡會顯示成本怎麼累積。</div>
                )}
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">各持股的台幣成本（依交易日匯率），隨買賣累積變化。</p>
            </Card>
            <WhatIfCard transactions={marketTrades} fxRateUSD={summary.fxRateUSD} exchangeRateJPY={summary.fxRateJPY} />
        </div>
    );
};
