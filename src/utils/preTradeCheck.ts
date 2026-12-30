import type { Holding, Market, RealizedEvent } from '../types';
import type { HoldingHealthEntry, MarketRegimeEntry, PreTradeCode, Thesis, TradeRules } from '../types/strategy';
import { isBroadEtf, positionCap, REGIME_LABEL, resolveTradeRules } from '../types/strategy';
import { openThesisFor } from './theses';
import { daysBetween, positionKey } from './positionCycles';

// ------------------------------------------------------------
// Pre-trade check (adapted from pre-trade-discipline-gate). It never blocks:
// the form shows the warnings and the user can still save, in which case the
// codes are stored on the trade so the period review can look back at them.
// ------------------------------------------------------------

export interface ProposedBuy {
    market: Market;
    ticker: string;
    date: string;
    price: number;
    quantity: number;
    fee?: number;
    /** TWD per unit of the trade currency (1 for TW) */
    rate: number;
    /** Stop for this trade; falls back to the thesis's stop */
    stopPrice?: number;
}

export interface PreTradeContext {
    holdings: Holding[];
    netWorthTWD: number;
    /** Cash available in the trade's currency (native); undefined = don't check */
    cashAvailable?: number;
    theses: Thesis[];
    realizedEvents: RealizedEvent[];
    rules: TradeRules;
    health: Record<string, HoldingHealthEntry>;
    regime: Partial<Record<Market, MarketRegimeEntry>>;
    /** Sector key per security; falls back to the health snapshot */
    sectorOf?: (market: Market, ticker: string) => string | undefined;
    sectorLabel?: (key: string) => string;
}

export interface PreTradeFinding {
    code: PreTradeCode;
    message: string;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function preTradeCheck(buy: ProposedBuy, context: PreTradeContext): PreTradeFinding[] {
    const ctx = { ...context, rules: resolveTradeRules(context.rules) };
    const out: PreTradeFinding[] = [];
    const key = positionKey(buy.market, buy.ticker);
    const held = ctx.holdings.find(h => h.market === buy.market && h.ticker === buy.ticker && h.quantity > 0);
    const isNew = !held;
    const costNative = buy.price * buy.quantity + (buy.fee ?? 0);
    const costTWD = costNative * buy.rate;
    const thesis = openThesisFor(ctx.theses, buy.market, buy.ticker);
    const nw = ctx.netWorthTWD;

    if (nw > 0) {
        const after = ((held?.marketValueTWD ?? 0) + costTWD) / nw;
        const broad = isBroadEtf(ctx.rules, buy.market, buy.ticker);
        const cap = positionCap(ctx.rules, buy.market, buy.ticker);
        if (after > cap) {
            out.push({ code: 'position_weight', message: `買進後占淨值 ${pct(after)}，超過${broad ? '大盤 ETF ' : '單一持股'}上限 ${pct(cap)}` });
        }
        // A broad-market ETF spans every sector: it is neither checked nor counted as one
        const sectorOf = (m: Market, t: string) => isBroadEtf(ctx.rules, m, t) ? undefined : ctx.sectorOf?.(m, t) ?? ctx.health[positionKey(m, t)]?.sector;
        const sector = sectorOf(buy.market, buy.ticker);
        if (sector) {
            const sectorValue = ctx.holdings
                .filter(h => h.quantity > 0 && sectorOf(h.market, h.ticker) === sector)
                .reduce((s, h) => s + h.marketValueTWD, 0);
            const sectorAfter = (sectorValue + costTWD) / nw;
            if (sectorAfter > ctx.rules.maxSectorWeight) {
                out.push({ code: 'sector_weight', message: `買進後${ctx.sectorLabel?.(sector) ?? sector}占淨值 ${pct(sectorAfter)}，超過產業上限 ${pct(ctx.rules.maxSectorWeight)}` });
            }
        }
        const stop = buy.stopPrice ?? thesis?.stopPrice;
        if (stop !== undefined && stop > 0 && stop < buy.price) {
            const risk = (buy.price - stop) * buy.quantity * buy.rate / nw;
            if (risk > ctx.rules.maxRiskPerTrade) {
                out.push({ code: 'risk_per_trade', message: `停損 ${stop} 出場會虧淨值的 ${pct(risk)}，超過單筆上限 ${pct(ctx.rules.maxRiskPerTrade)}` });
            }
        }
    }

    if (isNew && ctx.rules.requireThesis && !thesis) {
        out.push({ code: 'no_thesis', message: '新部位還沒有寫投資論點（為什麼買、什麼情況代表看錯）' });
    }

    if (ctx.rules.revengeDays > 0) {
        const recentLoss = ctx.realizedEvents.find(e => e.market === buy.market && e.ticker === buy.ticker && e.plTWD < 0
            && e.date <= buy.date && daysBetween(e.date, buy.date) <= ctx.rules.revengeDays);
        if (recentLoss) {
            out.push({ code: 'revenge', message: `${recentLoss.date} 才虧損賣出，${ctx.rules.revengeDays} 天內又買回` });
        }
    }

    const health = ctx.health[key];
    const lastVerdict = thesis?.reviews[thesis.reviews.length - 1]?.verdict;
    if (held && buy.price < held.averageCost && (lastVerdict === 'WARN' || lastVerdict === 'REVIEW' || lastVerdict === 'BROKEN' || health?.state === 'REVIEW')) {
        out.push({ code: 'average_down', message: '在論點或健檢有疑慮時往下攤平' });
    }
    if (health?.state === 'REVIEW') {
        out.push({ code: 'health_review', message: `存股健檢要求重新評估：${health.findings.map(f => f.message).join('；')}` });
    }

    const regime = ctx.regime[buy.market];
    if (isNew && regime?.state === 'bear') {
        out.push({ code: 'bear_market', message: `${regime.symbol} 目前是${REGIME_LABEL.bear}，建議股票水位上限 ${Math.round(regime.ceiling * 100)}%` });
    }

    if (ctx.cashAvailable !== undefined && costNative > ctx.cashAvailable + 1e-6) {
        out.push({ code: 'cash_short', message: `需要 ${Math.round(costNative).toLocaleString()}，現金只有 ${Math.round(ctx.cashAvailable).toLocaleString()}` });
    }
    return out;
}
