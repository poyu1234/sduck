import React, { useMemo, useState } from 'react';
import type { Holding } from '../types';
import { formatPercent, getColorClass } from '../utils/format';
import { OTHER, SERIES, tint } from '../utils/palette';
import { usePrivacy } from '../hooks/usePrivacy';
import { useTheme } from '../hooks/useTheme';
import { useHoldingReturns } from '../hooks/useHoldingReturns';
import { getStockName } from '../services/api';

/** Below this share a holding joins 其他, and so does everything past the last color */
const SMALL_SLICE = 0.02;
const RADIUS = 80;
const STROKE = 26;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const GAP = 2;

type Slice = { key: string; label: string; value: number; color: string; holding?: Holding; count?: number }

const signedPct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${formatPercent(v * 100)}`);

/**
 * Allocation by market value (holdings + cash). Hovering a slice or a row
 * shows that holding in the centre: weight, value, 1Y and 7D price return.
 */
export const HoldingsDonut: React.FC<{
    holdings: Holding[];
    cashTWD: number;
    /** quoted holdings (no bonds), for the 1Y / 7D returns */
    quotedHoldings: Holding[];
}> = ({ holdings, cashTWD, quotedHoldings }) => {
    const amounts = usePrivacy();
    const { colorMode } = useTheme();
    const returns = useHoldingReturns(quotedHoldings);
    const [active, setActive] = useState<number | null>(null);

    const { slices, total } = useMemo(() => {
        const total = holdings.reduce((s, h) => s + h.marketValueTWD, 0) + Math.max(cashTWD, 0);
        const rows = [...holdings].filter(h => h.marketValueTWD > 0).sort((a, b) => b.marketValueTWD - a.marketValueTWD);
        const big = rows.filter((h, i) => i < SERIES.length && h.marketValueTWD / total >= SMALL_SLICE);
        const small = rows.slice(big.length);
        const slices: Slice[] = big.map((h, i) => ({ key: h.ticker, label: h.ticker, value: h.marketValueTWD, color: SERIES[i], holding: h }));
        if (small.length === 1) slices.push({ key: small[0].ticker, label: small[0].ticker, value: small[0].marketValueTWD, color: OTHER, holding: small[0] });
        else if (small.length > 1) slices.push({ key: '__other', label: '其他', value: small.reduce((s, h) => s + h.marketValueTWD, 0), color: OTHER, count: small.length });
        if (cashTWD > 0) slices.push({ key: '__cash', label: '現金', value: cashTWD, color: tint(OTHER, 45) });
        return { slices, total };
    }, [holdings, cashTWD]);

    if (slices.length === 0) return <div className="h-[260px] flex items-center justify-center text-gray-500">尚無持股資料</div>;

    const current = active !== null ? slices[active] : null;
    const r = current?.holding ? returns[current.holding.ticker] : undefined;
    const name = current?.holding ? getStockName(current.holding.market, current.holding.ticker) : undefined;
    const starts = slices.map((_, i) => slices.slice(0, i).reduce((s, x) => s + x.value, 0) / total);

    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 items-center">
            <div className="relative mx-auto w-full max-w-[250px] aspect-square" onMouseLeave={() => setActive(null)}>
                <svg viewBox="0 0 200 200" className="w-full h-full -rotate-90" role="img" aria-label="各持股占比">
                    {slices.map((s, i) => {
                        const length = s.value / total * CIRCUMFERENCE;
                        const gap = slices.length > 1 ? Math.min(GAP, length / 2) : 0;
                        return (
                            <circle
                                key={s.key} cx={100} cy={100} r={RADIUS} fill="none" stroke={s.color}
                                strokeWidth={active === i ? STROKE + 5 : STROKE}
                                strokeDasharray={`${length - gap} ${CIRCUMFERENCE - length + gap}`}
                                strokeDashoffset={-starts[i] * CIRCUMFERENCE - gap / 2}
                                opacity={active === null || active === i ? 1 : 0.35}
                                className="cursor-pointer transition-[opacity,stroke-width] duration-150"
                                onMouseEnter={() => setActive(i)}
                                onClick={() => setActive(a => (a === i ? null : i))}
                            />
                        );
                    })}
                </svg>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-[22%]">
                    {current ? (
                        <>
                            <div className="text-base font-bold leading-tight">{current.label}</div>
                            {name && <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate max-w-full">{name}</div>}
                            {current.count && <div className="text-[11px] text-gray-500 dark:text-gray-400">{current.count} 檔小部位</div>}
                            <div className="text-2xl font-bold tabular-nums mt-0.5">{formatPercent((current.value / total) * 100)}</div>
                            <div className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">{amounts.money(current.value, 'TWD')}</div>
                            {current.holding && (
                                <div className="mt-1 flex gap-2.5 text-[11px] tabular-nums">
                                    <span className={r?.r1y != null ? getColorClass(r.r1y, colorMode) : 'text-gray-500'}><span className="text-gray-500 dark:text-gray-400">1Y </span>{signedPct(r?.r1y)}</span>
                                    <span className={r?.r7d != null ? getColorClass(r.r7d, colorMode) : 'text-gray-500'}><span className="text-gray-500 dark:text-gray-400">7D </span>{signedPct(r?.r7d)}</span>
                                </div>
                            )}
                        </>
                    ) : (
                        <>
                            <div className="text-xs text-gray-500 dark:text-gray-400">含現金</div>
                            <div className="text-xl font-bold tabular-nums">{amounts.money(total, 'TWD')}</div>
                            <div className="text-xs text-gray-500 dark:text-gray-400">{holdings.filter(h => h.marketValueTWD > 0).length} 檔持股</div>
                        </>
                    )}
                </div>
            </div>
            <div>
                <div className="flex text-[11px] text-gray-500 dark:text-gray-400 px-1.5 pb-1"><span className="flex-1" /><span className="w-16 text-right">近一年</span><span className="w-16 text-right">占比</span></div>
                <ul className="text-[13px]">
                    {slices.map((s, i) => {
                        const sr = s.holding ? returns[s.holding.ticker] : undefined;
                        return (
                            <li key={s.key}>
                                <button
                                    onMouseEnter={() => setActive(i)}
                                    onMouseLeave={() => setActive(null)}
                                    onFocus={() => setActive(i)}
                                    onBlur={() => setActive(null)}
                                    className={`w-full flex items-center gap-2 rounded-md px-1.5 h-7 text-left ${active === i ? 'bg-gray-100 dark:bg-gray-700/70' : ''}`}
                                >
                                    <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: s.color }} />
                                    <span className="font-medium truncate flex-1">{s.label}</span>
                                    <span className={`tabular-nums w-16 text-right ${sr?.r1y != null ? getColorClass(sr.r1y, colorMode) : ''}`}>{sr?.r1y != null && signedPct(sr.r1y)}</span>
                                    <span className="tabular-nums w-16 text-right text-gray-600 dark:text-gray-300">{formatPercent((s.value / total) * 100)}</span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </div>
        </div>
    );
};
