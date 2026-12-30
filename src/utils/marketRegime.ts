import type { Market } from '../types';
import { REGIME_CEILING, type MarketRegimeEntry, type RegimeState } from '../types/strategy';
import type { Series } from './riskMetrics';

// ------------------------------------------------------------
// Market state per market from its index's daily closes — a simplified
// stand-in for the breadth / exposure-coach skills, which need US-only
// breadth data. Rules, first match wins:
//   bear        close < MA200 and MA200 falling, or ≥ 20% below the 52-week high
//   correction  ≥ 10% below the 52-week high, or close < MA200
//   bull        close > MA50 > MA200 and MA200 rising
//   range       anything else
// Each state carries a suggested ceiling for the equity part of that
// market's sleeve (REGIME_CEILING). A posture, not a signal.
// ------------------------------------------------------------

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

export function classifyRegime(m: { close: number; ma50: number; ma200: number; slope200: number; drawdown: number }): RegimeState {
    if ((m.close < m.ma200 && m.slope200 < 0) || m.drawdown <= -0.2) return 'bear';
    if (m.drawdown <= -0.1 || m.close < m.ma200) return 'correction';
    if (m.close > m.ma50 && m.ma50 > m.ma200 && m.slope200 > 0) return 'bull';
    return 'range';
}

/** Needs ~220 sessions (MA200 plus its 20-day slope). */
export function computeRegime(symbol: string, series: Series, asOf: string): MarketRegimeEntry | null {
    const closes = series.filter(p => Number.isFinite(p.close) && p.close > 0);
    if (closes.length < 220) return null;
    const c = closes.map(p => p.close);
    const n = c.length;
    const close = c[n - 1];
    const ma50 = mean(c.slice(n - 50));
    const ma200 = mean(c.slice(n - 200));
    const ma200Before = mean(c.slice(n - 220, n - 20));
    const high52 = Math.max(...c.slice(Math.max(0, n - 252)));
    const returns = c.slice(n - 21).slice(1).map((x, i) => Math.log(x / c[n - 21 + i]));
    const avg = mean(returns);
    const vol20 = Math.sqrt(returns.reduce((s, r) => s + (r - avg) ** 2, 0) / (returns.length - 1)) * Math.sqrt(252);
    const metrics = { close, ma50, ma200, slope200: ma200 / ma200Before - 1, drawdown: close / high52 - 1 };
    const state = classifyRegime(metrics);
    return { symbol, state, ceiling: REGIME_CEILING[state], ...metrics, vol20, date: closes[n - 1].date, asOf };
}

/**
 * Equity share of each market's sleeve: that market's stock / ETF holdings
 * against them plus the cash in its currency (TW ↔ TWD, US ↔ USD, JP ↔ JPY).
 * Bonds are left out of both sides. Values in TWD.
 */
export function sleeveExposure(
    holdings: { market: Market; ticker: string; marketValueTWD: number; quantity: number }[],
    cashTWD: { TWD: number; USD: number; JPY: number },
    bondTickers: ReadonlySet<string>,
): Record<Market, { equityTWD: number; cashTWD: number; equityShare: number | null }> {
    const currency: Record<Market, 'TWD' | 'USD' | 'JPY'> = { TW: 'TWD', US: 'USD', JP: 'JPY' };
    const out = {} as Record<Market, { equityTWD: number; cashTWD: number; equityShare: number | null }>;
    for (const m of ['TW', 'US', 'JP'] as Market[]) {
        const equityTWD = holdings.filter(h => h.market === m && h.quantity > 0 && !bondTickers.has(h.ticker)).reduce((s, h) => s + h.marketValueTWD, 0);
        const cash = Math.max(cashTWD[currency[m]], 0);
        out[m] = { equityTWD, cashTWD: cash, equityShare: equityTWD + cash > 0 ? equityTWD / (equityTWD + cash) : null };
    }
    return out;
}
