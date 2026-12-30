import type { Bond, Holding, Market, Transaction } from '../types';
import type { DividendEvent } from './dividends';
import { couponDates } from './bonds';
import { resolveTxFx, type CurrentFx } from './portfolio';

// Dividend income: what was received (DIVIDEND trades), what the next
// twelve months should bring, yields and how steady each payer has been.
// Amounts are TWD; received ones at each trade's rate, projections at today's.

export type PaymentStatus = 'received' | 'announced' | 'estimated';

export interface DividendPayment {
    /** pay date (or ex-date when the pay date isn't known); null = an annual-rate estimate without a date */
    date: string | null;
    market: Market;
    ticker: string;
    amountTWD: number; // net of withholding
    status: PaymentStatus;
    kind: 'dividend' | 'coupon';
    perShare?: number; // native currency
    shares?: number;
    exDate?: string;
}

const DAY_MS = 86400000;
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const addYears = (iso: string, years: number) => {
    const y = Number(iso.slice(0, 4)) + years;
    const md = iso.slice(5);
    return md === '02-29' ? `${y}-02-28` : `${y}-${md}`;
};
const rateOf = (market: Market, fx: CurrentFx) => (market === 'TW' ? 1 : market === 'JP' ? fx.JPY : fx.USD);
const netOf = (t: Transaction) => t.price * t.quantity - t.fee - (t.tax ?? 0);

/** DIVIDEND trades as received payments (bond tickers are coupons). */
export function receivedDividends(trades: Transaction[], fx: CurrentFx, bondTickers: ReadonlySet<string>): DividendPayment[] {
    return trades
        .filter(t => t.type === 'DIVIDEND' && t.ticker !== 'CASH')
        .map(t => ({
            date: t.date, market: t.market, ticker: t.ticker,
            amountTWD: netOf(t) * resolveTxFx(t, fx).rate,
            status: 'received' as const,
            kind: bondTickers.has(t.ticker) ? 'coupon' as const : 'dividend' as const,
            perShare: t.price, shares: t.quantity,
        }))
        .sort((a, b) => a.date.localeCompare(b.date));
}

/** Shares of `ticker` held before `date` (trades already in today's shares). */
export function heldBefore(trades: Transaction[], market: Market, ticker: string, date: string): number {
    let q = 0;
    for (const t of trades) {
        if (t.market !== market || t.ticker !== ticker || t.date >= date) continue;
        if (t.type === 'BUY') q += t.quantity;
        else if (t.type === 'SELL') q -= t.quantity;
    }
    return q > 1e-9 ? q : 0;
}

/**
 * Net dividend per share of a DIVIDEND trade: its net amount over the shares
 * held at the time, so a dividend recorded as one lump sum (quantity 1)
 * still projects correctly.
 */
export function netPerShare(trades: Transaction[], t: Transaction): number {
    const held = heldBefore(trades, t.market, t.ticker, t.date);
    return held > 0 ? netOf(t) / held : t.price;
}

/** Share of a gross dividend that arrives, from the user's own last record (else US 30% withholding). */
function netRatio(trades: Transaction[], market: Market, ticker: string): number {
    const last = trades.filter(t => t.type === 'DIVIDEND' && t.market === market && t.ticker === ticker && t.price * t.quantity > 0)
        .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (last) return Math.max(0, Math.min(1, netOf(last) / (last.price * last.quantity)));
    return market === 'US' ? 0.7 : 1;
}

/**
 * Payments expected in (today, today + 365], for what is held now:
 * 1. announced ex-dividend events (TWSE / TPEx previews, Nasdaq),
 * 2. otherwise last year's own payments shifted by a year (per share × today's shares),
 * 3. otherwise the annual dividend rate as one undated estimate.
 * Bond coupons come from each bond's schedule.
 */
export function projectDividends({ trades, holdings, fx, today, announced, bonds, annualRate }: {
    trades: Transaction[]; // in today's shares
    holdings: Holding[];
    fx: CurrentFx;
    today: string;
    announced: DividendEvent[];
    bonds: Bond[];
    /** annual dividend per share (native), e.g. Yahoo's dividendRate */
    annualRate?: Record<string, number | null | undefined>;
}): DividendPayment[] {
    const end = addDays(today, 365);
    const out: DividendPayment[] = [];
    const bondByTicker = new Map(bonds.map(b => [b.ticker, b]));

    for (const h of holdings) {
        if (h.quantity <= 0) continue;
        const rate = rateOf(h.market, fx);
        const bond = bondByTicker.get(h.ticker);
        if (bond) {
            for (const date of couponDates(bond, addDays(today, 1), end)) {
                const perFace = bond.couponRate / bond.frequency;
                out.push({ date, market: h.market, ticker: h.ticker, amountTWD: perFace * h.quantity * rate, status: 'announced', kind: 'coupon', perShare: perFace, shares: h.quantity });
            }
            continue;
        }
        const ratio = netRatio(trades, h.market, h.ticker);
        const mine: DividendPayment[] = [];
        const upcoming = announced.filter(e => e.market === h.market && e.ticker === h.ticker && e.kind !== 'coupon'
            && (e.payDate ?? e.exDate) > today && e.exDate <= end && (e.cashPerShare ?? 0) > 0);
        for (const e of upcoming) {
            mine.push({
                date: e.payDate ?? e.exDate, exDate: e.exDate, market: h.market, ticker: h.ticker,
                amountTWD: e.cashPerShare! * h.quantity * ratio * rate, status: 'announced', kind: 'dividend', perShare: e.cashPerShare!, shares: h.quantity,
            });
        }
        // last year's own payments, a year on, unless an announcement already covers that time
        const lastYear = trades.filter(t => t.type === 'DIVIDEND' && t.market === h.market && t.ticker === h.ticker && t.date > addDays(today, -365) && t.date <= today);
        for (const t of lastYear) {
            const date = addYears(t.date, 1);
            if (date <= today || date > end) continue;
            if (mine.some(m => m.date && Math.abs(Date.parse(m.date) - Date.parse(date)) < 45 * DAY_MS)) continue;
            const perShare = netPerShare(trades, t);
            mine.push({ date, market: h.market, ticker: h.ticker, amountTWD: perShare * h.quantity * rate, status: 'estimated', kind: 'dividend', perShare, shares: h.quantity });
        }
        if (mine.length === 0) {
            const annual = annualRate?.[h.ticker];
            if (annual && annual > 0) {
                mine.push({ date: null, market: h.market, ticker: h.ticker, amountTWD: annual * h.quantity * ratio * rate, status: 'estimated', kind: 'dividend', perShare: annual, shares: h.quantity });
            }
        }
        out.push(...mine);
    }
    return out.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
}

export interface DividendSummary {
    next12mTWD: number;
    monthlyAvgTWD: number;
    /** next 12 months ÷ holdings market value */
    currentYield: number | null;
    /** next 12 months ÷ holdings cost */
    yieldOnCost: number | null;
    trailing12mTWD: number;
    contributors: { ticker: string; market: Market; amountTWD: number; share: number; kind: DividendPayment['kind'] }[];
}

export function summarizeDividends(projected: DividendPayment[], received: DividendPayment[], holdings: Holding[], today: string): DividendSummary {
    const next12mTWD = projected.reduce((s, p) => s + p.amountTWD, 0);
    const value = holdings.reduce((s, h) => s + h.marketValueTWD, 0);
    const cost = holdings.reduce((s, h) => s + h.totalCostTWD, 0);
    const since = addDays(today, -365);
    const byTicker = new Map<string, DividendSummary['contributors'][number]>();
    for (const p of projected) {
        const c = byTicker.get(p.ticker) ?? { ticker: p.ticker, market: p.market, amountTWD: 0, share: 0, kind: p.kind };
        c.amountTWD += p.amountTWD;
        byTicker.set(p.ticker, c);
    }
    const contributors = [...byTicker.values()]
        .map(c => ({ ...c, share: next12mTWD > 0 ? c.amountTWD / next12mTWD : 0 }))
        .sort((a, b) => b.amountTWD - a.amountTWD);
    return {
        next12mTWD,
        monthlyAvgTWD: next12mTWD / 12,
        currentYield: value > 0 ? next12mTWD / value : null,
        yieldOnCost: cost > 0 ? next12mTWD / cost : null,
        trailing12mTWD: received.filter(p => p.date! > since && p.date! <= today).reduce((s, p) => s + p.amountTWD, 0),
        contributors,
    };
}

export interface MonthBar {
    month: string; // YYYY-MM
    received: number;
    announced: number;
    estimated: number;
    payments: DividendPayment[];
}

const monthOf = (d: string) => d.slice(0, 7);
const shiftMonth = (month: string, n: number) => {
    const y = Number(month.slice(0, 4));
    const m = Number(month.slice(5, 7)) - 1 + n;
    const yy = y + Math.floor(m / 12);
    return `${yy}-${String(((m % 12) + 12) % 12 + 1).padStart(2, '0')}`;
};

/** `back` months of received payments up to this month, then `ahead` months of projections. */
export function monthlyDividendBars(received: DividendPayment[], projected: DividendPayment[], today: string, back = 24, ahead = 12): MonthBar[] {
    const current = monthOf(today);
    const bars = new Map<string, MonthBar>();
    for (let i = -back + 1; i <= ahead; i++) {
        const month = shiftMonth(current, i);
        bars.set(month, { month, received: 0, announced: 0, estimated: 0, payments: [] });
    }
    for (const p of [...received, ...projected]) {
        if (!p.date) continue;
        const bar = bars.get(monthOf(p.date));
        if (!bar) continue;
        bar[p.status] += p.amountTWD;
        bar.payments.push(p);
    }
    return [...bars.values()];
}

export type Stability = 'growing' | 'stable' | 'cut' | 'irregular' | 'insufficient';
export const STABILITY_LABEL: Record<Stability, string> = {
    growing: '穩定成長', stable: '穩定', cut: '減少', irregular: '不定期', insufficient: '資料不足',
};

/**
 * How steady a payer is, from dividends per share by calendar year (full
 * years only): ≥ 3 paying years among the last five, then the last year vs
 * the one before (+5% = growing, −10% = cut).
 */
export function dividendStability(perShareByYear: Map<number, number>, today: string): { stability: Stability; years: number; change: number | null } {
    const thisYear = Number(today.slice(0, 4));
    const full = [...perShareByYear.entries()].filter(([y, v]) => y < thisYear && v > 0).sort((a, b) => a[0] - b[0]);
    const lastFive = full.filter(([y]) => y >= thisYear - 5);
    const years = lastFive.length;
    if (full.length < 2) return { stability: 'insufficient', years, change: null };
    const [, last] = full[full.length - 1];
    const [prevYear, prev] = full[full.length - 2];
    const change = last / prev - 1;
    const recent = full[full.length - 1][0] === thisYear - 1 && prevYear === thisYear - 2;
    if (!recent || years < 3) return { stability: 'irregular', years, change };
    if (change <= -0.1) return { stability: 'cut', years, change };
    if (change >= 0.05) return { stability: 'growing', years, change };
    return { stability: 'stable', years, change };
}

/** Dividends per share by calendar year, from own records and/or published events. */
export function perShareByYear(items: { date: string; perShare: number }[]): Map<number, number> {
    const out = new Map<number, number>();
    for (const i of items) {
        const y = Number(i.date.slice(0, 4));
        out.set(y, (out.get(y) ?? 0) + i.perShare);
    }
    return out;
}

const SPLIT_RATIOS = [2, 3, 4, 5, 8, 10, 15, 20, 25, 50, 100];

/**
 * Published per-share dividends restated in today's shares: recorded splits
 * first (`factorAfter(date)` = product of later split ratios), then a lasting
 * drop of 2.5x or more between consecutive payments is read as an unrecorded
 * split (Nasdaq's history isn't split-adjusted). A 2:1 split looks like a
 * halved dividend and can't be told apart, so it stays as it is.
 */
export function splitAdjustedPerShare(items: { date: string; perShare: number }[], factorAfter: (date: string) => number = () => 1): { date: string; perShare: number }[] {
    const sorted = [...items].filter(i => i.perShare > 0).sort((a, b) => a.date.localeCompare(b.date))
        .map(i => ({ date: i.date, perShare: i.perShare / (factorAfter(i.date) || 1) }));
    let factor = 1;
    for (let i = sorted.length - 2; i >= 0; i--) {
        const next = sorted[i + 1].perShare;
        const ratio = sorted[i].perShare / factor / next;
        const before = i > 0 ? sorted[i - 1].perShare / factor / next : ratio;
        if (ratio >= 2.5 && before >= 2.5) {
            factor *= SPLIT_RATIOS.reduce((best, r) => (Math.abs(Math.log(r / ratio)) < Math.abs(Math.log(best / ratio)) ? r : best), SPLIT_RATIOS[0]);
        }
        sorted[i].perShare /= factor;
    }
    return sorted;
}
