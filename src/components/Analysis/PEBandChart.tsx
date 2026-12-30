import React from 'react';
import { computePEBand } from '../../utils/peBand';
import { INVEST, OTHER, tint } from '../../utils/palette';
import { SeriesChart, type ChartLine } from '../ui/SeriesChart';

interface PEBandChartProps {
    data: { date: string; close: number }[]; // Price History
    epsHistory: { date: string; eps: number }[]; // Quarterly EPS
    trailingEps?: number | null; // Fallback when quarterly EPS is unavailable
}

const fmt = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: v >= 1000 ? 0 : v >= 100 ? 1 : 2 });

/** Price against what it would be at the stock's own low to high P/E multiples. */
export const PEBandChart: React.FC<PEBandChartProps> = ({ data, epsHistory, trailingEps }) => {
    const band = React.useMemo(() => computePEBand(data, epsHistory, trailingEps), [data, epsHistory, trailingEps]);
    const { dates, lines } = React.useMemo(() => {
        const n = band.multiples.length;
        const lines: ChartLine[] = band.multiples.map((m, i) => ({
            // One hue, darker the more expensive
            id: `b${i}`, label: `${m}x`, color: tint(OTHER, 45 + (55 * i) / Math.max(1, n - 1)), values: band.rows.map(r => r.bands[i]), reference: true,
        }));
        lines.push({ id: 'price', label: '股價', color: INVEST, values: band.rows.map(r => r.price) });
        return { dates: band.rows.map(r => r.date), lines };
    }, [band]);

    if (dates.length < 2) {
        return <div className="h-40 flex items-center justify-center text-gray-500 dark:text-gray-400 text-sm">EPS 資料不足，無法繪製本益比河流圖</div>;
    }
    const note = band.mode === 'estimated'
        ? '沒有季度 EPS，以目前近四季 EPS 估算，倍數為固定值。'
        : band.mode === 'fixed'
            ? '歷史本益比資料不足，使用固定倍數。'
            : '倍數取自此股近期本益比分布的 10／25／50／75／90 百分位。';

    return (
        <div>
            {band.currentPE !== null && (
                <p className="text-xs text-gray-600 dark:text-gray-300 mb-1">
                    目前本益比 <b className="text-gray-900 dark:text-white">{band.currentPE.toFixed(1)}x</b>
                    {band.currentPercentile !== null && <>，位於歷史 <b className="text-gray-900 dark:text-white">{Math.round(band.currentPercentile * 100)}</b> 百分位</>}
                </p>
            )}
            <SeriesChart
                dates={dates} lines={lines} height={230} formatY={fmt} legend={false} padRight={44}
                label={`本益比河流圖${band.currentPE !== null ? `，目前 ${band.currentPE.toFixed(1)} 倍` : ''}`}
                overlay={g => band.multiples.map((m, i) => {
                    const v = band.rows[band.rows.length - 1].bands[i];
                    return v === null || v === undefined ? null : <text key={m} x={g.right + 6} y={g.y(v)} dy="0.35em" fontSize={11} fill="var(--viz-axis)">{m}x</text>;
                })}
            />
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">虛線是不同本益比倍數對應的股價。{note}</p>
        </div>
    );
};
