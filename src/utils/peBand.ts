// ------------------------------------------------------------
// PE band: price vs. TTM EPS × multiples. Multiples come from the
// stock's own historical P/E distribution (p10/p25/p50/p75/p90),
// so a structurally high- or low-P/E stock still gets a useful
// band; fixed 10/15/20/25x is the fallback for thin data.
// ------------------------------------------------------------

export const FIXED_MULTIPLES = [10, 15, 20, 25];
const PERCENTILES = [0.1, 0.25, 0.5, 0.75, 0.9];
const MIN_PE_POINTS = 60;

export type PEBandMode = 'historical' | 'fixed' | 'estimated';

export interface PEBandRow {
    date: string;
    price: number;
    /** band_i = TTM EPS × multiples[i]; null where TTM EPS ≤ 0 */
    bands: (number | null)[];
}

export interface PEBandResult {
    rows: PEBandRow[];
    multiples: number[];
    mode: PEBandMode;
    currentPE: number | null;
    /** Share of historical P/E observations at or below today's, 0..1 */
    currentPercentile: number | null;
}

/** Linear-interpolated percentile of a sorted array. */
export function percentile(sorted: number[], p: number): number {
    if (sorted.length === 0) return NaN;
    const idx = (sorted.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

const parseTs = (d: string) => new Date(d).getTime();

export function computePEBand(
    prices: { date: string; close: number }[],
    epsHistory: { date: string; eps: number }[],
    trailingEps?: number | null
): PEBandResult {
    const empty: PEBandResult = { rows: [], multiples: FIXED_MULTIPLES, mode: 'fixed', currentPE: null, currentPercentile: null };

    // Quarterly EPS → rolling TTM (sum of the last four quarters)
    const quarters = epsHistory
        .filter(e => Number.isFinite(parseTs(e.date)) && Number.isFinite(e.eps))
        .sort((a, b) => parseTs(a.date) - parseTs(b.date));
    const ttm: { ts: number; value: number }[] = [];
    for (let i = 3; i < quarters.length; i++) {
        ttm.push({
            ts: parseTs(quarters[i].date),
            value: quarters[i].eps + quarters[i - 1].eps + quarters[i - 2].eps + quarters[i - 3].eps,
        });
    }

    let estimated = false;
    if (ttm.length === 0) {
        // No quarterly history: draw a constant band from today's TTM EPS
        if (!trailingEps || trailingEps <= 0) return empty;
        ttm.push({ ts: -Infinity, value: trailingEps });
        estimated = true;
    }

    // Latest TTM on/before each date; before the first quarter-end, backfill
    // with the earliest known TTM so the band covers the full range.
    let cursor = 0;
    const ttmAt = prices.map(p => {
        const ts = parseTs(p.date);
        while (cursor + 1 < ttm.length && ttm[cursor + 1].ts <= ts) cursor++;
        return ttm[cursor].value;
    });

    const peValues = prices
        .map((p, i) => (ttmAt[i] > 0 ? p.close / ttmAt[i] : NaN))
        .filter(v => Number.isFinite(v) && v > 0);
    const sortedPE = [...peValues].sort((a, b) => a - b);

    const historical = !estimated && sortedPE.length >= MIN_PE_POINTS;
    const multiples = historical
        ? PERCENTILES.map(p => Math.round(percentile(sortedPE, p) * 10) / 10)
        : FIXED_MULTIPLES;

    const rows = prices.map((p, i) => ({
        date: p.date,
        price: p.close,
        bands: multiples.map(m => (ttmAt[i] > 0 ? ttmAt[i] * m : null)),
    }));

    const lastTTM = ttmAt[ttmAt.length - 1];
    const lastPrice = prices[prices.length - 1]?.close;
    const currentPE = lastTTM > 0 && lastPrice > 0 ? lastPrice / lastTTM : null;
    const currentPercentile = currentPE !== null && historical
        ? sortedPE.filter(v => v <= currentPE + 1e-9).length / sortedPE.length
        : null;

    return {
        rows,
        multiples,
        mode: estimated ? 'estimated' : historical ? 'historical' : 'fixed',
        currentPE,
        currentPercentile,
    };
}
