import React from 'react';
import { BENCHMARKS, PERIODS } from '../../utils/benchmarks';
import { Segmented } from './Segmented';

/** Benchmark select + period buttons for the backtest and risk cards. */
export const BenchmarkControls: React.FC<{
    benchmark: string;
    period: string;
    onBenchmark: (ticker: string) => void;
    onPeriod: (period: string) => void;
}> = ({ benchmark, period, onBenchmark, onPeriod }) => (
    <div className="flex flex-wrap items-center gap-2">
        <select
            value={benchmark}
            onChange={(e) => onBenchmark(e.target.value)}
            className="h-8 text-xs rounded-lg px-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600"
            aria-label="比較基準"
        >
            {BENCHMARKS.map(b => <option key={b.value} value={b.value}>{b.label}</option>)}
        </select>
        <Segmented label="期間" value={period} options={PERIODS} onChange={onPeriod} />
    </div>
);
