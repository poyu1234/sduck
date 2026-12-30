import React, { useDeferredValue, useMemo } from 'react';
import type { PortfolioSummary } from '../../types';
import type { ProjectionSettings } from '../../types/strategy';
import { useSetting } from '../../services/dataStore';
import { usePrivacy } from '../../hooks/usePrivacy';
import { getLatestRiskMetrics } from '../../hooks/useRiskMetrics';
import { project } from '../../utils/projection';
import { compactTWD } from '../../utils/chartScale';
import { formatPercent, localISODate } from '../../utils/format';
import { INVEST, OTHER, SERIES } from '../../utils/palette';
import { Card } from '../ui/Card';
import { SeriesChart, type ChartLine } from '../ui/SeriesChart';
import { NumberField } from './NumberField';

/** 長期試算: how saving every month could turn out, as a range rather than one line. */
export const ProjectionPanel: React.FC<{ summary: PortfolioSummary }> = ({ summary }) => {
    const amounts = usePrivacy();
    const [s, setS] = useSetting('projection');
    const set = (part: Partial<ProjectionSettings>) => setS(p => ({ ...p, ...part }));
    const start = Math.round(summary.totalNetWorthTWD);
    const input = useDeferredValue(useMemo(() => ({ start, s }), [start, s]));
    const r = useMemo(() => project(input.start, input.s), [input]);
    const ownVol = getLatestRiskMetrics()?.metrics.annVol ?? null;

    const { dates, lines, band } = useMemo(() => {
        const today = new Date();
        const dates = r.years.map(y => localISODate(new Date(today.getFullYear(), today.getMonth() + Math.round(y * 12), 1)));
        const lines: ChartLine[] = [
            { id: 'p50', label: '中間情況', color: INVEST, values: r.p50 },
            { id: 'paid', label: '投入的本金', color: OTHER, values: r.paidIn, reference: true },
            ...(input.s.goalTWD > 0 ? [{ id: 'goal', label: '目標', color: SERIES[1], values: r.years.map(() => input.s.goalTWD), reference: true }] : []),
        ];
        return { dates, lines, band: { label: '十次有八次落在這裡', color: INVEST, lower: r.p10, upper: r.p90 } };
    }, [r, input.s.goalTWD]);
    const money = useMemo(() => (v: number) => (amounts.hidden ? amounts.money(v, 'TWD') : `NT$${compactTWD(v)}`), [amounts]);
    const axis = useMemo(() => (v: number) => amounts.axis(compactTWD(v)), [amounts]);
    const end = r.p50.length - 1;

    return (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] gap-6 items-start">
            <Card title="假設">
                <div className="grid grid-cols-2 gap-3">
                    <NumberField label="試算幾年" value={s.years} onCommit={v => set({ years: Math.round(v) })} min={1} max={60} digits={0} suffix="年" />
                    <NumberField label="每月投入" value={s.monthlyTWD} onCommit={v => set({ monthlyTWD: v })} min={-1e7} max={1e7} digits={0} suffix="NT$" />
                    <NumberField label="年化報酬" value={s.annualReturn} onCommit={v => set({ annualReturn: v })} scale={100} min={-0.2} max={0.3} suffix="%" />
                    <NumberField label="年化波動" value={s.volatility} onCommit={v => set({ volatility: v })} scale={100} min={0} max={0.8} suffix="%" />
                    <NumberField label="通膨" value={s.inflation} onCommit={v => set({ inflation: v })} scale={100} min={-0.05} max={0.2} suffix="%" />
                    <NumberField label="目標金額（可不填）" value={s.goalTWD} onCommit={v => set({ goalTWD: v })} min={0} max={1e11} digits={0} suffix="NT$" />
                </div>
                {ownVol !== null && Math.abs(ownVol - s.volatility) > 0.005 && (
                    <button onClick={() => set({ volatility: Math.round(ownVol * 1000) / 1000 })} className="mt-3 text-sm text-blue-600 dark:text-blue-300 hover:underline">
                        套用目前持股近一年的波動 {formatPercent(ownVol * 100)}
                    </button>
                )}
                <p className="mt-3 text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                    從目前淨值 {amounts.money(start, 'TWD')}（含現金）開始。每月投入填負數代表提領。年化報酬是你的假設，不是預測：近幾年的高報酬不適合直接拿來推 20 年。
                </p>
            </Card>

            <Card title={`${input.s.years} 年後，以今天的購買力計算`}>
                <div className="flex flex-wrap items-end gap-x-8 gap-y-3 mb-3">
                    <div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">中間情況</div>
                        <div className="text-3xl font-bold tabular-nums">{money(r.p50[end])}</div>
                    </div>
                    <div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">較差（十次有一次更低）</div>
                        <div className="text-xl font-semibold tabular-nums">{money(r.p10[end])}</div>
                    </div>
                    <div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">較好（十次有一次更高）</div>
                        <div className="text-xl font-semibold tabular-nums">{money(r.p90[end])}</div>
                    </div>
                    {r.goalChance !== null && (
                        <div>
                            <div className="text-xs text-gray-500 dark:text-gray-400">達到目標的機會</div>
                            <div className="text-xl font-semibold tabular-nums">{formatPercent(r.goalChance * 100)}</div>
                        </div>
                    )}
                </div>
                <SeriesChart dates={dates} lines={lines} band={band} height={300} include={0} formatY={money} formatAxis={axis} formatDate={d => `${d.slice(0, 4)} 年 ${Number(d.slice(5, 7))} 月`}
                    label={`${input.s.years} 年資產試算，中間情況 ${money(r.p50[end])}`} />
                <p className="mt-3 text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                    模擬 2,000 種未來，每月報酬隨機，平均與波動照左邊的假設。
                    {r.goalYear !== null && ` 一半的情況在第 ${r.goalYear.toFixed(1)} 年前碰到目標。`}
                    {` 最後低於投入本金的機會約 ${formatPercent(r.lossChance * 100)}。`}
                    沒有計入稅、手續費與真實市場偶爾出現的極端大跌。
                </p>
            </Card>
        </div>
    );
};
