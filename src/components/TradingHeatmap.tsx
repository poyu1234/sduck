import React, { useMemo } from 'react';
import type { Transaction } from '../types';
import { localISODate } from '../utils/format';
import { INVEST, tint } from '../utils/palette';

type DayCell = { date: string; count: number } | null;

interface TradingHeatmapProps {
    transactions: Transaction[];
    className?: string;
}

export const TradingHeatmap: React.FC<TradingHeatmapProps> = ({ transactions, className = '' }) => {
    // 1. Process data: Count trades per date (YYYY-MM-DD)
    const data = useMemo(() => {
        const map = new Map<string, number>();
        transactions.forEach(t => {
            const date = t.date.split('T')[0];
            map.set(date, (map.get(date) || 0) + 1);
        });
        return map;
    }, [transactions]);

    // 2. Generate Grid (Last 365 Days)
    const weeks = useMemo(() => {
        const today = new Date();
        const result: DayCell[][] = [];
        let currentWeek: DayCell[] = [];

        // Start from 52 weeks ago (approx)
        // Find the Sunday of 52 weeks ago
        const end = new Date(today);
        const start = new Date(today);
        start.setDate(start.getDate() - 364); // 52 weeks * 7 = 364

        // Align start to Sunday if needed? GitHub starts Sunday.
        // Let's just loop day by day
        for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
            const dateStr = localISODate(d);

            // If new week (Sunday), push old week
            if (d.getDay() === 0 && currentWeek.length > 0) {
                result.push(currentWeek);
                currentWeek = [];
            }

            // Fill empty slots if week starts mid-way?
            // Simplified: Just push days.
            // If first week is partial, fill predecessors with null/empty?
            if (result.length === 0 && currentWeek.length === 0) {
                // Pad start if needed
                for (let i = 0; i < d.getDay(); i++) {
                    currentWeek.push(null);
                }
            }

            currentWeek.push({
                date: dateStr,
                count: data.get(dateStr) || 0
            });
        }
        if (currentWeek.length > 0) result.push(currentWeek);
        return result;
    }, [data]);

    const level = (count: number) => (count === 0 ? 'var(--viz-grid)' : tint(INVEST, count === 1 ? 35 : count <= 3 ? 65 : 100));

    const monthLabels = useMemo(() => {
        const labels: { index: number; label: string }[] = [];
        let lastMonth = -1;

        weeks.forEach((week, index) => {
            const firstDay = week.find(d => d !== null);
            if (!firstDay) return;

            const date = new Date(firstDay.date);
            const month = date.getMonth();

            // The first column can be a few days of a month that ends right away
            if (month !== lastMonth && (labels.length === 0 || index - labels[labels.length - 1].index > 2)) {
                labels.push({ index, label: date.toLocaleString('zh-TW', { month: 'short' }) });
                lastMonth = month;
            }
        });
        return labels;
    }, [weeks]);

    // Columns share the width, so a year always fits; phones scroll
    const columns = { gridTemplateColumns: `repeat(${weeks.length}, minmax(8px, 1fr))` };
    return (
        <div className={`overflow-x-auto ${className}`}>
            <div className="min-w-[560px]">
                <div className="grid gap-[3px] h-5 text-xs text-gray-500 dark:text-gray-400" style={columns}>
                    {monthLabels.map(m => <span key={`${m.label}-${m.index}`} className="whitespace-nowrap w-0" style={{ gridColumn: m.index + 1, gridRow: 1 }}>{m.label}</span>)}
                </div>
                <div className="grid gap-[3px]" style={columns} role="img" aria-label="近一年每天的交易筆數">
                    {weeks.map((week, w) => (
                        <div key={w} className="grid grid-rows-7 gap-[3px] content-start">
                            {week.map((day, d) => (day
                                ? <div key={day.date} className="aspect-square rounded-[3px]" style={{ backgroundColor: level(day.count) }} title={`${day.date}：${day.count} 筆交易`} />
                                : <div key={`empty-${d}`} className="aspect-square" />))}
                        </div>
                    ))}
                </div>
            </div>
            <div className="flex justify-end items-center gap-1 mt-3 text-xs text-gray-500 dark:text-gray-400">
                <span className="mr-1">少</span>
                {[0, 1, 2, 4].map(n => <div key={n} className="w-3 h-3 rounded-[3px]" style={{ backgroundColor: level(n) }} />)}
                <span className="ml-1">多</span>
            </div>
        </div>
    );
};
