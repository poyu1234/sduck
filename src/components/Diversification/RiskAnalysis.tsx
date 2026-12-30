import React, { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid, Cell } from 'recharts';
import type { Holding } from '../../types';
import type { RiskMetrics } from '../../hooks/useRiskMetrics';
import { riskLevel, riskScore, topConcentration } from '../../utils/riskScore';
import { formatPercent, getColorClass } from '../../utils/format';
import { useChartTheme, useTheme } from '../../hooks/useTheme';
import { BacktestNote } from '../ui/BacktestNote';
import { Segmented } from '../ui/Segmented';
import { INVEST, OTHER, SERIES } from '../../utils/palette';

type Tab = 'annVol' | 'maxDrawdown' | 'beta';
const TABS: { value: Tab; label: string }[] = [
    { value: 'annVol', label: '年化波動' },
    { value: 'maxDrawdown', label: '最大回撤' },
    { value: 'beta', label: 'Beta' },
];

const pct = (v: number | null | undefined) => (v === null || v === undefined ? 'N/A' : formatPercent(v * 100));
const num = (v: number | null | undefined) => (v === null || v === undefined ? 'N/A' : v.toFixed(2));

/** Risk score, portfolio vs benchmark table and per-holding bars. */
export const RiskAnalysis: React.FC<{
    metrics: RiskMetrics;
    /** every holding (bonds included), for concentration */
    holdings: Holding[];
    benchLabel: string;
    riskFree: number;
}> = ({ metrics, holdings, benchLabel, riskFree }) => {
    const { colorMode } = useTheme();
    const chart = useChartTheme();
    const [tab, setTab] = useState<Tab>('annVol');

    const top3 = useMemo(() => topConcentration(holdings.map(h => h.marketValueTWD)), [holdings]);
    const portfolio = riskScore({ vol: metrics.annVol, drawdown: metrics.maxDrawdown, concentration: holdings.length > 0 ? top3 : null, beta: metrics.beta });
    const bench = metrics.benchmark ? riskScore({ vol: metrics.benchmark.annVol, drawdown: metrics.benchmark.maxDrawdown, beta: 1 }) : null;

    const bars = useMemo(() => [...metrics.holdingRisk]
        .sort((a, b) => b[tab] - a[tab])
        .map(h => ({ ticker: h.ticker, value: tab === 'beta' ? h[tab] : h[tab] * 100 })), [metrics.holdingRisk, tab]);
    const benchValue = metrics.benchmark
        ? (tab === 'beta' ? 1 : (tab === 'annVol' ? metrics.benchmark.annVol : metrics.benchmark.maxDrawdown) * 100)
        : null;

    if (metrics.loading && metrics.history.length === 0) {
        return <div className="text-sm text-gray-500 dark:text-gray-400 animate-pulse py-10 text-center">風險指標計算中…</div>;
    }
    if (!portfolio) {
        return <div className="text-sm text-gray-500 dark:text-gray-400 py-10 text-center">歷史資料不足，暫無法計算風險指標</div>;
    }

    const rows: { label: string; p: string; b: string; tone?: [number | null, number | null] }[] = [
        { label: '年化報酬', p: pct(metrics.annReturn), b: pct(metrics.benchmarkAnnReturn), tone: [metrics.annReturn, metrics.benchmarkAnnReturn] },
        { label: '年化波動', p: pct(metrics.annVol), b: pct(metrics.benchmark?.annVol) },
        { label: '最大回撤', p: pct(metrics.maxDrawdown), b: pct(metrics.benchmark?.maxDrawdown) },
        { label: '前三大集中度', p: pct(top3), b: '—' },
        { label: 'Beta', p: num(metrics.beta), b: '1.00' },
        { label: 'Sharpe', p: num(metrics.sharpeRatio), b: num(metrics.benchmark?.sharpe) },
        { label: 'Sortino', p: num(metrics.sortinoRatio), b: num(metrics.benchmark?.sortino) },
    ];

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-6">
                <div className="space-y-4">
                    {[{ label: '投資組合', s: portfolio, color: INVEST }, ...(bench ? [{ label: benchLabel, s: bench, color: OTHER }] : [])].map(({ label, s, color }) => (
                        <div key={label}>
                            <div className="flex items-baseline justify-between">
                                <span className="text-sm text-gray-600 dark:text-gray-300">{label}</span>
                                <span className="tabular-nums">
                                    <span className="text-2xl font-bold">{Math.round(s.score)}</span>
                                    <span className="text-xs text-gray-500 dark:text-gray-400"> / 100・風險{riskLevel(s.score)}</span>
                                </span>
                            </div>
                            <div className="h-2 mt-1.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                                <div className="h-full rounded-full" style={{ width: `${s.score}%`, backgroundColor: color }} />
                            </div>
                        </div>
                    ))}
                    <div className="rounded-lg bg-gray-50 dark:bg-gray-700/40 p-3 text-xs space-y-1">
                        <div className="text-gray-500 dark:text-gray-400 mb-1">投資組合分數組成（各項線性換算為 0–100 後平均）</div>
                        {portfolio.parts.map(p => (
                            <div key={p.key} className="flex items-center gap-2">
                                <span className="w-20 text-gray-600 dark:text-gray-300">{p.label}</span>
                                <div className="flex-1 h-1.5 rounded bg-gray-200 dark:bg-gray-600 overflow-hidden">
                                    <div className="h-full rounded" style={{ width: `${p.score}%`, backgroundColor: INVEST }} />
                                </div>
                                <span className="w-8 text-right tabular-nums text-gray-700 dark:text-gray-200">{Math.round(p.score)}</span>
                            </div>
                        ))}
                        <div className="text-[11px] text-gray-500 dark:text-gray-400 pt-1">
                            0 分與 100 分的對應：年化波動 0%–40%、最大回撤 0%–50%、前三大集中度 33%–100%、Beta 0–2。Sduck 自訂公式，基準不計集中度。
                        </div>
                    </div>
                </div>

                <table className="w-full text-sm self-start">
                    <thead>
                        <tr className="text-xs text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
                            <th className="text-left font-medium py-1.5">指標</th>
                            <th className="text-right font-medium py-1.5">投資組合</th>
                            <th className="text-right font-medium py-1.5">{benchLabel}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(r => (
                            <tr key={r.label} className="border-b border-gray-100 dark:border-gray-700/60 last:border-0">
                                <td className="py-1.5 text-gray-600 dark:text-gray-300">{r.label}</td>
                                <td className={`py-1.5 text-right font-semibold tabular-nums ${r.tone?.[0] != null ? getColorClass(r.tone[0], colorMode) : 'text-gray-800 dark:text-gray-100'}`}>{r.p}</td>
                                <td className={`py-1.5 text-right tabular-nums ${r.tone?.[1] != null ? getColorClass(r.tone[1], colorMode) : 'text-gray-600 dark:text-gray-300'}`}>{r.b}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {bars.length > 0 && (
                <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <div className="text-sm font-medium text-gray-700 dark:text-gray-200">各持股</div>
                        <Segmented label="風險指標" value={tab} onChange={setTab} options={TABS} />
                    </div>
                    <div style={{ height: Math.max(160, bars.length * 26 + 30) }}>
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={bars} layout="vertical" margin={{ top: 18, right: 24, left: 4, bottom: 4 }}>
                                <CartesianGrid horizontal={false} stroke={chart.gridStroke} />
                                <XAxis axisLine={false} tickLine={false} type="number" tick={chart.smallAxisTick} tickFormatter={v => (tab === 'beta' ? Number(v).toFixed(1) : `${Number(v).toFixed(0)}%`)} />
                                <YAxis axisLine={false} tickLine={false} type="category" dataKey="ticker" tick={chart.smallAxisTick} width={64} interval={0} />
                                <Tooltip
                                    contentStyle={chart.tooltipStyle}
                                    cursor={{ fill: chart.gridStroke, opacity: 0.4 }}
                                    formatter={(v) => [tab === 'beta' ? Number(v).toFixed(2) : `${Number(v).toFixed(1)}%`, TABS.find(t => t.value === tab)!.label]}
                                />
                                {benchValue !== null && (
                                    <ReferenceLine x={benchValue} stroke={chart.muted} strokeDasharray="4 4" label={{ value: benchLabel, position: 'top', fontSize: 10, fill: chart.muted }} />
                                )}
                                <Bar dataKey="value" radius={[0, 3, 3, 0]} isAnimationActive={false}>
                                    {bars.map(b => <Cell key={b.ticker} fill={benchValue !== null && b.value > benchValue ? SERIES[1] : SERIES[0]} />)}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                    <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">* 台幣計價（含匯率變動），高於基準的標成橘色。Beta 對 {benchLabel}。</div>
                </div>
            )}

            <div className="space-y-0.5">
                <BacktestNote metrics={metrics} />
                <div className="text-[11px] text-gray-500 dark:text-gray-400">* 無風險利率 {formatPercent(riskFree * 100)}，可在「資料與設定」調整。Sortino 只以下跌波動計算風險。</div>
            </div>
        </div>
    );
};
