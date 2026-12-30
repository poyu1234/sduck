// ------------------------------------------------------------
// MCP tools for the investment process: theses, the period review, the
// dividend-health and market-state snapshots, and the pre-trade check.
// Plain (db, args) functions like tools.ts, over the same pure modules
// the web app uses (src/utils/theses.ts, performanceReview.ts, …).
//
// The dividend-health and market-state numbers need market data, which
// only the browser fetches; the app stores them as snapshots (settings
// holding_health / market_regime) and these tools report their asOf.
// ------------------------------------------------------------

import type { DatabaseSync } from 'node:sqlite';
import type { Market, Transaction } from '../../src/types';
import type { StoredSettings, DataSnapshot } from '../../src/types/data';
import {
    OPEN_THESIS_STATUSES, REGIME_LABEL, resolveTradeRules, REVIEW_VERDICT_LABEL, THESIS_KIND_LABEL, THESIS_STATUS_LABEL,
    type ReviewVerdict, type Thesis, type ThesisKind, type ThesisStatus,
} from '../../src/types/strategy';
import type { PortfolioSummary } from '../../src/types';
import { bondsByTicker } from '../../src/utils/bonds';
import { fxOf, localISODate } from '../../src/utils/format';
import { generateId } from '../../src/utils/id';
import { performanceReview as computeReview, periodStart } from '../../src/utils/performanceReview';
import { preTradeCheck as computeCheck, type PreTradeContext, type PreTradeFinding } from '../../src/utils/preTradeCheck';
import { rebalance } from '../../src/utils/rebalance';
import { sleeveExposure } from '../../src/utils/marketRegime';
import { CATEGORY_LABELS } from '../../src/utils/sectors';
import { adjustForSplits } from '../../src/utils/splits';
import {
    closeOutcome, dueTheses, isOpenThesis, newThesis, openThesisFor, reviewThesis as applyReview,
    thesisResult, transitionThesis,
} from '../../src/utils/theses';
import { applyBatch, getRev, ValidationError } from '../db/store';
import { pct, portfolioOf, quotesAsOf, round } from './context';

const sectorLabel = (key: string) => CATEGORY_LABELS[key] ?? key;
const daysOld = (asOf: string | undefined, today: string) =>
    asOf ? Math.round((Date.parse(today) - Date.parse(asOf)) / 86_400_000) : null;

/** Everything the pre-trade check needs, from the store as it is now. */
export function preTradeContext(snapshot: DataSnapshot, settings: StoredSettings, summary: PortfolioSummary): PreTradeContext {
    return {
        holdings: summary.holdings,
        netWorthTWD: summary.totalNetWorthTWD,
        theses: snapshot.theses,
        realizedEvents: summary.realizedEvents,
        rules: resolveTradeRules(settings.trade_rules),
        health: settings.holding_health,
        regime: settings.market_regime,
        sectorLabel,
    };
}

/** Pre-trade warnings for a BUY about to be recorded (bonds skip the check). */
export function checkBuy(ctx: PreTradeContext, summary: PortfolioSummary, bondTickers: ReadonlySet<string>, t: Transaction): PreTradeFinding[] | null {
    if (t.type !== 'BUY' || bondTickers.has(t.ticker)) return null;
    const currency = t.market === 'TW' ? 'TWD' : t.market === 'US' ? 'USD' : 'JPY';
    return computeCheck(
        { market: t.market, ticker: t.ticker, date: t.date, price: t.price, quantity: t.quantity, fee: t.fee, rate: t.market === 'TW' ? 1 : t.exchangeRate },
        { ...ctx, cashAvailable: summary.cashByCurrency[currency] },
    );
}

// ---------------- theses ----------------

function thesisView(t: Thesis, ctx: ReturnType<typeof load>) {
    const holding = ctx.summary.holdings.find(h => h.market === t.market && h.ticker === t.ticker && h.quantity > 0);
    const result = thesisResult(t, ctx.trades, ctx.summary.realizedEvents, ctx.fx, ctx.today);
    const last = t.reviews[t.reviews.length - 1];
    const health = ctx.settings.holding_health[`${t.market}:${t.ticker}`];
    return {
        id: t.id,
        market: t.market,
        ticker: t.ticker,
        kind: `${t.kind} (${THESIS_KIND_LABEL[t.kind]})`,
        status: `${t.status} (${THESIS_STATUS_LABEL[t.status]})`,
        statement: t.statement,
        invalidation: t.invalidation,
        ...(t.targetPrice !== undefined ? { targetPrice: t.targetPrice } : {}),
        ...(t.stopPrice !== undefined ? { stopPrice: t.stopPrice } : {}),
        ...(t.targetWeight !== undefined ? { targetWeightPercent: pct(t.targetWeight) } : {}),
        reviewEveryDays: t.reviewEveryDays,
        nextReview: t.nextReview ?? null,
        due: isOpenThesis(t) && !!t.nextReview && t.nextReview <= ctx.today,
        openedAt: t.openedAt ?? null,
        closedAt: t.closedAt ?? null,
        lastReview: last ? { date: last.date, verdict: `${last.verdict} (${REVIEW_VERDICT_LABEL[last.verdict]})`, note: last.note } : null,
        reviewCount: t.reviews.length,
        position: holding ? {
            quantity: holding.quantity,
            averageCostNative: round(holding.averageCost, 4),
            priceNative: holding.currentPrice,
            priceMissing: holding.priceMissing ?? false,
            weightOfNetWorthPercent: ctx.summary.totalNetWorthTWD > 0 ? pct(holding.marketValueTWD / ctx.summary.totalNetWorthTWD) : null,
            unrealizedPLTWD: round(holding.unrealizedPLTWD, 0),
            unrealizedPLPercent: round(holding.unrealizedPLPercent),
        } : null,
        duringThesis: {
            realizedPLTWD: round(result.realizedPLTWD, 0),
            dividendsTWD: round(result.dividendsTWD, 0),
            buys: result.buys,
            sells: result.sells,
        },
        ...(health ? { dividendHealth: health.state } : {}),
        ...(t.outcome ? { outcome: { ...t.outcome, returnPct: t.outcome.returnPct === null ? null : pct(t.outcome.returnPct), xirr: t.outcome.xirr === null ? null : pct(t.outcome.xirr) } } : {}),
    };
}

function load(db: DatabaseSync, today = localISODate()) {
    const { snapshot, settings, fx, summary } = portfolioOf(db);
    return { snapshot, settings, fx, summary, today, trades: adjustForSplits(snapshot.trades, snapshot.splits) };
}

export function listTheses(db: DatabaseSync, f: { status?: ThesisStatus | 'open'; market?: Market; ticker?: string } = {}, today = localISODate()) {
    const ctx = load(db, today);
    const ticker = f.ticker?.trim().toUpperCase();
    const theses = ctx.snapshot.theses
        .filter(t => !f.status || (f.status === 'open' ? OPEN_THESIS_STATUSES.includes(t.status) : t.status === f.status))
        .filter(t => !f.market || t.market === f.market)
        .filter(t => !ticker || t.ticker === ticker);
    const held = ctx.summary.holdings.filter(h => h.quantity > 0 && !bondsByTicker(ctx.snapshot.bonds).has(h.ticker));
    return {
        quotesAsOf: quotesAsOf(ctx.settings),
        theses: theses.map(t => thesisView(t, ctx)),
        // Held positions with no open thesis: what the user owns without a written reason
        holdingsWithoutThesis: f.ticker || f.status === 'closed' || f.status === 'invalidated' ? undefined
            : held.filter(h => !openThesisFor(ctx.snapshot.theses, h.market, h.ticker)).map(h => `${h.market}:${h.ticker}`),
    };
}

export function thesesDue(db: DatabaseSync, { asOf }: { asOf?: string } = {}, today = localISODate()) {
    const ctx = load(db, today);
    const date = asOf ?? today;
    return {
        asOf: date,
        quotesAsOf: quotesAsOf(ctx.settings),
        due: dueTheses(ctx.snapshot.theses, date).map(t => ({
            ...thesisView(t, ctx),
            daysOverdue: daysOld(t.nextReview, date),
        })),
    };
}

export interface ThesisInput {
    id?: string;
    market?: Market;
    ticker?: string;
    kind?: ThesisKind;
    statement?: string;
    invalidation?: string;
    status?: 'idea' | 'watching' | 'active';
    targetPrice?: number | null;
    stopPrice?: number | null;
    targetWeight?: number | null;
    reviewEveryDays?: number;
}

/** Create a thesis, or edit one (fields, or a forward move to watching / active). */
export function saveThesis(db: DatabaseSync, input: ThesisInput, today = localISODate()) {
    const { snapshot } = load(db, today);
    let thesis: Thesis;
    if (input.id) {
        const old = snapshot.theses.find(t => t.id === input.id);
        if (!old) throw new ValidationError(`no thesis with id ${input.id}`);
        if (!isOpenThesis(old)) throw new ValidationError('this thesis is closed; write a new one instead');
        thesis = { ...old };
        if (input.market && input.market !== old.market) throw new ValidationError('market cannot change; write a new thesis');
        if (input.ticker && input.ticker.trim().toUpperCase() !== old.ticker) throw new ValidationError('ticker cannot change; write a new thesis');
        if (input.kind) thesis.kind = input.kind;
        if (input.statement !== undefined) thesis.statement = input.statement.trim();
        if (input.invalidation !== undefined) thesis.invalidation = input.invalidation.trim();
        if (input.reviewEveryDays !== undefined) thesis.reviewEveryDays = input.reviewEveryDays;
        for (const k of ['targetPrice', 'stopPrice', 'targetWeight'] as const) {
            if (input[k] === null) delete thesis[k];
            else if (input[k] !== undefined) thesis[k] = input[k]!;
        }
        if (input.status && input.status !== old.status) {
            try { thesis = transitionThesis(thesis, input.status, today); } catch (e) { throw new ValidationError((e as Error).message); }
        }
    } else {
        if (!input.market || !input.ticker || !input.kind || !input.statement || !input.invalidation) {
            throw new ValidationError('a new thesis needs market, ticker, kind, statement and invalidation');
        }
        const ticker = input.ticker.trim().toUpperCase();
        const open = openThesisFor(snapshot.theses, input.market, ticker);
        if (open) throw new ValidationError(`${input.market}:${ticker} already has an open thesis (id ${open.id}); update it instead`);
        thesis = newThesis({
            market: input.market, ticker, kind: input.kind, statement: input.statement, invalidation: input.invalidation,
            status: input.status,
            ...(input.targetPrice ? { targetPrice: input.targetPrice } : {}),
            ...(input.stopPrice ? { stopPrice: input.stopPrice } : {}),
            ...(input.targetWeight ? { targetWeight: input.targetWeight } : {}),
            ...(input.reviewEveryDays ? { reviewEveryDays: input.reviewEveryDays } : {}),
        }, { id: generateId(), today });
    }
    const { rev } = applyBatch(db, { baseRev: getRev(db), theses: { upsert: [thesis] } });
    return { thesis, rev };
}

export function reviewThesisTool(db: DatabaseSync, { id, verdict, note, nextReview }: { id: string; verdict: ReviewVerdict; note?: string; nextReview?: string }, today = localISODate()) {
    const { snapshot } = load(db, today);
    const old = snapshot.theses.find(t => t.id === id);
    if (!old) throw new ValidationError(`no thesis with id ${id}`);
    let thesis: Thesis;
    try { thesis = applyReview(old, { date: today, verdict, note, nextReview }); } catch (e) { throw new ValidationError((e as Error).message); }
    const { rev } = applyBatch(db, { baseRev: getRev(db), theses: { upsert: [thesis] } });
    return {
        thesis,
        rev,
        ...(verdict === 'BROKEN' ? { note: 'The thesis is broken: ask the user whether to invalidate it (close_thesis with status invalidated). Nothing is sold.' } : {}),
    };
}

export function closeThesis(db: DatabaseSync, { id, status, lessons }: { id: string; status: 'closed' | 'invalidated'; lessons: string }, today = localISODate()) {
    const ctx = load(db, today);
    const old = ctx.snapshot.theses.find(t => t.id === id);
    if (!old) throw new ValidationError(`no thesis with id ${id}`);
    let thesis: Thesis;
    try { thesis = transitionThesis(old, status, today); } catch (e) { throw new ValidationError((e as Error).message); }
    const holding = ctx.summary.holdings.find(h => h.market === old.market && h.ticker === old.ticker && h.quantity > 0);
    thesis.outcome = closeOutcome(old, {
        trades: ctx.trades,
        realizedEvents: ctx.summary.realizedEvents,
        fx: ctx.fx,
        closeDate: today,
        lessons,
        averageCost: holding?.averageCost,
        remainingValueTWD: holding?.marketValueTWD ?? 0,
    });
    const { rev } = applyBatch(db, { baseRev: getRev(db), theses: { upsert: [thesis] } });
    return {
        thesis,
        rev,
        ...(holding ? { stillHeld: { quantity: holding.quantity, note: 'The shares are still held; closing a thesis does not sell anything.' } } : {}),
        maeMfe: 'MAE / MFE need price history, which only the app has; they stay null here.',
    };
}

// ---------------- review, snapshots, pre-trade ----------------

export function performanceReviewTool(db: DatabaseSync, { period, from, to }: { period?: 'week' | 'month'; from?: string; to?: string } = {}, today = localISODate()) {
    const ctx = load(db, today);
    const end = to ?? today;
    const start = from ?? periodStart(period ?? 'week', end);
    const health = ctx.settings.holding_health;
    const r = computeReview({
        trades: ctx.trades,
        realizedEvents: ctx.summary.realizedEvents,
        theses: ctx.snapshot.theses,
        fx: ctx.fx,
        from: start,
        to: end,
        sectorOf: (m, t) => health[`${m}:${t}`]?.sector,
        sectorLabel,
    });
    return { currency: 'TWD', note: 'Win rate and expectancy are per SELL (trims count). Process metrics come from theses and the pre-trade check stored on buys.', ...r };
}

const severity = (state: string) => ({ REVIEW: 0, WARN: 1 } as Record<string, number>)[state] ?? 2;

export function dividendHealthTool(db: DatabaseSync, today = localISODate()) {
    const { settings, summary, snapshot } = load(db, today);
    const bonds = bondsByTicker(snapshot.bonds);
    const entries = Object.entries(settings.holding_health);
    const asOf = entries.map(([, e]) => e.asOf).sort().pop();
    const held = summary.holdings.filter(h => h.quantity > 0 && !bonds.has(h.ticker));
    return {
        asOf: asOf ?? null,
        daysOld: daysOld(asOf, today),
        note: asOf ? 'Computed by the app from dividend history and EPS when the 損益與股利 page was last opened; refresh there if old.'
            : 'No snapshot yet: open 損益與股利 in the app once.',
        triggers: 'T1 dividend cut, T2 payout over EPS, T5 two quarters of falling EPS without dividend growth, T6 irregular payer. T3 credit / T4 governance are not covered.',
        holdings: held.map(h => {
            const e = settings.holding_health[`${h.market}:${h.ticker}`];
            return {
                market: h.market,
                ticker: h.ticker,
                weightPercent: pct(h.weight),
                ...(e ? {
                    state: e.notApplicable ? 'N/A' : e.state,
                    findings: e.findings,
                    ...(e.payoutRatio !== undefined ? { payoutRatioPercent: pct(e.payoutRatio) } : {}),
                    ...(e.stability ? { stability: e.stability } : {}),
                    ...(e.sector ? { sector: sectorLabel(e.sector) } : {}),
                } : { state: 'not checked yet' }),
            };
        }).sort((a, b) => severity(a.state) - severity(b.state)),
    };
}

export function marketRegimeTool(db: DatabaseSync, today = localISODate()) {
    const { settings, summary, snapshot, fx } = load(db, today);
    const cashTWD = { TWD: summary.cashByCurrency.TWD, USD: summary.cashByCurrency.USD * fx.USD, JPY: summary.cashByCurrency.JPY * fx.JPY };
    const sleeves = sleeveExposure(summary.holdings, cashTWD, new Set(bondsByTicker(snapshot.bonds).keys()));
    return {
        note: 'Index trend per market (close vs MA50 / MA200, MA200 slope, drawdown from the 52-week high), computed by the app when the overview was last opened. The ceiling is a suggested cap on the stock share of that market\'s sleeve (its holdings + cash in its currency), a posture, not a signal.',
        markets: (['TW', 'US', 'JP'] as Market[]).map(m => {
            const r = settings.market_regime[m];
            const s = sleeves[m];
            return {
                market: m,
                ...(r ? {
                    index: r.symbol,
                    state: `${r.state} (${REGIME_LABEL[r.state]})`,
                    ceilingPercent: pct(r.ceiling),
                    close: r.close,
                    ma50: round(r.ma50),
                    ma200: round(r.ma200),
                    ma200Slope20dPercent: pct(r.slope200),
                    drawdownFrom52wHighPercent: pct(r.drawdown),
                    volatility20dPercent: pct(r.vol20),
                    lastBar: r.date,
                    daysOld: daysOld(r.asOf, today),
                } : { state: 'no snapshot yet (open the overview in the app)' }),
                sleeve: {
                    stocksTWD: round(s.equityTWD, 0),
                    cashTWD: round(s.cashTWD, 0),
                    stockSharePercent: s.equityShare === null ? null : pct(s.equityShare),
                    overCeiling: r && s.equityShare !== null ? s.equityShare > r.ceiling : null,
                },
            };
        }),
    };
}

export function rebalancePlanTool(db: DatabaseSync, input: { mode?: 'full' | 'buy'; newMoneyTWD?: number } = {}, today = localISODate()) {
    const { settings, summary, snapshot, fx } = load(db, today);
    const plan = settings.rebalance;
    const bonds = bondsByTicker(snapshot.bonds);
    if (Object.keys(plan.targets).length === 0) {
        return { targets: {}, note: 'No target weights yet: the user sets them in the app (策略工具 → 再平衡). Do not invent any.' };
    }
    const mode = input.mode ?? (input.newMoneyTWD ? 'buy' : 'full');
    if (mode === 'buy' && !(input.newMoneyTWD && input.newMoneyTWD > 0)) throw new ValidationError('mode "buy" needs newMoneyTWD > 0');
    const held = summary.holdings.map(h => ({
        key: `${h.market}:${h.ticker}`, market: h.market, ticker: h.ticker, valueTWD: h.marketValueTWD, price: h.currentPrice, rate: fxOf(h.market, fx.USD, fx.JPY),
    }));
    // Targets for securities not held yet
    const planned = Object.keys(plan.targets).filter(k => !held.some(h => h.key === k)).map(key => {
        const [m, ticker] = [key.slice(0, 2) as Market, key.slice(3)];
        return { key, market: m, ticker, valueTWD: 0, price: settings.prices[ticker] ?? 0, rate: fxOf(m, fx.USD, fx.JPY) };
    });
    const r = rebalance({
        positions: [...held, ...planned].filter(p => !bonds.has(p.ticker) || plan.targets[p.key] !== undefined),
        cashTWD: summary.totalCashInTWD, targets: plan.targets, band: plan.band, includeCash: plan.includeCash, mode, newMoneyTWD: input.newMoneyTWD,
    });
    return {
        quotesAsOf: quotesAsOf(settings),
        mode, bandPercent: pct(plan.band), includeCash: plan.includeCash, baseTWD: round(r.baseTWD, 0),
        positions: r.rows.map(x => ({
            ticker: x.ticker, market: x.market, weightPercent: pct(x.weight), targetPercent: pct(x.target), driftPercent: pct(x.drift),
            outOfBand: x.outOfBand, tradeShares: x.shares, tradeTWD: round(x.tradeTWD, 0), weightAfterPercent: pct(x.weightAfter),
        })),
        cash: { weightPercent: pct(r.cash.weight), targetPercent: pct(r.cash.target), weightAfterPercent: pct(r.cash.weightAfter) },
        buyTWD: round(r.buyTWD, 0), sellTWD: round(r.sellTWD, 0), estimatedTWCostTWD: round(r.costTWD, 0),
        misplacedPercent: { before: pct(r.driftBefore), after: pct(r.driftAfter) },
        note: 'Arithmetic toward the user\'s own targets, at the last stored quotes; + = buy, − = sell. tradeShares null = no price known. Not a recommendation, and nothing is recorded.',
    };
}

export function preTradeCheckTool(db: DatabaseSync, input: {
    market: Market; ticker: string; price: number; quantity: number; fee?: number; date?: string; stopPrice?: number; exchangeRate?: number;
}, today = localISODate()) {
    const { snapshot, settings, summary, fx } = load(db, today);
    const ticker = input.ticker.trim().toUpperCase();
    const rate = input.market === 'TW' ? 1 : input.exchangeRate ?? (input.market === 'US' ? fx.USD : fx.JPY);
    const ctx = preTradeContext(snapshot, settings, summary);
    const bonds = bondsByTicker(snapshot.bonds);
    if (bonds.has(ticker)) return { warnings: [], note: 'Bonds skip the pre-trade check.' };
    const currency = input.market === 'TW' ? 'TWD' : input.market === 'US' ? 'USD' : 'JPY';
    const warnings = computeCheck(
        { market: input.market, ticker, date: input.date ?? today, price: input.price, quantity: input.quantity, fee: input.fee, rate, stopPrice: input.stopPrice },
        { ...ctx, cashAvailable: summary.cashByCurrency[currency] },
    );
    return {
        rules: resolveTradeRules(settings.trade_rules),
        warnings,
        note: warnings.length === 0 ? 'No warnings.'
            : 'Warnings never block: tell the user, and record the trade only if they still want it (add_trades stores these codes on the trade).',
    };
}
