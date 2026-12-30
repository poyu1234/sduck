import type { Market, RealizedEvent, Transaction } from '../types';
import {
    DEFAULT_REVIEW_DAYS, OPEN_THESIS_STATUSES,
    type ReviewVerdict, type Thesis, type ThesisKind, type ThesisOutcome, type ThesisStatus,
} from '../types/strategy';
import { buildInvestmentFlows, type CurrentFx } from './portfolio';
import { calculateXIRR } from './finance';
import { daysBetween, dividendTWD } from './positionCycles';
import type { Series } from './riskMetrics';

// ------------------------------------------------------------
// Investment theses (adapted from trader-memory-core). A thesis stores the
// idea only; shares, cost and P&L always come from the trades.
// ------------------------------------------------------------

/** Forward-only lifecycle */
const NEXT: Record<ThesisStatus, readonly ThesisStatus[]> = {
    idea: ['watching', 'active', 'invalidated'],
    watching: ['active', 'invalidated'],
    active: ['closed', 'invalidated'],
    closed: [],
    invalidated: [],
};

export const canTransition = (from: ThesisStatus, to: ThesisStatus) => NEXT[from].includes(to);
export const isOpenThesis = (t: Pick<Thesis, 'status'>) => OPEN_THESIS_STATUSES.includes(t.status);

export function addDays(date: string, days: number): string {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

const dateOf = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The one thesis per security that isn't finished yet. */
export function openThesisFor(theses: Thesis[], market: Market, ticker: string): Thesis | undefined {
    return theses.find(t => t.market === market && t.ticker === ticker && isOpenThesis(t));
}

/** Theses for a security, newest first. */
export const thesesFor = (theses: Thesis[], market: Market, ticker: string) =>
    theses.filter(t => t.market === market && t.ticker === ticker).sort((a, b) => b.createdAt - a.createdAt);

/** Open theses whose review date has come, most overdue first. */
export function dueTheses(theses: Thesis[], today: string): Thesis[] {
    return theses
        .filter(t => isOpenThesis(t) && t.nextReview !== undefined && t.nextReview <= today)
        .sort((a, b) => a.nextReview!.localeCompare(b.nextReview!));
}

export interface NewThesisInput {
    market: Market;
    ticker: string;
    kind: ThesisKind;
    statement: string;
    invalidation: string;
    status?: 'idea' | 'watching' | 'active';
    targetPrice?: number;
    stopPrice?: number;
    targetWeight?: number;
    reviewEveryDays?: number;
}

export function newThesis(input: NewThesisInput, { id, today, now = Date.now() }: { id: string; today: string; now?: number }): Thesis {
    const reviewEveryDays = input.reviewEveryDays ?? DEFAULT_REVIEW_DAYS[input.kind];
    const status = input.status ?? 'idea';
    return {
        id,
        market: input.market,
        ticker: input.ticker.trim().toUpperCase(),
        kind: input.kind,
        status,
        statement: input.statement.trim(),
        invalidation: input.invalidation.trim(),
        ...(input.targetPrice !== undefined ? { targetPrice: input.targetPrice } : {}),
        ...(input.stopPrice !== undefined ? { stopPrice: input.stopPrice } : {}),
        ...(input.targetWeight !== undefined ? { targetWeight: input.targetWeight } : {}),
        reviewEveryDays,
        nextReview: addDays(today, reviewEveryDays),
        ...(status === 'active' ? { openedAt: today } : {}),
        reviews: [],
        createdAt: now,
    };
}

/** Move a thesis forward. Throws on a backwards or skipped step. */
export function transitionThesis(thesis: Thesis, to: ThesisStatus, date: string): Thesis {
    if (!canTransition(thesis.status, to)) {
        throw new Error(`論點不能從「${thesis.status}」改成「${to}」（只能往前：idea → watching → active → closed / invalidated）`);
    }
    const next: Thesis = { ...thesis, status: to };
    if (to === 'active' && !next.openedAt) next.openedAt = date;
    if (to === 'closed' || to === 'invalidated') {
        next.closedAt = date;
        delete next.nextReview;
    }
    return next;
}

/** Record a review and schedule the next one. */
export function reviewThesis(thesis: Thesis, review: { date: string; verdict: ReviewVerdict; note?: string; nextReview?: string }): Thesis {
    if (!isOpenThesis(thesis)) throw new Error('已結案的論點不需要再檢討');
    // A worrying review comes back sooner
    const days = review.verdict === 'OK' ? thesis.reviewEveryDays : Math.min(thesis.reviewEveryDays, 14);
    return {
        ...thesis,
        reviews: [...thesis.reviews, { date: review.date, verdict: review.verdict, note: (review.note ?? '').trim() }],
        nextReview: review.nextReview ?? addDays(review.date, days),
    };
}

/** Dates the thesis covers: from when it was opened (or written) to when it closed (or today). */
export function thesisWindow(thesis: Thesis, today: string): { from: string; to: string } {
    return { from: thesis.openedAt ?? dateOf(thesis.createdAt), to: thesis.closedAt ?? today };
}

export interface ThesisResult {
    /** Shares held at the end of the window */
    shares: number;
    realizedPLTWD: number;
    dividendsTWD: number;
    soldCostTWD: number;
    returnPct: number | null;
    buys: number;
    sells: number;
}

const inWindow = (date: string, w: { from: string; to: string }) => date >= w.from && date <= w.to;

/** What the trades did while the thesis was open. Trades in today's shares. */
export function thesisResult(thesis: Thesis, trades: Transaction[], realizedEvents: RealizedEvent[], fx: CurrentFx, today: string): ThesisResult {
    const w = thesisWindow(thesis, today);
    const own = trades.filter(t => t.market === thesis.market && t.ticker === thesis.ticker);
    const shares = own.filter(t => t.date <= w.to)
        .reduce((s, t) => s + (t.type === 'BUY' ? t.quantity : t.type === 'SELL' ? -t.quantity : 0), 0);
    const realized = realizedEvents.filter(e => e.market === thesis.market && e.ticker === thesis.ticker && inWindow(e.date, w));
    const realizedPLTWD = realized.reduce((s, e) => s + e.plTWD, 0);
    const soldCostTWD = realized.reduce((s, e) => s + e.costTWD, 0);
    const dividendsTWD = own.filter(t => t.type === 'DIVIDEND' && inWindow(t.date, w)).reduce((s, t) => s + dividendTWD(t, fx), 0);
    return {
        shares: Math.max(shares, 0),
        realizedPLTWD,
        dividendsTWD,
        soldCostTWD,
        returnPct: soldCostTWD > 0 ? (realizedPLTWD + dividendsTWD) / soldCostTWD : null,
        buys: own.filter(t => t.type === 'BUY' && inWindow(t.date, w)).length,
        sells: realized.length,
    };
}

/** Worst and best close against the average cost while the thesis was open. */
export function maeMfe(series: Series | undefined, averageCost: number | undefined, window: { from: string; to: string }): { mae: number | null; mfe: number | null } {
    if (!series || !averageCost || averageCost <= 0) return { mae: null, mfe: null };
    const closes = series.filter(p => p.date >= window.from && p.date <= window.to).map(p => p.close);
    if (closes.length === 0) return { mae: null, mfe: null };
    return { mae: Math.min(...closes) / averageCost - 1, mfe: Math.max(...closes) / averageCost - 1 };
}

/** The outcome stored when a thesis is closed or invalidated. */
export function closeOutcome(thesis: Thesis, input: {
    trades: Transaction[];
    realizedEvents: RealizedEvent[];
    fx: CurrentFx;
    closeDate: string;
    lessons: string;
    /** Daily closes, for MAE / MFE (the MCP server has none) */
    series?: Series;
    averageCost?: number;
    /** Value of shares still held at the close, TWD (an invalidated thesis may keep them) */
    remainingValueTWD?: number;
}): ThesisOutcome {
    const closing = { ...thesis, closedAt: input.closeDate };
    const result = thesisResult(closing, input.trades, input.realizedEvents, input.fx, input.closeDate);
    const w = thesisWindow(closing, input.closeDate);
    const own = input.trades.filter(t => t.market === thesis.market && t.ticker === thesis.ticker);
    const firstBuy = own.find(t => t.type === 'BUY' && inWindow(t.date, w))?.date;
    const start = thesis.openedAt ?? firstBuy;
    // XIRR only when the thesis saw the whole position: nothing held before it
    const heldBefore = own.filter(t => t.date < w.from)
        .reduce((s, t) => s + (t.type === 'BUY' ? t.quantity : t.type === 'SELL' ? -t.quantity : 0), 0);
    let xirr: number | null = null;
    if (heldBefore <= 1e-6 && result.buys > 0) {
        const flows = buildInvestmentFlows(own.filter(t => inWindow(t.date, w)), input.fx, input.remainingValueTWD ?? 0, new Date(`${input.closeDate}T00:00:00`), thesis.ticker);
        xirr = flows.length >= 2 && daysBetween(start ?? input.closeDate, input.closeDate) >= 30 ? calculateXIRR(flows) : null;
    }
    const { mae, mfe } = maeMfe(input.series, input.averageCost, w);
    return {
        realizedPLTWD: result.realizedPLTWD,
        dividendsTWD: result.dividendsTWD,
        returnPct: result.returnPct,
        holdingDays: start ? daysBetween(start, input.closeDate) : null,
        xirr,
        mae,
        mfe,
        lessons: input.lessons.trim(),
    };
}
