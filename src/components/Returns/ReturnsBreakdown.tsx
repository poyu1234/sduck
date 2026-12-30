import React, { useEffect, useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell, ReferenceLine } from 'recharts';
import type { Market, PortfolioSummary, Transaction } from '../../types';
import { contributions, inceptionWaterfall, periodReturns, waterfallBars, type WaterfallStep } from '../../utils/returnsBreakdown';
import { priceOn } from '../../utils/returns';
import { fetchHistoricalSeries, toYahooSymbol } from '../../services/api';
import { getColorClass, localISODate } from '../../utils/format';
import { usePrivacy } from '../../hooks/usePrivacy';
import { useChartTheme, useTheme } from '../../hooks/useTheme';
import { runPool } from '../../utils/pool';
import { INVEST } from '../../utils/palette';
import { Segmented } from '../ui/Segmented';

type PeriodId = 'inception' | 'ytd' | '1y';
const PERIODS: { value: PeriodId; label: string }[] = [
    { value: 'inception', label: '成立以來' },
    { value: 'ytd', label: '今年' },
    { value: '1y', label: '近一年' },
];

const startOf = (id: Exclude<PeriodId, 'inception'>, today: string) =>
    id === 'ytd' ? `${Number(today.slice(0, 4)) - 1}-12-31` : localISODate(new Date(Date.parse(`${today}T12:00:00`) - 365 * 86400000));

// Start-of-period closes, per symbol and start date (the series cache is hourly)
const startPrices = new Map<string, number | null>();
const keyOf = (market: Market, ticker: string, start: string) => `${market}:${ticker}@${start}`;

/** Closes on the start date of everything held then, plus USD / JPY rates. */
function useStartPrices(trades: Transaction[], start: string | null, exclude: ReadonlySet<string>) {
    // signature of the last finished load: until then, missing prices may just be on their way
    const [finished, setFinished] = useState<string | null>(null);
    const needed = useMemo(() => {
        if (!start) return [];
        const shares = new Map<string, { market: Market; q: number }>();
        for (const t of trades) {
            if (t.date > start || exclude.has(t.ticker) || t.ticker === 'CASH') continue;
            const s = shares.get(t.ticker) ?? { market: t.market, q: 0 };
            if (t.type === 'BUY') s.q += t.quantity;
            if (t.type === 'SELL') s.q -= t.quantity;
            shares.set(t.ticker, s);
        }
        return [...shares].filter(([, s]) => s.q > 1e-9).map(([ticker, s]) => ({ ticker, market: s.market }));
    }, [trades, start, exclude]);
    const signature = `${start}|${needed.map(n => `${n.market}:${n.ticker}`).join(',')}`;

    useEffect(() => {
        if (!start) return;
        const todo = [
            ...needed.filter(n => !startPrices.has(keyOf(n.market, n.ticker, start))).map(n => ({ key: keyOf(n.market, n.ticker, start), symbol: toYahooSymbol(n.ticker, n.market) })),
            ...(['USD', 'JPY'] as const).filter(c => !startPrices.has(`fx:${c}@${start}`)).map(c => ({ key: `fx:${c}@${start}`, symbol: c === 'USD' ? 'TWD=X' : 'JPYTWD=X' })),
        ];
        let cancelled = false;
        if (todo.length === 0) {
            Promise.resolve().then(() => { if (!cancelled) setFinished(signature); });
            return () => { cancelled = true; };
        }
        runPool(todo, 3, async item => {
            const series = await fetchHistoricalSeries(item.symbol, '2y').catch(() => []);
            const price = priceOn(series, start);
            // a failed fetch isn't remembered, so a later visit retries
            if (series.length > 0) startPrices.set(item.key, price);
        }).then(() => { if (!cancelled) setFinished(signature); });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- signature covers the inputs
    }, [signature]);

    return {
        price: (market: Market, ticker: string) => (start ? startPrices.get(keyOf(market, ticker, start)) ?? null : null),
        fx: (c: 'USD' | 'JPY') => (start ? startPrices.get(`fx:${c}@${start}`) ?? null : null),
        loading: !!start && finished !== signature,
    };
}

/** Waterfall of where the P&L came from, and the biggest winners and losers. */
export const ReturnsBreakdown: React.FC<{
    summary: PortfolioSummary;
    /** in today's shares */
    transactions: Transaction[];
    bondTickers: ReadonlySet<string>;
}> = ({ summary, transactions, bondTickers }) => {
    const amounts = usePrivacy();
    const chart = useChartTheme();
    const { colorMode } = useTheme();
    const [period, setPeriod] = useState<PeriodId>('inception');
    const today = localISODate();
    const start = period === 'inception' ? null : startOf(period, today);
    const fx = useMemo(() => ({ USD: summary.fxRateUSD, JPY: summary.fxRateJPY }), [summary.fxRateUSD, summary.fxRateJPY]);
    const prices = useStartPrices(transactions, start, bondTickers);

    const result = useMemo((): { steps: WaterfallStep[]; top: { ticker: string; total: number; detail?: string }[]; missing: string[] } => {
        if (!start) {
            const c = contributions(summary, transactions);
            const detail = (r: typeof c[number]) => `未實現 ${amounts.signedMoney(r.unrealized, 'TWD')}・已實現 ${amounts.signedMoney(r.realized, 'TWD')}・股利 ${amounts.signedMoney(r.dividends, 'TWD')}${r.held ? '' : '・已出清'}`;
            return { steps: inceptionWaterfall(summary), top: c.map(r => ({ ticker: r.ticker, total: r.total, detail: detail(r) })), missing: [] };
        }
        const r = periodReturns({
            trades: transactions, holdings: summary.holdings, realizedEvents: summary.realizedEvents, start, end: today, fx,
            startPrice: prices.price,
            startFx: { USD: prices.fx('USD') ?? fx.USD, JPY: prices.fx('JPY') ?? fx.JPY },
            exclude: bondTickers,
        });
        return { steps: r.steps, top: r.byTicker, missing: r.missing };
    }, [start, summary, transactions, today, fx, prices, bondTickers, amounts]);

    const bars = waterfallBars(result.steps);
    const winners = result.top.filter(r => r.total > 0).slice(0, 5);
    const losers = result.top.filter(r => r.total < 0).slice(-5).reverse();
    const barColor = (key: WaterfallStep['key'], v: number) => (key === 'total' ? INVEST : v >= 0 ? chart.up : chart.down);

    return (
        <div className="space-y-5">
            <Segmented label="期間" value={period} onChange={setPeriod} options={PERIODS} />

            {start && prices.loading ? (
                <div className="h-[240px] flex items-center justify-center text-sm text-gray-500 dark:text-gray-400 animate-pulse">正在讀取 {start} 的收盤價與匯率…</div>
            ) : (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-6">
                <div>
                    <div className="h-[240px] -ml-2">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={bars} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
                                <CartesianGrid vertical={false} stroke={chart.gridStroke} />
                                <XAxis axisLine={false} tickLine={false} dataKey="label" tick={chart.smallAxisTick} interval={0} tickFormatter={v => String(v).replace(/（.*）|與利息/g, '')} />
                                <YAxis axisLine={false} tickLine={false} tick={chart.smallAxisTick} width={48} tickFormatter={v => amounts.axis(Math.abs(Number(v)) >= 1000 ? `${(Number(v) / 1000).toFixed(0)}k` : String(Math.round(Number(v))))} />
                                <ReferenceLine y={0} stroke={chart.muted} />
                                <Tooltip
                                    contentStyle={chart.tooltipStyle}
                                    labelStyle={chart.tooltipLabelStyle}
                                    cursor={{ fill: chart.gridStroke, opacity: 0.4 }}
                                    formatter={(_v, _name, item) => [amounts.signedMoney((item.payload as { signed: number }).signed, 'TWD'), '']}
                                />
                                <Bar dataKey="base" stackId="w" fill="transparent" tooltipType="none" isAnimationActive={false} />
                                <Bar dataKey="value" stackId="w" isAnimationActive={false} radius={[2, 2, 2, 2]}>
                                    {bars.map(b => <Cell key={b.key} fill={barColor(b.key, b.signed)} />)}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mt-2">
                        {result.steps.map(s => (
                            <div key={s.key} className={`rounded p-2 ${s.key === 'total' ? 'bg-blue-50 dark:bg-blue-900/20' : 'bg-gray-50 dark:bg-gray-700/40'}`}>
                                <div className="text-[11px] text-gray-500 dark:text-gray-400">{s.label}</div>
                                <div className={`text-sm font-bold tabular-nums ${getColorClass(s.value, colorMode)}`}>{amounts.signedMoney(s.value, 'TWD')}</div>
                            </div>
                        ))}
                    </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-5">
                    {[{ title: '貢獻最多', rows: winners }, { title: '拖累最多', rows: losers }].map(col => (
                        <div key={col.title}>
                            <div className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-1.5">{col.title}</div>
                            {col.rows.length === 0 ? <div className="text-xs text-gray-500 dark:text-gray-400">無</div> : (
                                <ul className="space-y-1">
                                    {col.rows.map(r => (
                                        <li key={r.ticker} className="flex items-center gap-2 text-sm" title={r.detail}>
                                            <span className="font-medium text-gray-800 dark:text-gray-100 w-16 truncate">{r.ticker}</span>
                                            <div className="flex-1 h-1.5 bg-gray-100 dark:bg-gray-700 rounded overflow-hidden">
                                                <div className="h-full rounded" style={{ width: `${Math.min(100, (Math.abs(r.total) / Math.max(...col.rows.map(x => Math.abs(x.total)))) * 100)}%`, backgroundColor: r.total >= 0 ? chart.up : chart.down }} />
                                            </div>
                                            <span className={`w-24 text-right tabular-nums text-xs ${getColorClass(r.total, colorMode)}`}>{amounts.signedMoney(r.total, 'TWD')}</span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    ))}
                </div>
            </div>
            )}

            <div className="text-[11px] text-gray-500 dark:text-gray-400 space-y-0.5">
                {period === 'inception' ? (
                    <div>* 成本依交易日匯率，匯率一欄是未實現、已實現與外幣交割現金的匯率損益合計；各段加總等於總損益。股利含債券利息與前手息。游標移到個股上看組成。</div>
                ) : (
                    <>
                        <div>* 期間損益 = 期末市值 − 期初市值（{start} 收盤與匯率）− 期間買進 + 賣出所得 + 股利。已實現是相對成本計算，未實現變動是其餘部分；債券不計，外幣交割的匯率細節不另拆。</div>
                        {!prices.loading && result.missing.length > 0 && <div className="text-amber-500/80">* {result.missing.join('、')} 取不到期初價格，未計入。</div>}
                    </>
                )}
            </div>
        </div>
    );
};
