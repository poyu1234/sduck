import type { Holding, PortfolioSummary, RealizedEvent, Transaction } from '../types';
import { resolveTxFx, sortTransactions, type CurrentFx } from './portfolio';

// Where the P&L came from: a waterfall since inception (exactly the
// engine's totals) or over a period, and each security's contribution.

export interface WaterfallStep {
    key: 'unrealized' | 'realized' | 'dividends' | 'fx' | 'total';
    label: string;
    value: number;
}

const accruedOf = (t: Transaction) => (t.accruedInterest && t.accruedInterest > 0 ? t.accruedInterest : 0);
const isPosition = (t: Transaction) => t.type !== 'DEPOSIT' && t.type !== 'WITHDRAW' && t.ticker !== 'CASH';

/**
 * Since inception: price part of unrealized and realized P&L, dividends and
 * interest, and every FX effect (unrealized, realized, foreign cash pool).
 * The steps add up to `summary.totalPLTWD`.
 */
export function inceptionWaterfall(summary: PortfolioSummary): WaterfallStep[] {
    const fx = summary.unrealizedFxPLTWD + summary.realizedFxPLTWD + summary.foreignCashFxPLTWD;
    return [
        { key: 'unrealized', label: '未實現（價格）', value: summary.totalUnrealizedPLTWD - summary.unrealizedFxPLTWD },
        { key: 'realized', label: '已實現（價格）', value: summary.totalRealizedPLTWD - summary.realizedFxPLTWD },
        { key: 'dividends', label: '股利與利息', value: summary.totalDividendsTWD },
        { key: 'fx', label: '匯率', value: fx },
        { key: 'total', label: '總損益', value: summary.totalPLTWD },
    ];
}

export interface Contribution {
    ticker: string;
    market: Transaction['market'];
    unrealized: number;
    realized: number;
    dividends: number;
    total: number;
    /** still held */
    held: boolean;
}

/** Net dividends (and bond interest) per ticker in TWD, at each trade's rate. */
function dividendsByTicker(trades: Transaction[], fx: CurrentFx, from?: string, to?: string): Map<string, number> {
    const out = new Map<string, number>();
    for (const t of trades) {
        if (!isPosition(t)) continue;
        if (from && t.date <= from) continue;
        if (to && t.date > to) continue;
        const rate = resolveTxFx(t, fx).rate;
        let v = 0;
        if (t.type === 'DIVIDEND') v = (t.price * t.quantity - t.fee - (t.tax ?? 0)) * rate;
        else if (t.type === 'SELL') v = accruedOf(t) * rate;
        else if (t.type === 'BUY') v = -accruedOf(t) * rate;
        if (v !== 0) out.set(t.ticker, (out.get(t.ticker) ?? 0) + v);
    }
    return out;
}

/** Every security's P&L since inception, sold positions included, largest first. */
export function contributions(summary: PortfolioSummary, trades: Transaction[]): Contribution[] {
    const fx = { USD: summary.fxRateUSD, JPY: summary.fxRateJPY };
    const byTicker = new Map<string, Contribution>();
    const row = (ticker: string, market: Transaction['market']) => {
        let r = byTicker.get(ticker);
        if (!r) { r = { ticker, market, unrealized: 0, realized: 0, dividends: 0, total: 0, held: false }; byTicker.set(ticker, r); }
        return r;
    };
    for (const h of summary.holdings) {
        const r = row(h.ticker, h.market);
        r.unrealized += h.unrealizedPLTWD;
        r.held = h.quantity > 0;
    }
    for (const e of summary.realizedEvents) row(e.ticker, e.market).realized += e.plTWD;
    const markets = new Map(trades.map(t => [t.ticker, t.market]));
    for (const [ticker, v] of dividendsByTicker(trades, fx)) row(ticker, markets.get(ticker) ?? 'TW').dividends += v;
    const out = [...byTicker.values()];
    out.forEach(r => { r.total = r.unrealized + r.realized + r.dividends; });
    return out.filter(r => Math.abs(r.total) >= 0.5).sort((a, b) => b.total - a.total);
}

export interface PeriodReturns {
    steps: WaterfallStep[]; // unrealized change, realized, dividends, total
    byTicker: { ticker: string; market: Transaction['market']; total: number }[];
    /** held at the start but without a start price: left out */
    missing: string[];
}

/**
 * P&L over (start, end]: per security, value at the end − value at the start
 * − purchases + sale proceeds + dividends, all in TWD (start value at the
 * start date's price and FX, trades at their own rates). Realized and
 * dividends are the period's; the unrealized step is the remainder, i.e. the
 * change in unrealized P&L. Securities held at the start without a start
 * price are left out (and listed) rather than counted from zero.
 */
export function periodReturns({ trades, holdings, realizedEvents, start, end, fx, startPrice, startFx, exclude }: {
    trades: Transaction[];
    holdings: Holding[];
    realizedEvents: RealizedEvent[];
    start: string;
    end: string;
    fx: CurrentFx;
    /** native close on or before `start`, or null */
    startPrice: (market: Transaction['market'], ticker: string) => number | null;
    /** TWD per USD / JPY on `start` */
    startFx: CurrentFx;
    /** tickers not counted (bonds: no price history) */
    exclude?: ReadonlySet<string>;
}): PeriodReturns {
    const sorted = sortTransactions(trades).filter(t => isPosition(t) && !exclude?.has(t.ticker));
    const sharesAtStart = new Map<string, number>();
    const markets = new Map<string, Transaction['market']>();
    const flows = new Map<string, number>(); // −buys + sells + dividends, inside the period
    for (const t of sorted) {
        markets.set(t.ticker, t.market);
        if (t.date <= start) {
            if (t.type === 'BUY') sharesAtStart.set(t.ticker, (sharesAtStart.get(t.ticker) ?? 0) + t.quantity);
            if (t.type === 'SELL') sharesAtStart.set(t.ticker, (sharesAtStart.get(t.ticker) ?? 0) - t.quantity);
            continue;
        }
        if (t.date > end) continue;
        const rate = resolveTxFx(t, fx).rate;
        const gross = t.price * t.quantity;
        let v = 0;
        if (t.type === 'BUY') v = -(gross + t.fee + accruedOf(t)) * rate;
        else if (t.type === 'SELL') v = (gross - t.fee - (t.tax ?? 0) + accruedOf(t)) * rate;
        else if (t.type === 'DIVIDEND') v = (gross - t.fee - (t.tax ?? 0)) * rate;
        flows.set(t.ticker, (flows.get(t.ticker) ?? 0) + v);
    }

    const endValue = new Map(holdings.filter(h => !exclude?.has(h.ticker)).map(h => [h.ticker, h.marketValueTWD]));
    const missing: string[] = [];
    const byTicker: PeriodReturns['byTicker'] = [];
    const counted = new Set<string>();
    for (const ticker of new Set([...markets.keys()])) {
        const market = markets.get(ticker)!;
        const shares = Math.max(0, sharesAtStart.get(ticker) ?? 0);
        let startValue = 0;
        if (shares > 1e-9) {
            const price = startPrice(market, ticker);
            if (price === null) { missing.push(ticker); continue; }
            const rate = market === 'TW' ? 1 : market === 'JP' ? startFx.JPY : startFx.USD;
            startValue = shares * price * rate;
        }
        const flow = flows.get(ticker) ?? 0;
        const value = endValue.get(ticker) ?? 0;
        if (shares <= 1e-9 && flow === 0 && value === 0) continue;
        counted.add(ticker);
        byTicker.push({ ticker, market, total: value - startValue + flow });
    }
    byTicker.sort((a, b) => b.total - a.total);

    const inPeriod = (d: string) => d > start && d <= end;
    const realized = realizedEvents.filter(e => inPeriod(e.date) && counted.has(e.ticker)).reduce((s, e) => s + e.plTWD, 0);
    let dividends = 0;
    for (const [ticker, v] of dividendsByTicker(trades, fx, start, end)) if (counted.has(ticker)) dividends += v;
    const total = byTicker.reduce((s, r) => s + r.total, 0);
    return {
        steps: [
            { key: 'unrealized', label: '未實現變動', value: total - realized - dividends },
            { key: 'realized', label: '已實現', value: realized },
            { key: 'dividends', label: '股利與利息', value: dividends },
            { key: 'total', label: '期間損益', value: total },
        ],
        byTicker,
        missing,
    };
}

/** Bars for a waterfall chart: an invisible base plus the visible step. */
export function waterfallBars(steps: WaterfallStep[]): { label: string; key: WaterfallStep['key']; base: number; value: number; signed: number }[] {
    let running = 0;
    return steps.map(s => {
        if (s.key === 'total') return { label: s.label, key: s.key, base: Math.min(0, s.value), value: Math.abs(s.value), signed: s.value };
        const from = running;
        running += s.value;
        return { label: s.label, key: s.key, base: Math.min(from, running), value: Math.abs(s.value), signed: s.value };
    });
}
