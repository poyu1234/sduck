import type { Market } from './index';
import type { Stability } from '../utils/dividendAnalysis';

// ------------------------------------------------------------
// Investment process: theses, trade rules, and the snapshots the browser
// computes for the MCP server (which has no market data of its own).
// Methods adapted from tradermonty/claude-trading-skills (MIT):
// trader-memory-core, kanchi-dividend-review-monitor,
// pre-trade-discipline-gate, position-sizer.
// ------------------------------------------------------------

export type ThesisKind = 'dividend' | 'growth' | 'value' | 'cyclical' | 'event' | 'allocation' | 'other';
export const THESIS_KINDS: readonly ThesisKind[] = ['dividend', 'growth', 'value', 'cyclical', 'event', 'allocation', 'other'];
export const THESIS_KIND_LABEL: Record<ThesisKind, string> = {
    dividend: '存股',
    growth: '成長',
    value: '價值',
    cyclical: '景氣循環',
    event: '事件',
    allocation: 'ETF 配置',
    other: '其他',
};
/** Default review cadence: income holdings are slow, everything else monthly */
export const DEFAULT_REVIEW_DAYS: Record<ThesisKind, number> = {
    dividend: 90, allocation: 90, growth: 30, value: 30, cyclical: 30, event: 14, other: 30,
};

/** Forward-only: idea → watching → active → closed / invalidated */
export type ThesisStatus = 'idea' | 'watching' | 'active' | 'closed' | 'invalidated';
export const THESIS_STATUSES: readonly ThesisStatus[] = ['idea', 'watching', 'active', 'closed', 'invalidated'];
export const THESIS_STATUS_LABEL: Record<ThesisStatus, string> = {
    idea: '想法',
    watching: '觀察中',
    active: '持有中',
    closed: '已結案',
    invalidated: '論點失效',
};
export const OPEN_THESIS_STATUSES: readonly ThesisStatus[] = ['idea', 'watching', 'active'];

export type ReviewVerdict = 'OK' | 'WARN' | 'REVIEW' | 'BROKEN';
export const REVIEW_VERDICTS: readonly ReviewVerdict[] = ['OK', 'WARN', 'REVIEW', 'BROKEN'];
export const REVIEW_VERDICT_LABEL: Record<ReviewVerdict, string> = {
    OK: '照計畫',
    WARN: '留意',
    REVIEW: '需要重新評估',
    BROKEN: '論點已破',
};

export interface ThesisReview {
    date: string; // YYYY-MM-DD
    verdict: ReviewVerdict;
    note: string;
}

/** Filled when a thesis is closed or invalidated. Numbers come from the trades. */
export interface ThesisOutcome {
    /** Realized P&L of the sells during the thesis, TWD (price + FX) */
    realizedPLTWD: number;
    dividendsTWD: number;
    /** (realized + dividends) / cost of the shares sold */
    returnPct: number | null;
    holdingDays: number | null;
    xirr: number | null;
    /** Worst / best close vs. the average cost while held, as a fraction; null without a price series */
    mae: number | null;
    mfe: number | null;
    lessons: string;
}

export interface Thesis {
    id: string;
    market: Market;
    ticker: string;
    kind: ThesisKind;
    status: ThesisStatus;
    /** Why own it: what has to be true */
    statement: string;
    /** What would prove it wrong (required: a thesis without one cannot fail) */
    invalidation: string;
    targetPrice?: number;
    stopPrice?: number;
    /** Intended share of net worth, 0..1 */
    targetWeight?: number;
    reviewEveryDays: number;
    nextReview?: string;
    openedAt?: string;
    closedAt?: string;
    reviews: ThesisReview[];
    outcome?: ThesisOutcome;
    createdAt: number;
}

// ---------------- pre-trade check ----------------

export const PRE_TRADE_CODES = [
    'position_weight', 'sector_weight', 'no_thesis', 'revenge', 'average_down',
    'health_review', 'bear_market', 'cash_short', 'risk_per_trade',
] as const;
export type PreTradeCode = typeof PRE_TRADE_CODES[number];
export const PRE_TRADE_LABEL: Record<PreTradeCode, string> = {
    position_weight: '單一持股過重',
    sector_weight: '產業過重',
    no_thesis: '沒有論點',
    revenge: '虧損後立刻買回',
    average_down: '有疑慮時攤平',
    health_review: '存股健檢需重新評估',
    bear_market: '空頭市場開新倉',
    cash_short: '現金不足',
    risk_per_trade: '停損風險過大',
};

/** Stored on a BUY that went through the pre-trade check: the warnings shown
 *  when it was saved (empty = clean). Absent = recorded without the check. */
export interface PreTradeRecord {
    warnings: PreTradeCode[];
}

export interface TradeRules {
    /** Largest share of net worth one holding may reach after a buy */
    maxPositionWeight: number;
    /** The same for a broad-market ETF (listed in broadEtfs), which is diversified on its own */
    maxBroadEtfWeight: number;
    /** Broad-market ETFs as "<market>:<ticker>"; they use maxBroadEtfWeight and skip the sector check */
    broadEtfs: string[];
    /** Largest share of net worth one sector may reach */
    maxSectorWeight: number;
    /** A new position needs an open thesis */
    requireThesis: boolean;
    /** Buying back within this many days of a losing sell is a revenge trade */
    revengeDays: number;
    /** Most of net worth one trade may lose at its stop */
    maxRiskPerTrade: number;
}

export const DEFAULT_TRADE_RULES: TradeRules = {
    maxPositionWeight: 0.15,
    maxBroadEtfWeight: 0.5,
    broadEtfs: ['TW:0050', 'TW:00923', 'US:VTI', 'US:QQQ'],
    maxSectorWeight: 0.3,
    requireThesis: true,
    revengeDays: 5,
    maxRiskPerTrade: 0.01,
};

/** Stored rules from before a field existed get its default. */
export const resolveTradeRules = (rules: Partial<TradeRules> | undefined): TradeRules => ({ ...DEFAULT_TRADE_RULES, ...rules });

export const isBroadEtf = (rules: TradeRules, market: string, ticker: string) => rules.broadEtfs.includes(`${market}:${ticker}`);

/** The holding cap that applies to this security. */
export const positionCap = (rules: TradeRules, market: string, ticker: string) =>
    isBroadEtf(rules, market, ticker) ? rules.maxBroadEtfWeight : rules.maxPositionWeight;

// ---------------- snapshots written by the browser ----------------

export type HealthState = 'OK' | 'WARN' | 'REVIEW';
export type HealthTrigger = 'T1' | 'T2' | 'T5' | 'T6';

export interface HealthFinding {
    trigger: HealthTrigger;
    level: Exclude<HealthState, 'OK'>;
    message: string;
}

/** Per holding ("<market>:<ticker>"): dividend health and the sector the app resolved */
export interface HoldingHealthEntry {
    state: HealthState;
    findings: HealthFinding[];
    /** Dividend checks don't apply (no dividend history, or a bond) */
    notApplicable?: boolean;
    sector?: string;
    payoutRatio?: number;
    stability?: Stability;
    asOf: string; // YYYY-MM-DD
}

export type RegimeState = 'bull' | 'range' | 'correction' | 'bear';
export const REGIME_LABEL: Record<RegimeState, string> = {
    bull: '多頭',
    range: '盤整',
    correction: '修正',
    bear: '空頭',
};
/** Suggested ceiling for the equity share of a market's sleeve */
export const REGIME_CEILING: Record<RegimeState, number> = { bull: 1, range: 0.8, correction: 0.6, bear: 0.4 };

export interface MarketRegimeEntry {
    symbol: string;
    state: RegimeState;
    ceiling: number;
    close: number;
    ma50: number;
    ma200: number;
    /** MA200 change over the last 20 sessions, fraction */
    slope200: number;
    /** Close vs. the 52-week high, ≤ 0 */
    drawdown: number;
    /** Annualized volatility of the last 20 daily returns */
    vol20: number;
    /** Date of the last bar */
    date: string;
    asOf: string;
}

/** Target weights for 再平衡 (setting `rebalance`). */
export interface RebalancePlanSettings {
    /** "<market>:<ticker>" → fraction; what is left over is cash */
    targets: Record<string, number>;
    /** act only on positions further than this from target */
    band: number;
    /** count cash as part of the portfolio */
    includeCash: boolean;
}

/** Assumptions of 長期試算 (setting `projection`), in today's money. */
export interface ProjectionSettings {
    years: number;
    monthlyTWD: number;
    annualReturn: number;
    volatility: number;
    inflation: number;
    /** 0 = no goal */
    goalTWD: number;
}

export const DEFAULT_REBALANCE: RebalancePlanSettings = { targets: {}, band: 0.03, includeCash: true };
export const DEFAULT_PROJECTION: ProjectionSettings = { years: 20, monthlyTWD: 10000, annualReturn: 0.06, volatility: 0.16, inflation: 0.02, goalTWD: 0 };
