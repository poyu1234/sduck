import type { Holding } from '../types';
import { fxOf } from './format';
import type { CurrentFx } from './portfolio';

/** The holdings' move since the previous close, in TWD at today's rate; null without any previous close. */
export function dayChange(holdings: Holding[], prevClose: Record<string, number>, fx: CurrentFx): { twd: number; pct: number } | null {
    const known = holdings.filter(h => prevClose[h.ticker] > 0 && h.currentPrice > 0);
    if (known.length === 0) return null;
    const twd = known.reduce((s, h) => s + (h.currentPrice - prevClose[h.ticker]) * h.quantity * fxOf(h.market, fx.USD, fx.JPY), 0);
    const base = known.reduce((s, h) => s + h.marketValueTWD, 0) - twd;
    return base > 0 ? { twd, pct: (twd / base) * 100 } : null;
}
