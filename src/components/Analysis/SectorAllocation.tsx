import React, { useEffect, useMemo, useState } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import type { StockAnalysis, Holding, Transaction } from '../../types';
import { fetchHistoricalSeries, toYahooSymbol } from '../../services/api';
import { getColorClass, localISODate } from '../../utils/format';
import { useChartTheme, useTheme } from '../../hooks/useTheme';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { ProgressBar } from '../ui/ProgressBar';
import { breakdownOf, computeSectorRows, CATEGORY_COLORS, CATEGORY_LABELS } from '../../utils/sectors';
import { usePrivacy } from '../../hooks/usePrivacy';
import { resultCache } from '../../services/persistCache';
import { OTHER } from '../../utils/palette';

interface SectorAllocationProps {
    holdings: Holding[];
    analysis: Record<string, StockAnalysis>;
    fxRateUSD: number;
    fxRateJPY: number;
    transactions: Transaction[];
}

interface HistoryState {
    loading: boolean;
    categoryReturns: Record<string, number>;      // category → 1y weighted return (fraction)
    allocationSeries: Record<string, any>[];      // [{date, [label]: percent}]
    chartCategories: string[];                    // labels present in allocationSeries
    excludedTickers: string[];                    // holdings without price history
}

// Computed history keyed by an input signature, so remounting the component
// (every view switch unmounts it) doesn't refetch and recompute everything.
const historyCache = resultCache<HistoryState>('sector', 6 * 3600_000);

export const SectorAllocation: React.FC<SectorAllocationProps> = ({ holdings, analysis, fxRateUSD, fxRateJPY, transactions }) => {
    const amounts = usePrivacy();
    const { colorMode } = useTheme();
    const chart = useChartTheme();
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    const [history, setHistory] = useState<HistoryState>({ loading: false, categoryReturns: {}, allocationSeries: [], chartCategories: [], excludedTickers: [] });
    // Fetch counter for the loading UI only — kept out of HistoryState so the
    // signature cache stays purely a result cache.
    const [histProgress, setHistProgress] = useState({ done: 0, total: 0 });

    const fxOf = (market: Holding['market']) => market === 'US' ? fxRateUSD : market === 'JP' ? fxRateJPY : 1;

    const { rows, assetClasses, hasEtfLookThrough } = useMemo(
        () => computeSectorRows(holdings, analysis),
        [holdings, analysis]
    );

    // Per-ticker cumulative share count over time, built once per transaction
    // set — sampling then walks a short sorted array instead of rescanning the
    // whole transaction list for every (sample date × holding) pair.
    const qtyTimeline = useMemo(() => {
        const byTicker: Record<string, { date: string; qty: number }[]> = {};
        [...transactions]
            .filter(t => t.type === 'BUY' || t.type === 'SELL')
            .sort((a, b) => a.date.localeCompare(b.date))
            .forEach(t => {
                const arr = byTicker[t.ticker] ?? (byTicker[t.ticker] = []);
                const prev = arr.length ? arr[arr.length - 1].qty : 0;
                arr.push({ date: t.date, qty: prev + (t.type === 'BUY' ? t.quantity : -t.quantity) });
            });
        return byTicker;
    }, [transactions]);

    // Content signature for the history computation. The effect below keys on
    // this instead of object identities (holdings/rows/analysis are recreated
    // every parent render), and the 6h bucket matches the TTL of the
    // underlying historical-series cache.
    const signature = useMemo(() => JSON.stringify({
        h: holdings.map(h => [h.ticker, h.market, Math.round(h.marketValue)]),
        t: transactions.map(t => [t.ticker, t.date, t.type, t.quantity]),
        a: holdings.map(h => [analysis[h.ticker]?.sector ?? '', analysis[h.ticker]?.industry ?? '']),
        fx: [fxRateUSD, fxRateJPY],
        bucket: Math.floor(Date.now() / (6 * 3_600_000)),
    }), [holdings, transactions, analysis, fxRateUSD, fxRateJPY]);

    // ------------------------------------------------------------
    // History: per-category 1y return and monthly allocation-share
    // series, computed from each holding's real price history and
    // the transaction record (share counts over time).
    // ------------------------------------------------------------
    useEffect(() => {
        if (holdings.length === 0) return;

        const cached = historyCache.get(signature);
        if (cached) {
            setHistory(cached);
            return;
        }

        let cancelled = false;

        (async () => {
            setHistory(prev => ({ ...prev, loading: true }));
            setHistProgress({ done: 0, total: holdings.length });

            const seriesList = await Promise.all(holdings.map(h =>
                fetchHistoricalSeries(toYahooSymbol(h.ticker, h.market), '1y').catch(() => [])
                    .then(s => {
                        if (!cancelled) setHistProgress(p => ({ ...p, done: p.done + 1 }));
                        return s;
                    })
            ));
            if (cancelled) return;

            const seriesByTicker: Record<string, { date: string; close: number }[]> = {};
            holdings.forEach((h, i) => { seriesByTicker[h.ticker] = seriesList[i]; });

            // --- 1y return per holding ---
            const holdingReturn: Record<string, number | null> = {};
            holdings.forEach(h => {
                const s = seriesByTicker[h.ticker];
                holdingReturn[h.ticker] = s.length >= 2 ? s[s.length - 1].close / s[0].close - 1 : null;
            });

            // --- category returns: weight each constituent's return by its
            //     contribution to the category (holdings without history are excluded) ---
            const categoryReturns: Record<string, number> = {};
            rows.forEach(row => {
                let weightSum = 0, acc = 0;
                row.constituents.forEach(c => {
                    const r = holdingReturn[c.ticker];
                    if (r !== null) { acc += r * c.value; weightSum += c.value; }
                });
                if (weightSum > 0) categoryReturns[row.category] = acc / weightSum;
            });

            // --- monthly allocation share over the past year ---
            const priceAt = (ticker: string, date: string): number | null => {
                const s = seriesByTicker[ticker];
                let last: number | null = null;
                for (const d of s) {
                    if (d.date > date) break;
                    last = d.close;
                }
                return last;
            };
            const qtyAt = (ticker: string, date: string): number => {
                const arr = qtyTimeline[ticker];
                if (!arr) return 0;
                let qty = 0;
                for (const p of arr) {
                    if (p.date > date) break;
                    qty = p.qty;
                }
                return Math.max(qty, 0);
            };

            const samples: string[] = [];
            const now = new Date();
            for (let i = 12; i >= 0; i--) {
                const d = new Date(now.getFullYear(), now.getMonth() - i + 1, 0); // month end
                samples.push(localISODate(i === 0 ? now : d));
            }

            // Cap the chart at the 7 biggest categories today; fold the rest
            const topCategories = rows.slice(0, 7).map(r => r.category);
            const labelOf = (category: string) =>
                topCategories.includes(category) ? (CATEGORY_LABELS[category] ?? category) : '其他類別';

            const allocationSeries: Record<string, any>[] = [];
            const seenLabels = new Set<string>();

            for (const date of samples) {
                const catValue: Record<string, number> = {};
                let total = 0;
                holdings.forEach(h => {
                    const qty = qtyAt(h.ticker, date);
                    if (qty <= 0) return;
                    const price = priceAt(h.ticker, date);
                    if (!price) return;
                    // Approximation: uses today's FX rate for the whole period
                    const value = qty * price * fxOf(h.market);
                    const a = analysis[h.ticker];
                    Object.entries(breakdownOf(h.ticker, a?.industry, a?.sector)).forEach(([category, weight]) => {
                        const label = labelOf(category);
                        catValue[label] = (catValue[label] || 0) + value * weight;
                        total += value * weight;
                    });
                });
                if (total <= 0) continue;

                const point: Record<string, any> = { date: date.slice(0, 7) };
                Object.entries(catValue).forEach(([label, v]) => {
                    point[label] = +(v / total * 100).toFixed(1);
                    seenLabels.add(label);
                });
                allocationSeries.push(point);
            }

            // Stable stacking order: biggest today first, 其他類別 last
            const chartCategories = [
                ...topCategories.map(c => CATEGORY_LABELS[c] ?? c).filter(l => seenLabels.has(l)),
                ...(seenLabels.has('其他類別') ? ['其他類別'] : []),
            ];

            const excludedTickers = holdings.filter(h => seriesByTicker[h.ticker].length === 0).map(h => h.ticker);

            if (!cancelled) {
                const next: HistoryState = { loading: false, categoryReturns, allocationSeries, chartCategories, excludedTickers };
                // Don't cache partial results while some sources are rate-limited,
                // so a later remount retries the missing tickers.
                if (excludedTickers.length === 0) {
                    historyCache.set(signature, next);
                }
                setHistory(next);
            }
        })();

        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- signature covers every input's content
    }, [signature]);

    if (rows.length === 0) {
        return (
            <div className="flex items-center justify-center h-[300px] text-gray-500 dark:text-gray-400">
                無產業資料
            </div>
        );
    }

    const maxPercent = rows[0].percent || 1;
    const colorOfLabel = (label: string): string => {
        const entry = Object.entries(CATEGORY_LABELS).find(([, l]) => l === label);
        return CATEGORY_COLORS[entry?.[0] ?? label] ?? OTHER;
    };

    return (
        <div className="w-full">
            {/* Asset-class summary */}
            <div className="flex flex-wrap gap-2 mb-4">
                {assetClasses.map(({ cls, percent }) => (
                    <div key={cls} className="px-3 py-1.5 rounded-lg bg-gray-50 dark:bg-gray-700/50 border border-gray-200 dark:border-gray-700">
                        <span className="text-xs text-gray-500 dark:text-gray-400 mr-2">{cls}</span>
                        <span className="text-sm font-bold text-gray-800 dark:text-gray-100">{percent.toFixed(1)}%</span>
                    </div>
                ))}
            </div>

            {/* Category bars — click to expand constituents */}
            <div className="space-y-1.5">
                {rows.map(row => {
                    const ret = history.categoryReturns[row.category];
                    const isOpen = !!expanded[row.category];
                    return (
                        <div key={row.category}>
                            <button
                                onClick={() => setExpanded(prev => ({ ...prev, [row.category]: !prev[row.category] }))}
                                className="w-full text-left group"
                            >
                                <div className="flex items-baseline justify-between mb-0.5">
                                    <span className="text-xs font-medium text-gray-600 dark:text-gray-300 flex items-center gap-1">
                                        {isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                                        {CATEGORY_LABELS[row.category] ?? row.category}
                                        <span className="text-gray-500 dark:text-gray-400">· {row.constituents.length} 項</span>
                                    </span>
                                    <span className="flex items-baseline gap-2">
                                        {ret !== undefined && (
                                            <span className={`text-[10px] font-medium tabular-nums ${getColorClass(ret, colorMode)}`}>
                                                1Y {ret >= 0 ? '+' : ''}{(ret * 100).toFixed(1)}%
                                            </span>
                                        )}
                                        <span className="text-xs font-semibold text-gray-700 dark:text-gray-200 tabular-nums">
                                            {row.percent.toFixed(1)}%
                                        </span>
                                    </span>
                                </div>
                                <div className="w-full h-2.5 bg-gray-100 dark:bg-gray-700/60 rounded overflow-hidden">
                                    <div
                                        className="h-full rounded transition-all"
                                        style={{
                                            width: `${Math.max((row.percent / maxPercent) * 100, 1.5)}%`,
                                            backgroundColor: CATEGORY_COLORS[row.category] ?? CATEGORY_COLORS['Unknown'],
                                        }}
                                    />
                                </div>
                            </button>

                            {isOpen && (
                                <div className="ml-4 mt-1.5 mb-2 space-y-1">
                                    {row.constituents.map(c => (
                                        <div key={c.ticker} className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
                                            <span>
                                                {c.ticker}
                                                {c.isEtfPortion && <span className="ml-1 px-1 py-px rounded bg-gray-100 dark:bg-gray-700 text-[9px]">ETF 成份</span>}
                                            </span>
                                            <span className="tabular-nums">
                                                {amounts.money(c.value, 'TWD')}
                                                <span className="text-gray-500 dark:text-gray-400 ml-1.5">
                                                    {row.value > 0 ? `${(c.value / row.value * 100).toFixed(0)}%` : ''}
                                                </span>
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Allocation share over time */}
            <div className="mt-5">
                <div className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">歷史比例變化 (1Y，每月)</div>
                {history.loading ? (
                    <div className="h-[180px] flex items-center justify-center">
                        <ProgressBar
                            done={histProgress.done}
                            total={histProgress.total}
                            label={`歷史資料載入中…(${histProgress.done}/${histProgress.total})`}
                        />
                    </div>
                ) : history.allocationSeries.length >= 2 ? (
                    <div className="w-full h-[190px]">
                        <ResponsiveContainer width="100%" height="100%">
                            <AreaChart data={history.allocationSeries} stackOffset="expand" margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
                                <CartesianGrid vertical={false} stroke={chart.gridStroke} />
                                <XAxis dataKey="date" tick={chart.smallAxisTick} axisLine={false} tickLine={false} />
                                <YAxis tickFormatter={(v) => `${Math.round(v * 100)}%`} tick={chart.smallAxisTick} axisLine={false} tickLine={false} />
                                <Tooltip
                                    contentStyle={chart.tooltipStyle}
                                    labelStyle={chart.tooltipLabelStyle}
                                    formatter={(value, name) => [`${value}%`, name]}
                                />
                                {history.chartCategories.map(label => (
                                    <Area
                                        key={label}
                                        type="monotone"
                                        dataKey={label}
                                        stackId="1"
                                        stroke={colorOfLabel(label)}
                                        fill={colorOfLabel(label)}
                                        fillOpacity={0.75}
                                    />
                                ))}
                            </AreaChart>
                        </ResponsiveContainer>
                    </div>
                ) : (
                    <div className="h-[60px] flex items-center text-xs text-gray-500 dark:text-gray-400">歷史價格資料不足，暫無法顯示比例變化。</div>
                )}
            </div>

            <div className="text-[10px] text-gray-500 dark:text-gray-400 mt-3 space-y-0.5">
                {hasEtfLookThrough && <div>* ETF 已按成份近似權重拆解至產業／資產類別（權重為近似值）</div>}
                <div>* 分類報酬率為成份 1 年價格報酬的持有金額加權；歷史比例以目前匯率換算。</div>
                {history.excludedTickers.length > 0 && (
                    <div className="text-amber-500/80">
                        * {history.excludedTickers.join('、')} 暫時取不到歷史價格（資料源限流），未計入報酬率與歷史比例，稍後重新整理即可補上。
                    </div>
                )}
            </div>
        </div>
    );
};
