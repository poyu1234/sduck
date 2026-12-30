import type { Market } from '../types';

// ------------------------------------------------------------
// Rebalancing: from what is held to target weights, either by trading both
// ways or only with new money (no sells, so no tax and no realized loss).
// Weights are fractions of the base: holdings, plus cash when it is included.
// What the targets leave over is the cash target.
// ------------------------------------------------------------

/** Taiwan's costs: broker fee per side, and the tax on sells. */
export const TW_FEE_RATE = 0.001425;
export const TW_SELL_TAX = { stock: 0.003, etf: 0.001 } as const;

export interface RebalancePosition {
    key: string; // "<market>:<ticker>"
    market: Market;
    ticker: string;
    valueTWD: number;
    /** native price; 0 = unknown, amounts only */
    price: number;
    /** TWD per unit of the security's currency */
    rate: number;
}

export interface RebalanceRow extends RebalancePosition {
    weight: number;
    target: number;
    /** weight − target */
    drift: number;
    outOfBand: boolean;
    /** + buy, − sell, in whole shares when the price is known */
    tradeTWD: number;
    shares: number | null;
    weightAfter: number;
}

export interface RebalanceResult {
    rows: RebalanceRow[];
    baseTWD: number;
    cash: { valueTWD: number; weight: number; target: number; weightAfter: number };
    buyTWD: number;
    sellTWD: number;
    /** estimated broker fees and sell tax of the TW trades */
    costTWD: number;
    /** Σ|drift| ÷ 2: the share of the portfolio in the wrong place */
    driftBefore: number;
    driftAfter: number;
}

const EPS = 1e-9;

/** Sum of the securities' targets; the rest is cash. */
export const targetSum = (targets: Record<string, number>) => Object.values(targets).reduce((s, v) => s + v, 0);

/** Current weights as targets, rounded to 0.1% and never over 100% together. */
export function currentAsTargets(positions: RebalancePosition[], cashTWD: number): Record<string, number> {
    const base = positions.reduce((s, p) => s + p.valueTWD, 0) + Math.max(0, cashTWD);
    if (!(base > 0)) return {};
    return Object.fromEntries(positions.map(p => [p.key, Math.floor((p.valueTWD / base) * 1000) / 1000]));
}

export function rebalance({ positions, cashTWD, targets, band, includeCash, mode, newMoneyTWD = 0 }: {
    positions: RebalancePosition[];
    cashTWD: number;
    targets: Record<string, number>;
    /** act only on positions this far from target (fraction of the base) */
    band: number;
    includeCash: boolean;
    /** full = buy and sell; buy = only spend `newMoneyTWD` */
    mode: 'full' | 'buy';
    newMoneyTWD?: number;
}): RebalanceResult {
    const cash = includeCash ? Math.max(0, cashTWD) : 0;
    const held = positions.reduce((s, p) => s + p.valueTWD, 0);
    const before = held + cash;
    const money = Math.max(0, newMoneyTWD);
    const base = before + money;
    // Without cash in the base the securities have to fill it, whatever the targets add up to
    const sum = targetSum(targets);
    const scale = !includeCash && sum > 0 ? 1 / sum : 1;
    const targetOf = (key: string) => (targets[key] ?? 0) * scale;

    const gaps = positions.map(p => targetOf(p.key) * base - p.valueTWD);
    const wanted = positions.map((p, i) => {
        const drift = before > 0 ? p.valueTWD / before - targetOf(p.key) : -targetOf(p.key);
        if (mode === 'full') return Math.abs(drift) > band + EPS ? gaps[i] : 0;
        return Math.max(0, gaps[i]);
    });
    if (mode === 'buy') {
        const need = wanted.reduce((s, v) => s + v, 0);
        const share = need > money && need > 0 ? money / need : 1;
        wanted.forEach((v, i) => { wanted[i] = v * share; });
    }

    let costTWD = 0;
    const trades = positions.map((p, i) => {
        const unit = p.price * p.rate;
        if (!(unit > 0)) return { twd: wanted[i], shares: null };
        // Toward zero: never spend more than there is, never sell past the target
        const whole = Math.trunc(wanted[i] / unit + Math.sign(wanted[i]) * 1e-9);
        return { twd: whole * unit, shares: whole === 0 ? 0 : whole };
    });
    trades.forEach((t, i) => {
        if (positions[i].market !== 'TW' || t.twd === 0) return;
        costTWD += Math.abs(t.twd) * TW_FEE_RATE;
        if (t.twd < 0) costTWD += -t.twd * (positions[i].ticker.startsWith('00') ? TW_SELL_TAX.etf : TW_SELL_TAX.stock);
    });
    const buyTWD = trades.reduce((s, t) => s + Math.max(0, t.twd), 0);
    const sellTWD = trades.reduce((s, t) => s + Math.max(0, -t.twd), 0);

    const rows = positions.map((p, i): RebalanceRow => {
        const weight = before > 0 ? p.valueTWD / before : 0;
        const target = targetOf(p.key);
        return {
            ...p, weight, target, drift: weight - target, outOfBand: Math.abs(weight - target) > band + EPS,
            tradeTWD: trades[i].twd, shares: trades[i].shares,
            weightAfter: base > 0 ? (p.valueTWD + trades[i].twd) / base : 0,
        };
    });
    const cashAfter = cash + money + sellTWD - buyTWD;
    const cashTarget = includeCash ? 1 - sum : 0;
    const half = (list: number[]) => list.reduce((s, v) => s + Math.abs(v), 0) / 2;
    return {
        rows, baseTWD: base, buyTWD, sellTWD, costTWD,
        cash: {
            valueTWD: cash, weight: before > 0 ? cash / before : 0, target: cashTarget,
            weightAfter: base > 0 ? cashAfter / base : 0,
        },
        driftBefore: half([...rows.map(r => r.drift), before > 0 ? cash / before - cashTarget : 0]),
        driftAfter: half([...rows.map(r => r.weightAfter - r.target), base > 0 ? cashAfter / base - cashTarget : 0]),
    };
}
