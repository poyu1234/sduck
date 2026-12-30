import type { Market } from '../types';

// ------------------------------------------------------------
// What a market fall would do to today's holdings: each one moves by its
// (adjusted) Beta times its market's fall, then the currency moves on top. Cash keeps
// its amount and only feels the currency.
// ------------------------------------------------------------

export interface Shock {
    TW: number;
    US: number;
    JP: number;
    /** change of the currency against TWD */
    USD: number;
    JPY: number;
}

/** Peak-to-trough falls of ^TWII / ^GSPC / ^N225 in each episode and the currency move alongside, rounded. */
export const SCENARIOS: { id: string; label: string; period: string; shock: Shock }[] = [
    { id: 'gfc', label: '2008 金融海嘯', period: '2007/10 – 2009/03', shock: { TW: -0.58, US: -0.57, JP: -0.61, USD: 0.05, JPY: 0.28 } },
    { id: 'dotcom', label: '2000 網路泡沫', period: '2000 – 2003', shock: { TW: -0.66, US: -0.49, JP: -0.63, USD: 0.13, JPY: -0.02 } },
    { id: 'covid', label: '2020 疫情', period: '2020/02 – 2020/03', shock: { TW: -0.29, US: -0.34, JP: -0.31, USD: 0.01, JPY: 0.03 } },
    { id: 'rates', label: '2022 升息', period: '2022/01 – 2022/10', shock: { TW: -0.32, US: -0.25, JP: -0.19, USD: 0.16, JPY: -0.1 } },
];

export const NO_SHOCK: Shock = { TW: 0, US: 0, JP: 0, USD: 0, JPY: 0 };

export interface StressPosition {
    key: string;
    ticker: string;
    market: Market;
    valueTWD: number;
    /** against its own market's index; null = unknown, taken as 1 */
    beta: number | null;
    /** a bond doesn't follow the stock market here */
    isBond?: boolean;
}

export interface StressResult {
    rows: (StressPosition & { change: number; lossTWD: number })[];
    beforeTWD: number;
    afterTWD: number;
    changeTWD: number;
    change: number;
    /** tickers whose Beta is unknown */
    assumed: string[];
}

/**
 * A year's Beta pulled toward 1 (Blume): extreme ones mostly come back, and a
 * defensive stock whose Beta was negative in a calm year still falls in a crash.
 */
export const crashBeta = (beta: number | null) => (beta === null ? 1 : 0.67 * beta + 0.33);

/** Nothing falls by more than all of it; a high Beta would otherwise say −120%. */
const FLOOR = -0.95;

export function stressTest(positions: StressPosition[], cash: { TWD: number; USD: number; JPY: number }, shock: Shock): StressResult {
    const currency = (m: Market) => (m === 'US' ? shock.USD : m === 'JP' ? shock.JPY : 0);
    const rows = positions.map(p => {
        const price = p.isBond ? 0 : Math.max(FLOOR, crashBeta(p.beta) * shock[p.market]);
        const change = (1 + price) * (1 + currency(p.market)) - 1;
        return { ...p, change, lossTWD: p.valueTWD * change };
    }).sort((a, b) => a.lossTWD - b.lossTWD);
    const cashBefore = cash.TWD + cash.USD + cash.JPY;
    const before = positions.reduce((s, p) => s + p.valueTWD, 0) + cashBefore;
    const change = rows.reduce((s, r) => s + r.lossTWD, 0) + cash.USD * shock.USD + cash.JPY * shock.JPY;
    return {
        rows, beforeTWD: before, afterTWD: before + change, changeTWD: change, change: before > 0 ? change / before : 0,
        assumed: positions.filter(p => p.beta === null && !p.isBond).map(p => p.ticker),
    };
}

/** The gain needed to get back to where it was after losing `change` (−0.5 → 1 = +100%). */
export const recoveryNeeded = (change: number) => (change < 0 && change > -1 ? 1 / (1 + change) - 1 : 0);
