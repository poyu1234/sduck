import type { Market } from '../types';

// ------------------------------------------------------------
// Position sizing (adapted from position-sizer): how many shares to buy,
// either to reach a target weight or so that a stop-out loses at most a
// set share of net worth. Taiwan trades in board lots of 1,000 shares or
// odd lots, so both are offered there.
// ------------------------------------------------------------

export const TW_LOT = 1000;

export interface SizeResult {
    shares: number;
    /** TW: the same size rounded down to whole lots (absent elsewhere) */
    lots?: number;
    costNative: number;
    costTWD: number;
    /** Loss at the stop, TWD (risk sizing only) */
    riskTWD?: number;
}

const floorShares = (n: number) => Math.max(0, Math.floor(n + 1e-9));

function result(market: Market, shares: number, price: number, rate: number, stop?: number): SizeResult {
    return {
        shares,
        ...(market === 'TW' ? { lots: Math.floor(shares / TW_LOT) } : {}),
        costNative: shares * price,
        costTWD: shares * price * rate,
        ...(stop !== undefined ? { riskTWD: shares * (price - stop) * rate } : {}),
    };
}

/** Shares to bring a holding from its current value up to `targetWeight` of net worth. */
export function sizeToWeight({ market, price, rate, netWorthTWD, currentValueTWD, targetWeight }: {
    market: Market; price: number; rate: number; netWorthTWD: number; currentValueTWD: number; targetWeight: number;
}): SizeResult | null {
    if (!(price > 0) || !(rate > 0) || !(netWorthTWD > 0) || !(targetWeight > 0)) return null;
    const gapTWD = targetWeight * netWorthTWD - currentValueTWD;
    return result(market, gapTWD > 0 ? floorShares(gapTWD / (price * rate)) : 0, price, rate);
}

/** Shares whose loss at `stop` is at most `riskFraction` of net worth. */
export function sizeToRisk({ market, price, stop, rate, netWorthTWD, riskFraction }: {
    market: Market; price: number; stop: number; rate: number; netWorthTWD: number; riskFraction: number;
}): SizeResult | null {
    if (!(price > 0) || !(stop > 0) || stop >= price || !(rate > 0) || !(netWorthTWD > 0) || !(riskFraction > 0)) return null;
    const perShareTWD = (price - stop) * rate;
    return result(market, floorShares((riskFraction * netWorthTWD) / perShareTWD), price, rate, stop);
}
