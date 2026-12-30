export interface CashFlow {
    amount: number; // Negative for outflow (investment), Positive for inflow (return)
    date: Date;
}

/**
 * Calculates the XIRR (Extended Internal Rate of Return) for a series of cash flows.
 * Uses the Newton-Raphson method.
 * 
 * @param cashFlows Array of { amount, date } objects.
 * @param guess Initial guess for the rate (default 0.1).
 * @returns The annualized return rate (e.g., 0.15 for 15%), or null if it fails to converge.
 */
export const calculateXIRR = (cashFlows: CashFlow[], guess: number = 0.1): number | null => {
    if (cashFlows.length < 2) return null;

    const sortedFlows = [...cashFlows].sort((a, b) => a.date.getTime() - b.date.getTime());

    // Need at least one outflow and one inflow for a rate to exist
    const hasPositive = sortedFlows.some(f => f.amount > 0);
    const hasNegative = sortedFlows.some(f => f.amount < 0);
    if (!hasPositive || !hasNegative) return null;

    const t0 = sortedFlows[0].date.getTime();
    const MS_PER_YEAR = 1000 * 60 * 60 * 24 * 365;
    const years = sortedFlows.map(f => (f.date.getTime() - t0) / MS_PER_YEAR);

    const npv = (rate: number) =>
        sortedFlows.reduce((sum, flow, i) => sum + flow.amount / Math.pow(1 + rate, years[i]), 0);
    const dNpv = (rate: number) =>
        sortedFlows.reduce((sum, flow, i) => sum - (flow.amount * years[i]) / Math.pow(1 + rate, years[i] + 1), 0);

    // Newton-Raphson: fast when it converges
    const tolerance = 1e-7;
    let rate = guess;
    for (let i = 0; i < 50; i++) {
        const f = npv(rate);
        if (Math.abs(f) < tolerance) return rate;
        const df = dNpv(rate);
        if (!Number.isFinite(df) || Math.abs(df) < 1e-10) break;
        const next = rate - f / df;
        if (!Number.isFinite(next)) break;
        if (Math.abs(next - rate) < tolerance) return next;
        rate = next <= -1 ? -0.99 : next;
    }

    // Bisection fallback: slower but guaranteed once the bracket has a sign
    // change (Newton diverges on short histories and large swings).
    let lo = -0.9999;
    let hi = 10;
    let fLo = npv(lo);
    const fHi = npv(hi);
    if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || Math.sign(fLo) === Math.sign(fHi)) return null;
    for (let i = 0; i < 200; i++) {
        const mid = (lo + hi) / 2;
        const fMid = npv(mid);
        if (Math.abs(fMid) < tolerance || (hi - lo) / 2 < 1e-9) return mid;
        if (Math.sign(fMid) === Math.sign(fLo)) { lo = mid; fLo = fMid; }
        else hi = mid;
    }
    return (lo + hi) / 2;
};

/**
 * Calculates Max Drawdown from a series of asset values.
 * @param values Array of portfolio values (NAV) over time.
 * @returns Max Drawdown as a positive fraction (e.g. 0.20 for 20% drop).
 */
export const calculateMaxDrawdown = (values: number[]): number => {
    let peak = -Infinity;
    let maxDrawdown = 0;

    for (const val of values) {
        if (val > peak) peak = val;
        const drawdown = (peak - val) / peak;
        if (drawdown > maxDrawdown) maxDrawdown = drawdown;
    }

    return maxDrawdown;
};

/**
 * Calculates Annualized Sharpe Ratio.
 * @param returns Array of daily percentage returns (e.g. 0.01 for 1%).
 * @param riskFreeRate Annual Risk Free Rate (default 0.04 for 4%).
 * @returns Ratio (typically between 0 and 3).
 */
export const calculateSharpeRatio = (returns: number[], riskFreeRate: number = 0.04): number => {
    if (returns.length === 0) return 0;

    const dailyRiskFree = Math.pow(1 + riskFreeRate, 1 / 252) - 1;
    const excessReturns = returns.map(r => r - dailyRiskFree);

    const mean = excessReturns.reduce((sum, r) => sum + r, 0) / returns.length;

    // Std Dev
    const variance = excessReturns.reduce((sum, r) => sum + Math.pow(r - mean, 2), 0) / returns.length;
    const stdDev = Math.sqrt(variance);

    if (stdDev === 0) return 0;

    return (mean / stdDev) * Math.sqrt(252);
};

/**
 * Calculates Beta relative to a benchmark.
 * @param assetReturns Array of daily returns.
 * @param marketReturns Array of daily returns (Benchmark).
 * Note: Arrays must be aligned by date.
 */
export const calculateBeta = (assetReturns: number[], marketReturns: number[]): number => {
    if (assetReturns.length !== marketReturns.length || assetReturns.length === 0) return 0;

    const n = assetReturns.length;
    const meanAsset = assetReturns.reduce((a, b) => a + b, 0) / n;
    const meanMarket = marketReturns.reduce((a, b) => a + b, 0) / n;

    let covariance = 0;
    let varianceMarket = 0;

    for (let i = 0; i < n; i++) {
        const da = assetReturns[i] - meanAsset;
        const dm = marketReturns[i] - meanMarket;
        covariance += (da * dm);
        varianceMarket += (dm * dm);
    }

    if (varianceMarket === 0) return 0;
    return covariance / varianceMarket;
};

/**
 * Calculates Jensen's Alpha.
 * Alpha = Rp - (Rf + Beta * (Rm - Rf))
 * @param actualReturn Annualized portfolio return (decimal)
 * @param beta Portfolio Beta
 * @param marketReturn Annualized market return (decimal)
 * @param riskFreeRate Annual Risk Free Rate (decimal)
 */
export const calculateAlpha = (actualReturn: number, beta: number, marketReturn: number, riskFreeRate: number = 0.04): number => {
    const expectedReturn = riskFreeRate + beta * (marketReturn - riskFreeRate);
    return actualReturn - expectedReturn;
};

/**
 * Calculates CAGR (Compound Annual Growth Rate)
 * @param startValue Initial value
 * @param endValue Final value
 * @param years Number of years
 */
export const calculateCAGR = (startValue: number, endValue: number, years: number): number | null => {
    if (startValue <= 0 || years <= 0) return null;
    return Math.pow(endValue / startValue, 1 / years) - 1;
};
