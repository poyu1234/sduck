import React, { useId, useMemo, useState } from 'react';
import { useElementWidth } from '../../hooks/useElementWidth';
import { linePath, nearestIndex, niceTicks, timeTicks } from '../../utils/chartScale';
import { wash } from '../../utils/palette';

export interface ChartLine {
    id: string;
    label: string;
    color: string;
    values: (number | null)[];
    /** A dashed, thinner line: a reference, not the subject */
    reference?: boolean;
    /** Fill down to the bottom of the plot */
    area?: boolean;
}

export interface ChartGeometry {
    x: (index: number) => number;
    y: (value: number) => number;
    left: number;
    right: number;
    bottom: number;
}

interface SeriesChartProps {
    dates: string[];
    lines: ChartLine[];
    height?: number;
    /** What the chart shows, for screen readers */
    label: string;
    formatY: (v: number) => string;
    /** Axis labels; defaults to formatY */
    formatAxis?: (v: number) => string;
    /** Always include this value on the y axis (0 for returns) */
    include?: number;
    /** Shaded range behind the lines */
    band?: { label: string; color: string; lower: number[]; upper: number[] };
    /** Extra room at the right edge */
    padRight?: number;
    /** More rows for the tooltip */
    details?: (index: number) => { label: string; value: React.ReactNode }[];
    /** Drawn over the plot in the same coordinates */
    overlay?: (g: ChartGeometry) => React.ReactNode;
    formatDate?: (date: string) => string;
    legend?: boolean;
}

const TOP = 12;
const BOTTOM = 22;

/**
 * Lines over time as plain SVG: faint grid, one axis, a crosshair with every
 * value of the day (pointer or arrow keys). For anything that isn't a price
 * chart — those are in Analysis/StockChart.tsx.
 */
export const SeriesChart: React.FC<SeriesChartProps> = ({
    dates, lines, height = 240, label, formatY, formatAxis = formatY, include, band, padRight = 8, details, overlay, formatDate = d => d, legend = lines.length > 1,
}) => {
    const [box, width] = useElementWidth<HTMLDivElement>();
    const [active, setActive] = useState<number | null>(null);
    const clip = useId();

    const plot = useMemo(() => {
        if (width === 0 || dates.length < 2) return null;
        const all = [...lines.flatMap(l => l.values), ...(band ? [...band.lower, ...band.upper] : []), ...(include !== undefined ? [include] : [])]
            .filter((v): v is number => v !== null && Number.isFinite(v));
        if (all.length === 0) return null;
        let min = Math.min(...all), max = Math.max(...all);
        const pad = (max - min || Math.abs(max) || 1) * 0.08;
        min = include === min ? min : min - pad;
        max = include === max ? max : max + pad;
        const ticks = niceTicks(min, max, height < 160 ? 2 : 4);
        const left = Math.ceil(Math.max(...ticks.map(t => [...formatAxis(t)].reduce((w, c) => w + (c > '\u2e80' ? 11 : 6.3), 0)))) + 10;
        const right = width - padRight;
        const bottom = height - BOTTOM;
        const t0 = Date.parse(dates[0]);
        const span = Date.parse(dates[dates.length - 1]) - t0 || 1;
        const xs = dates.map(d => left + (Date.parse(d) - t0) / span * (right - left));
        const y = (v: number) => TOP + (max - v) / (max - min) * (bottom - TOP);
        // Labels closer than ~46px would touch
        const xTicks = timeTicks(dates, Math.max(2, Math.floor((right - left) / 90)))
            .filter(t => xs[t.index] < right - 8 && xs[t.index] > left + 12);
        return {
            ticks, xs, y, left, right, bottom, xTicks,
            paths: lines.map(l => {
                const d = linePath(xs, l.values.map(v => (v === null ? null : y(v))));
                const known = l.values.flatMap((v, i) => (v === null ? [] : [i]));
                return { ...l, d, fill: l.area && known.length > 1 ? `${d}L${xs[known[known.length - 1]]},${bottom}L${xs[known[0]]},${bottom}Z` : null };
            }),
            bandPath: band ? `${linePath(xs, band.upper.map(y))}${linePath([...xs].reverse(), [...band.lower].reverse().map(y)).replace('M', 'L')}Z` : null,
        };
    }, [width, dates, lines, band, include, height, padRight, formatAxis]);

    const move = (e: React.PointerEvent<SVGSVGElement>) => {
        if (!plot) return;
        setActive(nearestIndex(plot.xs, e.clientX - e.currentTarget.getBoundingClientRect().left));
    };
    const onKey = (e: React.KeyboardEvent) => {
        const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
        if (e.key === 'Escape') setActive(null);
        if (!by) return;
        e.preventDefault();
        setActive(i => Math.min(dates.length - 1, Math.max(0, (i ?? dates.length - 1) + by * (e.shiftKey ? 20 : 1))));
    };
    const index = active !== null && active < dates.length ? active : null;

    return (
        <div>
            <div ref={box} className="relative" style={{ height }}>
                {plot && (
                    <svg
                        width={width} height={height} role="img" aria-label={label} tabIndex={0}
                        className="block touch-pan-y outline-none focus-visible:ring-2 ring-blue-500 rounded"
                        onPointerMove={move} onPointerDown={move} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)} onKeyDown={onKey}
                    >
                        <defs><clipPath id={clip}><rect x={plot.left} y={0} width={Math.max(0, width - plot.left)} height={plot.bottom} /></clipPath></defs>
                        {plot.ticks.map(t => (
                            <g key={t}>
                                <line x1={plot.left} x2={width} y1={plot.y(t)} y2={plot.y(t)} stroke="var(--viz-grid)" strokeWidth={1} />
                                <text x={plot.left - 8} y={plot.y(t)} dy="0.35em" textAnchor="end" fontSize={11} fill="var(--viz-axis)" className="tabular-nums">{formatAxis(t)}</text>
                            </g>
                        ))}
                        {plot.xTicks.map(t => (
                            <text key={t.index} x={plot.xs[t.index]} y={height - 5} textAnchor="middle" fontSize={11} fill="var(--viz-axis)">{t.label}</text>
                        ))}
                        <g clipPath={`url(#${clip})`}>
                            {plot.bandPath && <path d={plot.bandPath} fill={wash(band!.color, 16)} />}
                            {plot.paths.map(p => p.fill && <path key={`${p.id}-fill`} d={p.fill} fill={wash(p.color)} />)}
                            {plot.paths.map(p => (
                                <path key={p.id} d={p.d} fill="none" stroke={p.color} strokeWidth={p.reference ? 1.5 : 2} strokeDasharray={p.reference ? '4 4' : undefined} strokeLinejoin="round" strokeLinecap="round" />
                            ))}
                        </g>
                        {overlay?.({ x: i => plot.xs[i], y: plot.y, left: plot.left, right: plot.right, bottom: plot.bottom })}
                        {index !== null && (
                            <g pointerEvents="none">
                                <line x1={plot.xs[index]} x2={plot.xs[index]} y1={TOP} y2={plot.bottom} stroke="var(--viz-axis)" strokeWidth={1} opacity={0.5} />
                                {lines.map(l => l.values[index] !== null && l.values[index] !== undefined && (
                                    <circle key={l.id} cx={plot.xs[index]} cy={plot.y(l.values[index]!)} r={4} fill={l.color} stroke="var(--viz-surface)" strokeWidth={2} />
                                ))}
                            </g>
                        )}
                    </svg>
                )}
                {plot && index !== null && (
                    <div
                        className="pointer-events-none absolute z-10 min-w-40 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-pop px-3 py-2 text-xs tabular-nums"
                        style={{ top: TOP, ...(plot.xs[index] > width / 2 ? { right: width - plot.xs[index] + 12 } : { left: plot.xs[index] + 12 }) }}
                    >
                        <div className="text-gray-500 dark:text-gray-400 mb-1">{formatDate(dates[index])}</div>
                        {lines.map(l => l.values[index] !== null && l.values[index] !== undefined && (
                            <div key={l.id} className="flex items-center gap-2 leading-5">
                                <span className="w-2.5 h-0.5 rounded" style={{ backgroundColor: l.color }} />
                                <span className="text-gray-600 dark:text-gray-300">{l.label}</span>
                                <span className="ml-auto pl-3 font-semibold">{formatY(l.values[index]!)}</span>
                            </div>
                        ))}
                        {band && (
                            <div className="flex items-center gap-2 leading-5">
                                <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: wash(band.color, 30) }} />
                                <span className="text-gray-600 dark:text-gray-300">{band.label}</span>
                                <span className="ml-auto pl-3">{formatY(band.lower[index])} – {formatY(band.upper[index])}</span>
                            </div>
                        )}
                        {details?.(index).map(d => (
                            <div key={d.label} className="flex justify-between gap-3 leading-5">
                                <span className="text-gray-500 dark:text-gray-400">{d.label}</span><span>{d.value}</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
            {legend && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-gray-600 dark:text-gray-300">
                    {lines.map(l => (
                        <span key={l.id} className="inline-flex items-center gap-1.5">
                            <svg width="16" height="4" aria-hidden="true"><line x1="0" x2="16" y1="2" y2="2" stroke={l.color} strokeWidth={2} strokeDasharray={l.reference ? '4 3' : undefined} /></svg>
                            {l.label}
                        </span>
                    ))}
                    {band && <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ backgroundColor: wash(band.color, 30) }} />{band.label}</span>}
                </div>
            )}
        </div>
    );
};
