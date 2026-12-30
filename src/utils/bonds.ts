import type { Bond, CouponFrequency, DayCount, Market } from '../types';
import type { DividendEvent } from './dividends';

// ------------------------------------------------------------
// Individual bonds (pure). Units follow the trade rows: quantity is the
// face value, prices are per 1 of face (98.5% → 0.985), coupon rates are
// annual decimals. The coupon schedule runs backwards from maturity in
// steps of 12 / frequency months (the usual regular schedule; an odd
// first coupon isn't modelled). Yields use the street convention:
// compounding at the coupon frequency, semiannual for zero coupons.
// ------------------------------------------------------------

const DAY_MS = 86400000;
const pad = (n: number) => String(n).padStart(2, '0');
const toMs = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
export const daysBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / DAY_MS);
const daysInMonth = (year: number, month0: number) => new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();

export const bondId = (market: Market, ticker: string) => `${market}:${ticker.trim().toUpperCase()}`;

/** Coupons per year for pricing; zero coupons compound semiannually. */
const periodsPerYear = (b: Pick<Bond, 'frequency'>) => b.frequency || 2;

/** The k-th scheduled date before maturity (k = 0 is maturity). A month-end
 *  maturity keeps month ends (Feb 28 → Aug 31); others keep the day, clamped. */
function scheduleDate(b: Pick<Bond, 'maturity' | 'frequency'>, k: number): string {
    const y = Number(b.maturity.slice(0, 4));
    const m0 = Number(b.maturity.slice(5, 7)) - 1;
    const day = Number(b.maturity.slice(8, 10));
    const eom = day === daysInMonth(y, m0);
    const total = m0 - k * (12 / periodsPerYear(b));
    const yy = y + Math.floor(total / 12);
    const mm = ((total % 12) + 12) % 12;
    const dim = daysInMonth(yy, mm);
    return `${yy}-${pad(mm + 1)}-${pad(eom ? dim : Math.min(day, dim))}`;
}

export interface CouponPeriod {
    prev: string;      // last scheduled date on or before `date`
    next: string;      // first scheduled date after it
    /** Scheduled dates after `date`, maturity included */
    remaining: number;
}

/** The (possibly virtual, for zero coupons) coupon period containing `date`; null on or after maturity. */
export function couponPeriod(b: Pick<Bond, 'maturity' | 'frequency'>, date: string): CouponPeriod | null {
    if (date >= b.maturity) return null;
    for (let k = 1; k < 2000; k++) {
        const prev = scheduleDate(b, k);
        if (prev <= date) return { prev, next: scheduleDate(b, k - 1), remaining: k };
    }
    return null;
}

/** Coupon payment dates within [from, to], oldest first (none for zero coupons). */
export function couponDates(b: Pick<Bond, 'maturity' | 'frequency'>, from: string, to: string): string[] {
    if (!b.frequency) return [];
    const out: string[] = [];
    for (let k = 0; k < 2000; k++) {
        const d = scheduleDate(b, k);
        if (d < from) break;
        if (d <= to) out.push(d);
    }
    return out.reverse();
}

/** US 30/360 day count. */
function days360(from: string, to: string): number {
    const [y1, m1, d1raw] = [Number(from.slice(0, 4)), Number(from.slice(5, 7)), Number(from.slice(8, 10))];
    const [y2, m2, d2raw] = [Number(to.slice(0, 4)), Number(to.slice(5, 7)), Number(to.slice(8, 10))];
    const d1 = Math.min(d1raw, 30);
    const d2 = d1 === 30 && d2raw === 31 ? 30 : d2raw;
    return (y2 - y1) * 360 + (m2 - m1) * 30 + (d2 - d1);
}

/** Share of the current coupon period that has accrued on `date` (0..1). */
function accrualFraction(b: Pick<Bond, 'maturity' | 'frequency' | 'dayCount'>, date: string, period: CouponPeriod): number {
    if (b.dayCount === '30/360') return days360(period.prev, date) / (360 / periodsPerYear(b));
    return daysBetween(period.prev, date) / daysBetween(period.prev, period.next);
}

/** Accrued interest (前手息) on `face` at `date`, in the bond's currency. */
export function accruedInterest(b: Pick<Bond, 'maturity' | 'frequency' | 'dayCount' | 'couponRate'>, face: number, date: string): number {
    if (!b.frequency) return 0;
    const period = couponPeriod(b, date);
    if (!period) return 0;
    return face * (b.couponRate / b.frequency) * accrualFraction(b, date, period);
}

type PricingTerms = Pick<Bond, 'maturity' | 'frequency' | 'dayCount' | 'couponRate'>;

/** Discounted cash flows per 1 of face at yield `y`: [years from `date`, present value][]. */
function discounted(b: PricingTerms, y: number, date: string): [number, number][] | null {
    const period = couponPeriod(b, date);
    if (!period) return null;
    const f = periodsPerYear(b);
    const coupon = b.frequency ? b.couponRate / b.frequency : 0;
    const w = daysBetween(date, period.next) / daysBetween(period.prev, period.next);
    const v = 1 + y / f;
    const out: [number, number][] = [];
    for (let k = 1; k <= period.remaining; k++) {
        const t = k - 1 + w;
        const cash = coupon + (k === period.remaining ? 1 : 0);
        if (cash > 0) out.push([t / f, cash / Math.pow(v, t)]);
    }
    return out;
}

/** Clean price per 1 of face at yield `y` (annual, decimal); null on or after maturity. */
export function priceFromYield(b: PricingTerms, y: number, date: string): number | null {
    const flows = discounted(b, y, date);
    if (!flows) return null;
    return flows.reduce((s, [, pv]) => s + pv, 0) - accruedInterest(b, 1, date);
}

/** Yield to maturity (annual, decimal) of a clean price per 1 of face; null on or after maturity. */
export function yieldToMaturity(b: PricingTerms, cleanPrice: number, date: string): number | null {
    if (!(cleanPrice > 0) || !couponPeriod(b, date)) return null;
    let lo = -0.5, hi = 2;
    const at = (y: number) => priceFromYield(b, y, date)!;
    if (at(lo) < cleanPrice || at(hi) > cleanPrice) return null;
    for (let i = 0; i < 200 && hi - lo > 1e-12; i++) {
        const mid = (lo + hi) / 2;
        if (at(mid) > cleanPrice) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
}

/** Macaulay and modified duration in years at yield `y`. */
export function bondDuration(b: PricingTerms, y: number, date: string): { macaulay: number; modified: number } | null {
    const flows = discounted(b, y, date);
    if (!flows || flows.length === 0) return null;
    const total = flows.reduce((s, [, pv]) => s + pv, 0);
    const macaulay = flows.reduce((s, [t, pv]) => s + t * pv, 0) / total;
    return { macaulay, modified: macaulay / (1 + y / periodsPerYear(b)) };
}

export const yearsToMaturity = (b: Pick<Bond, 'maturity'>, date: string) => Math.max(0, daysBetween(date, b.maturity) / 365.25);

export interface BondCashFlow {
    date: string;
    coupon: number;     // currency, for `face`
    principal: number;
}

/** Coupons and the principal paid on `face` after `from` up to `to` (inclusive). */
export function bondCashFlows(b: Bond, face: number, from: string, to: string): BondCashFlow[] {
    const flows = couponDates(b, from, to).filter(d => d > from)
        .map(date => ({ date, coupon: face * b.couponRate / b.frequency, principal: date === b.maturity ? face : 0 }));
    if (!b.frequency && b.maturity > from && b.maturity <= to) flows.push({ date: b.maturity, coupon: 0, principal: face });
    return flows;
}

/** Scheduled coupons as ex-dividend style events for the "record this?" inbox:
 *  the holder at the close before the payment date gets the coupon. */
export function bondCouponEvents(bonds: Bond[], from: string, to: string): DividendEvent[] {
    return bonds.flatMap(b => couponDates(b, from, to).map(date => ({
        market: b.market,
        ticker: b.ticker,
        exDate: date,
        payDate: date,
        cashPerShare: b.couponRate / b.frequency,
        kind: 'coupon' as const,
    })));
}

/** Bond terms by ticker (positions are keyed by ticker). */
export const bondsByTicker = (bonds: Bond[]) => new Map(bonds.map(b => [b.ticker, b]));

export const FREQUENCY_LABEL: Record<Bond['frequency'], string> = {
    0: '零息', 1: '年配', 2: '半年配', 4: '季配', 12: '月配',
};

/** Price per 1 of face as the percentage brokers quote (0.985 → "98.500"). */
export const formatBondPrice = (price: number, digits = 3) => (price * 100).toFixed(digits);

export interface BondRow {
    bond: Bond;
    face: number;
    /** Average clean cost and the current (manually entered) price, per 1 of face */
    avgCost: number;
    price: number;
    /** Yield to maturity from today at the average cost / at the current price */
    ytmAtCost: number | null;
    ytmAtPrice: number | null;
    modifiedDuration: number | null;
    years: number;
    /** Accrued interest on the face held, today */
    accrued: number;
    nextCoupon: { date: string; amount: number } | null;
    matured: boolean;
    marketValueTWD: number;
}

export interface BondSummary {
    rows: BondRow[];
    /** Market-value weighted, over bonds with a yield */
    ytm: number | null;
    modifiedDuration: number | null;
    /** Coupons on the face held over the next 12 months, per currency */
    nextYearCoupons: Partial<Record<'USD' | 'JPY' | 'TWD', number>>;
    /** Coupons and principal in the next 12 months, by date */
    cashFlows: (BondCashFlow & { ticker: string; market: Market })[];
}

const currencyOfMarket = (m: Market) => (m === 'US' ? 'USD' : m === 'JP' ? 'JPY' : 'TWD');

const addYears = (iso: string, n: number) => `${Number(iso.slice(0, 4)) + n}${iso.slice(4)}`;

/** Yield, duration, accrued interest and upcoming cash flows of the bonds held. */
export function summarizeBonds(
    bonds: Bond[],
    holdings: { market: Market; ticker: string; quantity: number; averageCost: number; currentPrice: number; marketValueTWD: number }[],
    today: string,
): BondSummary {
    const byTicker = bondsByTicker(bonds);
    const rows: BondRow[] = [];
    for (const h of holdings) {
        const bond = byTicker.get(h.ticker);
        if (!bond || bond.market !== h.market || !(h.quantity > 0)) continue;
        const price = h.currentPrice > 0 ? h.currentPrice : h.averageCost;
        const ytmAtPrice = yieldToMaturity(bond, price, today);
        const next = couponDates(bond, today, bond.maturity).find(d => d > today);
        rows.push({
            bond,
            face: h.quantity,
            avgCost: h.averageCost,
            price,
            ytmAtCost: yieldToMaturity(bond, h.averageCost, today),
            ytmAtPrice,
            modifiedDuration: ytmAtPrice !== null ? bondDuration(bond, ytmAtPrice, today)?.modified ?? null : null,
            years: yearsToMaturity(bond, today),
            accrued: accruedInterest(bond, h.quantity, today),
            nextCoupon: next ? { date: next, amount: h.quantity * bond.couponRate / bond.frequency } : null,
            matured: bond.maturity <= today,
            marketValueTWD: h.marketValueTWD,
        });
    }
    rows.sort((a, b) => a.bond.maturity.localeCompare(b.bond.maturity));

    const weighted = (pick: (r: BondRow) => number | null) => {
        const usable = rows.filter(r => pick(r) !== null && r.marketValueTWD > 0);
        const total = usable.reduce((s, r) => s + r.marketValueTWD, 0);
        return total > 0 ? usable.reduce((s, r) => s + pick(r)! * r.marketValueTWD, 0) / total : null;
    };

    const horizon = addYears(today, 1);
    const cashFlows = rows
        .flatMap(r => bondCashFlows(r.bond, r.face, today, horizon).map(f => ({ ...f, ticker: r.bond.ticker, market: r.bond.market })))
        .sort((a, b) => a.date.localeCompare(b.date));
    const nextYearCoupons: BondSummary['nextYearCoupons'] = {};
    for (const f of cashFlows) {
        const c = currencyOfMarket(f.market);
        nextYearCoupons[c] = (nextYearCoupons[c] ?? 0) + f.coupon;
    }

    return {
        rows,
        ytm: weighted(r => r.ytmAtPrice),
        modifiedDuration: weighted(r => r.modifiedDuration),
        nextYearCoupons,
        cashFlows,
    };
}

// ---------------- form drafts ----------------

/** Bond terms as typed in a form. */
export interface BondTermsDraft {
    name: string;
    couponPct: string;      // "4.25"
    frequency: CouponFrequency;
    maturity: string;
    dayCount: DayCount;
}

export const EMPTY_TERMS: BondTermsDraft = { name: '', couponPct: '', frequency: 2, maturity: '', dayCount: 'ACT/ACT' };

export const draftFromBond = (b: Bond): BondTermsDraft => ({
    name: b.name,
    couponPct: String(Number((b.couponRate * 100).toFixed(4))),
    frequency: b.frequency,
    maturity: b.maturity,
    dayCount: b.dayCount,
});

/** A Bond from the draft, or a user-facing problem. */
export function bondFromDraft(draft: BondTermsDraft, market: Market, ticker: string, existing?: Bond): Bond | string {
    const t = ticker.trim().toUpperCase();
    if (!t) return '請填寫債券代號（ISIN 或 CUSIP）';
    const pct = draft.frequency === 0 ? 0 : parseFloat(draft.couponPct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return '請填寫正確的票面利率（%）';
    if (draft.frequency !== 0 && pct === 0) return '票面利率為 0 的債券請選「零息」';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.maturity)) return '請填寫到期日';
    return {
        id: bondId(market, t),
        market,
        ticker: t,
        name: draft.name.trim(),
        couponRate: pct / 100,
        frequency: draft.frequency,
        maturity: draft.maturity,
        dayCount: draft.dayCount,
        note: existing?.note ?? '',
        createdAt: existing?.createdAt ?? Date.now(),
    };
}

// ---------------- bond identifier lookup parsers ----------------

/** Whether `code` is a full 12-character ISIN or 9-character CUSIP ready for lookup. */
export function isValidBondIdentifier(code: string): boolean {
    const c = code.trim().toUpperCase();
    return /^[A-Z]{2}[0-9A-Z]{9}[0-9]$/.test(c) || /^[0-9A-Z]{9}$/.test(c);
}

/** Extracts the 9-character CUSIP from a CUSIP or a US/CA ISIN (`US` + 9-char CUSIP + check digit). */
export function extractCusipFromCode(code: string): string | null {
    const c = code.trim().toUpperCase();
    if (/^[0-9A-Z]{9}$/.test(c)) return c;
    if (/^(US|CA)[0-9A-Z]{9}[0-9]$/.test(c)) return c.slice(2, 11);
    return null;
}

interface TreasuryAuctionRow {
    cusip?: string;
    security_type?: string;
    security_term?: string;
    int_rate?: string | null;
    maturity_date?: string | null;
}

/** Parse US Treasury Fiscal Data `auctions_query` JSON into a BondTermsDraft. */
export function parseTreasuryAuctionTerms(raw: unknown): BondTermsDraft | null {
    const rows = (raw as { data?: TreasuryAuctionRow[] } | null)?.data;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const dated = rows.filter(r => typeof r?.maturity_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.maturity_date));
    if (dated.length === 0) return null;
    // Prefer a row with int_rate populated (re-opening announcements before auction may have null int_rate)
    const row = dated.find(r => r.int_rate !== null && r.int_rate !== undefined && r.int_rate !== '' && Number.isFinite(Number(r.int_rate))) ?? dated[0];
    const maturity = row.maturity_date!;
    const year = maturity.slice(0, 4);
    const secType = (row.security_type ?? '').trim();
    const rateNum = row.int_rate !== null && row.int_rate !== undefined && row.int_rate !== '' ? Number(row.int_rate) : NaN;
    const isBill = /bill|cmb/i.test(secType) || rateNum === 0;
    if (isBill) {
        return {
            name: `US Treasury Bill ${maturity}`,
            couponPct: '0',
            frequency: 0,
            maturity,
            dayCount: 'ACT/ACT',
        };
    }
    if (!Number.isFinite(rateNum) || rateNum < 0) return null;
    const couponPct = String(Number(rateNum.toFixed(4)));
    const isFrn = /frn|floating/i.test(secType);
    const isTips = /tips/i.test(secType);
    const prefix = isTips ? 'US TIPS' : isFrn ? 'US Treasury FRN' : 'US Treasury';
    return {
        name: `${prefix} ${couponPct}% ${year}`,
        couponPct,
        frequency: isFrn ? 4 : 2,
        maturity,
        dayCount: 'ACT/ACT',
    };
}

const VULGAR_FRACTIONS: Record<string, number> = {
    '¼': 0.25,
    '½': 0.5,
    '¾': 0.75,
    '⅛': 0.125,
    '⅜': 0.375,
    '⅝': 0.625,
    '⅞': 0.875,
};

function parseCouponToken(raw: string): number | null {
    let s = raw.trim();
    if (!s) return null;
    let extra = 0;
    for (const [ch, val] of Object.entries(VULGAR_FRACTIONS)) {
        if (s.includes(ch)) {
            extra += val;
            s = s.replace(ch, ' ').trim();
        }
    }
    if (!s && extra > 0) return extra;
    const mixed = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
    if (mixed) {
        const den = Number(mixed[3]);
        return den > 0 ? Number(mixed[1]) + Number(mixed[2]) / den + extra : null;
    }
    const frac = s.match(/^(\d+)\/(\d+)$/);
    if (frac) {
        const den = Number(frac[2]);
        return den > 0 ? Number(frac[1]) / den + extra : null;
    }
    if (/^\d+(\.\d+)?$/.test(s)) return Number(s) + extra;
    return null;
}

interface OpenFigiItem {
    name?: string;
    ticker?: string;
    securityDescription?: string;
    marketSector?: string;
    securityType?: string;
    securityType2?: string;
}

/** Parse OpenFIGI `/v3/mapping` JSON response into a BondTermsDraft. */
export function parseOpenFigiBondTerms(raw: unknown): BondTermsDraft | null {
    if (!Array.isArray(raw)) return null;
    const items: OpenFigiItem[] = raw.flatMap(entry => {
        const data = (entry as { data?: OpenFigiItem[] } | null)?.data;
        return Array.isArray(data) ? data : [];
    });
    for (const item of items) {
        const desc = String(item.securityDescription || item.ticker || '').trim();
        const dateMatch = desc.match(/(?:^|\s)(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\/(\d{2}|\d{4})(?:\s|$)/);
        if (!dateMatch || dateMatch.index === undefined) continue;
        const [, mm, dd, yyRaw] = dateMatch;
        const yyyy = yyRaw.length === 2 ? (Number(yyRaw) >= 95 ? 1900 + Number(yyRaw) : 2000 + Number(yyRaw)) : Number(yyRaw);
        const maturity = `${yyyy}-${mm}-${dd}`;
        const beforeDate = desc.slice(0, dateMatch.index).trim();
        const tokens = beforeDate.split(/\s+/).filter(Boolean);
        if (tokens.length === 0) continue;

        const issuerTicker = tokens[0];
        const couponStr = tokens.slice(1).join(' ');
        const isBillOrZero = /bill|zero/i.test(`${item.securityType ?? ''} ${item.securityType2 ?? ''} ${item.name ?? ''}`) || (issuerTicker === 'B' && !couponStr);
        const coupon = couponStr ? parseCouponToken(couponStr) : (isBillOrZero ? 0 : null);
        if (coupon === null || !(coupon >= 0 && coupon <= 100)) continue;

        const isUSTreasury =
            item.securityType === 'US GOVERNMENT'
            || (item.marketSector === 'Govt' && (/TREASURY/i.test(String(item.name ?? '')) || issuerTicker === 'T' || issuerTicker === 'B'));
        const isZero = coupon === 0 || isBillOrZero;
        const couponPct = isZero ? '0' : String(Number(coupon.toFixed(4)));
        const issuerName = String(item.name || issuerTicker).trim();
        const name = isUSTreasury
            ? (isZero ? `US Treasury Bill ${maturity}` : `US Treasury ${couponPct}% ${yyyy}`)
            : (isZero ? `${issuerName} Zero ${yyyy}` : `${issuerName} ${couponPct}% ${yyyy}`);

        return {
            name,
            couponPct,
            frequency: isZero ? 0 : 2,
            maturity,
            dayCount: isUSTreasury ? 'ACT/ACT' : '30/360',
        };
    }
    return null;
}


