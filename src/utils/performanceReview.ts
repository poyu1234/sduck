import type { Market, RealizedEvent, Transaction } from '../types';
import { THESIS_KIND_LABEL, type PreTradeCode, type Thesis } from '../types/strategy';
import type { CurrentFx } from './portfolio';
import { cycleOf, daysBetween, dividendTWD, positionCycles, type PositionCycle } from './positionCycles';
import { dueTheses } from './theses';

// ------------------------------------------------------------
// Period performance review (adapted from weekly-performance-digest,
// trade-performance-coach and signal-postmortem). Results are measured on
// each sell (a long-term holder trims, so a "trade" is a sell leg), plus
// the positions that were fully closed in the period. Process metrics come
// from the theses and the pre-trade check stored on each buy.
// ------------------------------------------------------------

export interface LegStats {
    count: number;
    wins: number;
    losses: number;
    winRate: number | null;
    avgWinTWD: number | null;
    avgLossTWD: number | null;
    /** Mean P&L per sell */
    expectancyTWD: number | null;
    /** Gross wins / gross losses; null without losses */
    profitFactor: number | null;
    totalTWD: number;
    fxTWD: number;
}

export interface GroupStats extends LegStats {
    key: string;
    label: string;
}

export interface ClosedPosition {
    market: Market;
    ticker: string;
    start: string;
    end: string;
    holdingDays: number;
    realizedPLTWD: number;
    dividendsTWD: number;
    returnPct: number | null;
    thesisKind?: string;
    lessonsWritten: boolean | null; // null = no thesis
}

export interface WarnedBuy {
    date: string;
    market: Market;
    ticker: string;
    warnings: PreTradeCode[];
    /** Realized P&L of sells in the same position cycle so far, TWD */
    laterRealizedTWD: number;
}

export interface PerformanceReview {
    from: string;
    to: string;
    sells: LegStats;
    byMarket: GroupStats[];
    byKind: GroupStats[];
    bySector: GroupStats[];
    biggestWin: { ticker: string; market: Market; date: string; plTWD: number } | null;
    biggestLoss: { ticker: string; market: Market; date: string; plTWD: number } | null;
    dividendsTWD: number;
    closedPositions: ClosedPosition[];
    avgHoldingDays: number | null;
    buys: {
        count: number;
        newPositions: number;
        /** New positions that had a thesis written by the buy date */
        newWithThesis: number;
        /** Buys saved through the pre-trade check */
        checked: number;
        withWarnings: number;
        warningCounts: Partial<Record<PreTradeCode, number>>;
    };
    warnedBuys: WarnedBuy[];
    theses: {
        open: number;
        /** Open theses whose review date is on or before `to` */
        due: number;
        /** Due more than 14 days before `to` */
        overdue: number;
        reviewsInPeriod: number;
        closedInPeriod: number;
        closedWithLessons: number;
    };
}

function legStats(events: RealizedEvent[]): LegStats {
    const wins = events.filter(e => e.plTWD > 0);
    const losses = events.filter(e => e.plTWD < 0);
    const sum = (xs: RealizedEvent[]) => xs.reduce((s, e) => s + e.plTWD, 0);
    const grossWin = sum(wins);
    const grossLoss = -sum(losses);
    return {
        count: events.length,
        wins: wins.length,
        losses: losses.length,
        winRate: events.length > 0 ? wins.length / events.length : null,
        avgWinTWD: wins.length > 0 ? grossWin / wins.length : null,
        avgLossTWD: losses.length > 0 ? -grossLoss / losses.length : null,
        expectancyTWD: events.length > 0 ? sum(events) / events.length : null,
        profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
        totalTWD: sum(events),
        fxTWD: events.reduce((s, e) => s + e.fxPLTWD, 0),
    };
}

function groupBy(events: RealizedEvent[], keyOf: (e: RealizedEvent) => string, labelOf: (key: string) => string): GroupStats[] {
    const groups = new Map<string, RealizedEvent[]>();
    for (const e of events) {
        const k = keyOf(e);
        groups.set(k, [...(groups.get(k) ?? []), e]);
    }
    return [...groups.entries()]
        .map(([key, list]) => ({ key, label: labelOf(key), ...legStats(list) }))
        .sort((a, b) => b.totalTWD - a.totalTWD);
}

const MARKET_LABEL: Record<Market, string> = { TW: '台股', US: '美股', JP: '日股' };
const dateOf = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The thesis that covered a security on a date (written by then, not finished before). */
function thesisOn(theses: Thesis[], market: Market, ticker: string, date: string): Thesis | undefined {
    return theses
        .filter(t => t.market === market && t.ticker === ticker && dateOf(t.createdAt) <= date && (!t.closedAt || t.closedAt >= date))
        .sort((a, b) => b.createdAt - a.createdAt)[0];
}

export function performanceReview(input: {
    /** In today's shares */
    trades: Transaction[];
    realizedEvents: RealizedEvent[];
    theses: Thesis[];
    fx: CurrentFx;
    from: string;
    to: string;
    /** Sector key per security, when the caller knows it */
    sectorOf?: (market: Market, ticker: string) => string | undefined;
    sectorLabel?: (key: string) => string;
}): PerformanceReview {
    const { trades, realizedEvents, theses, fx, from, to } = input;
    const inPeriod = (date: string) => date >= from && date <= to;
    const sells = realizedEvents.filter(e => inPeriod(e.date));
    const cycles = positionCycles(trades, realizedEvents, fx);

    const kindOf = (e: RealizedEvent) => thesisOn(theses, e.market, e.ticker, e.date)?.kind ?? 'none';
    const sorted = [...sells].sort((a, b) => b.plTWD - a.plTWD);
    const pick = (e: RealizedEvent | undefined) => (e ? { ticker: e.ticker, market: e.market, date: e.date, plTWD: e.plTWD } : null);

    const closed: ClosedPosition[] = cycles
        .filter((c): c is PositionCycle & { end: string } => c.end !== undefined && inPeriod(c.end))
        .map(c => {
            const thesis = thesisOn(theses, c.market, c.ticker, c.end);
            return {
                market: c.market,
                ticker: c.ticker,
                start: c.start,
                end: c.end,
                holdingDays: daysBetween(c.start, c.end),
                realizedPLTWD: c.realizedPLTWD,
                dividendsTWD: c.dividendsTWD,
                returnPct: c.soldCostTWD > 0 ? (c.realizedPLTWD + c.dividendsTWD) / c.soldCostTWD : null,
                ...(thesis ? { thesisKind: THESIS_KIND_LABEL[thesis.kind] } : {}),
                lessonsWritten: thesis ? !!thesis.outcome?.lessons : null,
            };
        });

    const buys = trades.filter(t => t.type === 'BUY' && t.ticker !== 'CASH' && inPeriod(t.date));
    const newPositionBuys = buys.filter(t => cycles.some(c => c.tradeIds[0] === t.id));
    const warningCounts: Partial<Record<PreTradeCode, number>> = {};
    for (const t of buys) for (const w of t.preTrade?.warnings ?? []) warningCounts[w] = (warningCounts[w] ?? 0) + 1;

    const warnedBuys: WarnedBuy[] = buys.filter(t => (t.preTrade?.warnings.length ?? 0) > 0).map(t => {
        const cycle = cycleOf(cycles, t.id);
        const after = cycle ? realizedEvents.filter(e => cycle.tradeIds.includes(e.txId) && e.date >= t.date) : [];
        return { date: t.date, market: t.market, ticker: t.ticker, warnings: t.preTrade!.warnings, laterRealizedTWD: after.reduce((s, e) => s + e.plTWD, 0) };
    });

    const open = theses.filter(t => t.status === 'idea' || t.status === 'watching' || t.status === 'active');
    const due = dueTheses(theses, to);
    const overdueBefore = new Date(`${to}T00:00:00Z`);
    overdueBefore.setUTCDate(overdueBefore.getUTCDate() - 14);
    const overdueDate = overdueBefore.toISOString().slice(0, 10);
    const closedTheses = theses.filter(t => t.closedAt && inPeriod(t.closedAt));

    return {
        from,
        to,
        sells: legStats(sells),
        byMarket: groupBy(sells, e => e.market, k => MARKET_LABEL[k as Market] ?? k),
        byKind: groupBy(sells, kindOf, k => (k === 'none' ? '沒有論點' : THESIS_KIND_LABEL[k as Thesis['kind']] ?? k)),
        bySector: input.sectorOf
            ? groupBy(sells, e => input.sectorOf!(e.market, e.ticker) ?? 'unknown', k => (k === 'unknown' ? '未分類' : input.sectorLabel?.(k) ?? k))
            : [],
        biggestWin: sorted[0] && sorted[0].plTWD > 0 ? pick(sorted[0]) : null,
        biggestLoss: sorted.length > 0 && sorted[sorted.length - 1].plTWD < 0 ? pick(sorted[sorted.length - 1]) : null,
        dividendsTWD: trades.filter(t => t.type === 'DIVIDEND' && inPeriod(t.date)).reduce((s, t) => s + dividendTWD(t, fx), 0),
        closedPositions: closed,
        avgHoldingDays: closed.length > 0 ? closed.reduce((s, c) => s + c.holdingDays, 0) / closed.length : null,
        buys: {
            count: buys.length,
            newPositions: newPositionBuys.length,
            newWithThesis: newPositionBuys.filter(t => thesisOn(theses, t.market, t.ticker, t.date)).length,
            checked: buys.filter(t => t.preTrade).length,
            withWarnings: warnedBuys.length,
            warningCounts,
        },
        warnedBuys,
        theses: {
            open: open.length,
            due: due.length,
            overdue: due.filter(t => t.nextReview! < overdueDate).length,
            reviewsInPeriod: theses.reduce((s, t) => s + t.reviews.filter(r => inPeriod(r.date)).length, 0),
            closedInPeriod: closedTheses.length,
            closedWithLessons: closedTheses.filter(t => !!t.outcome?.lessons).length,
        },
    };
}

/** Start of the period ending `to`: the last 7 days, or the calendar month so far. */
export function periodStart(period: 'week' | 'month', to: string): string {
    if (period === 'month') return `${to.slice(0, 7)}-01`;
    const d = new Date(`${to}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 6);
    return d.toISOString().slice(0, 10);
}
