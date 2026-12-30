// ------------------------------------------------------------
// Nasdaq.com historical quotes (api.nasdaq.com/api/quote/X/historical):
// the free, keyless fallback for US stock/ETF history while Yahoo is
// rate-limited. Pure parsing so it can be unit-tested.
// ------------------------------------------------------------

export type NasdaqAssetClass = 'stocks' | 'etf';

interface NasdaqRow { date?: string; close?: string; open?: string; high?: string; low?: string; volume?: string }

export interface NasdaqBar { date: string; close: number; open?: number; high?: number; low?: number; volume?: number }

/**
 * Daily bars, oldest first; null when Nasdaq doesn't list the symbol
 * under the requested asset class (the caller then tries the other one).
 * Dates come as MM/DD/YYYY, closes as "$343.91" or "1,234.50".
 */
export function parseNasdaqHistory(json: unknown): NasdaqBar[] | null {
    const rows = (json as { data?: { tradesTable?: { rows?: NasdaqRow[] | null } } | null } | null)
        ?.data?.tradesTable?.rows;
    if (!Array.isArray(rows)) return null;

    const price = (v?: string) => {
        const n = parseFloat((v ?? '').replace(/[$,]/g, ''));
        return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    const series: NasdaqBar[] = [];
    for (const row of rows) {
        const d = row.date?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        const close = price(row.close);
        if (!d || close === undefined) continue;
        const bar: NasdaqBar = { date: `${d[3]}-${d[1]}-${d[2]}`, close };
        const open = price(row.open), high = price(row.high), low = price(row.low), volume = price(row.volume);
        if (open !== undefined && high !== undefined && low !== undefined) Object.assign(bar, { open, high, low });
        if (volume !== undefined) bar.volume = volume;
        series.push(bar);
    }
    return series.sort((a, b) => a.date.localeCompare(b.date));
}
