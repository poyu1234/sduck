// Benchmarks and look-back periods shared by the backtest and risk cards.

export const BENCHMARKS = [
    { value: '^GSPC', label: 'S&P 500' },
    { value: '^IXIC', label: 'NASDAQ' },
    { value: '^TWII', label: '台股加權' },
    { value: '0050.TW', label: '0050' },
    { value: '^N225', label: '日經 225' },
] as const;

export const PERIODS = [
    { label: '1M', value: '1mo' },
    { label: '3M', value: '3mo' },
    { label: '6M', value: '6mo' },
    { label: 'YTD', value: 'ytd' },
    { label: '1Y', value: '1y' },
    { label: '2Y', value: '2y' },
] as const;

export const benchmarkLabel = (ticker: string) => BENCHMARKS.find(b => b.value === ticker)?.label ?? ticker;
export const periodLabel = (period: string) => PERIODS.find(p => p.value === period)?.label ?? period;
