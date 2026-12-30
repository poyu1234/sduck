// Axis arithmetic for the app's own SVG charts (components/ui/SeriesChart.tsx).

/** Round tick values covering [min, max], about `count` of them. */
export function niceTicks(min: number, max: number, count = 4): number[] {
    if (!(max > min)) return [min];
    const raw = (max - min) / count;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw)!;
    const out: number[] = [];
    // Counted, not accumulated, so 0.1 + 0.2 never shows up on an axis
    for (let i = Math.ceil(min / step - 1e-9); i * step <= max + step * 1e-9; i++) out.push(Number((i * step).toPrecision(12)));
    return out;
}

const MONTH_STEPS = [1, 2, 3, 6, 12, 24, 60];

/**
 * Tick dates: the first point of every n-th month, or evenly spaced days when
 * the range is short. `label` is "3月", "2026" on a new year, or "12/08".
 */
export function timeTicks(dates: string[], count = 6): { index: number; label: string }[] {
    if (dates.length < 2) return [];
    const monthNo = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
    const months = monthNo(dates[dates.length - 1]) - monthNo(dates[0]);
    if (months < 3) {
        const step = Math.max(1, Math.round(dates.length / count));
        return dates.flatMap((d, index) => (index > 0 && index % step === 0 ? [{ index, label: `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` }] : []));
    }
    const step = MONTH_STEPS.find(s => months / s <= count) ?? 120;
    const out: { index: number; label: string }[] = [];
    for (let i = 1; i < dates.length; i++) {
        const m = monthNo(dates[i]);
        if (m === monthNo(dates[i - 1]) || m % step !== 0) continue;
        out.push({ index: i, label: m % 12 === 0 || step >= 12 ? dates[i].slice(0, 4) : `${(m % 12) + 1}月` });
    }
    return out;
}

/** Index of the value nearest to `x` in an ascending list. */
export function nearestIndex(xs: number[], x: number): number {
    let lo = 0, hi = xs.length - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (xs[mid] <= x) lo = mid; else hi = mid;
    }
    return x - xs[lo] <= xs[hi] - x ? lo : hi;
}

/** SVG path of a line with gaps where the value is null. */
export function linePath(xs: number[], ys: (number | null)[]): string {
    let d = '';
    let pen = false;
    ys.forEach((y, i) => {
        if (y === null) { pen = false; return; }
        d += `${pen ? 'L' : 'M'}${xs[i].toFixed(1)},${y.toFixed(1)}`;
        pen = true;
    });
    return d;
}

/** 1,234,567 → "123萬"; short axis labels in the units people here say out loud. */
export function compactTWD(v: number): string {
    const a = Math.abs(v);
    const n = (x: number) => Number(x.toPrecision(3)).toLocaleString('en-US');
    if (a >= 1e8) return `${n(v / 1e8)}億`;
    if (a >= 1e4) return `${n(v / 1e4)}萬`;
    return n(v);
}
