import type { DailyNote, Market, StockSplit, Transaction } from '../types';
import type { DividendEvent } from './dividends';
import type { DividendPayment } from './dividendAnalysis';
import type { MarketEvent } from './events';
import { formatRatio } from './splits';
import type { Thesis } from '../types/strategy';
import { OTHER, SERIES, tint } from './palette';

// One calendar for everything dated: journal notes, trades, dividends
// (received, announced ex-dates, expected payments), bond coupons, and
// external events (earnings, 法說會, splits, macro, TW deadlines).

export type CalendarKind =
    | 'note' | 'review' | 'trade' | 'dividend' | 'exdiv' | 'pay' | 'coupon'
    | 'earnings' | 'conference' | 'split' | 'macro' | 'deadline';

export interface CalendarItem {
    id: string;
    date: string;
    time?: string;
    kind: CalendarKind;
    market?: Market;
    ticker?: string;
    title: string;
    detail?: string;
    /** money in TWD, shown through the privacy formatter */
    amountTWD?: number;
    /** a projection, not a confirmed date or amount */
    estimated?: boolean;
    note?: DailyNote;
    trade?: Transaction;
    thesis?: Thesis;
}

/** The filter chips: each groups one or more kinds. */
export const CALENDAR_FILTERS = [
    { id: 'note', label: '筆記與檢討', kinds: ['note', 'review'] },
    { id: 'trade', label: '交易', kinds: ['trade'] },
    { id: 'dividend', label: '股利', kinds: ['dividend', 'exdiv', 'pay'] },
    { id: 'coupon', label: '債券配息', kinds: ['coupon'] },
    { id: 'earnings', label: '財報與法說會', kinds: ['earnings', 'conference'] },
    { id: 'split', label: '拆股', kinds: ['split'] },
    { id: 'macro', label: '總經', kinds: ['macro'] },
    { id: 'deadline', label: '法定期限', kinds: ['deadline'] },
] as const satisfies readonly { id: string; label: string; kinds: readonly CalendarKind[] }[];

export type CalendarFilter = typeof CALENDAR_FILTERS[number]['id'];
export const ALL_FILTERS: CalendarFilter[] = CALENDAR_FILTERS.map(f => f.id);

export const KIND_STYLE: Record<CalendarKind, { label: string; color: string }> = {
    note: { label: '筆記', color: SERIES[6] },
    review: { label: '論點檢討', color: tint(SERIES[6], 65) },
    trade: { label: '交易', color: SERIES[0] },
    dividend: { label: '股利入帳', color: SERIES[2] },
    exdiv: { label: '除息', color: tint(SERIES[2], 60) },
    pay: { label: '股利發放', color: SERIES[2] },
    coupon: { label: '債券配息', color: SERIES[5] },
    earnings: { label: '財報', color: SERIES[3] },
    conference: { label: '法說會', color: SERIES[1] },
    split: { label: '拆股', color: SERIES[4] },
    macro: { label: '總經', color: SERIES[7] },
    deadline: { label: '期限', color: OTHER },
};

const TRADE_LABEL: Record<Transaction['type'], string> = { BUY: '買入', SELL: '賣出', DIVIDEND: '股利', DEPOSIT: '入金', WITHDRAW: '出金' };

export function buildCalendarItems({ notes = [], theses = [], trades = [], received = [], projected = [], announced = [], splits = [], events = [], bondTickers }: {
    notes?: DailyNote[];
    /** Open theses show on their next review date; past reviews on the day they were made */
    theses?: Thesis[];
    /** as recorded (not split-adjusted); DIVIDEND rows come in through `received` */
    trades?: Transaction[];
    received?: DividendPayment[];
    projected?: DividendPayment[];
    /** announced ex-dividend dates for held securities */
    announced?: DividendEvent[];
    splits?: StockSplit[];
    events?: MarketEvent[];
    bondTickers?: ReadonlySet<string>;
}): CalendarItem[] {
    const items: CalendarItem[] = [];
    for (const n of notes) {
        const firstLine = n.content.split('\n').find(l => l.trim())?.trim() ?? '';
        items.push({ id: `note:${n.id}`, date: n.date, kind: 'note', title: firstLine.slice(0, 60) || '（空白筆記）', note: n });
    }
    for (const th of theses) {
        if (th.nextReview && (th.status === 'idea' || th.status === 'watching' || th.status === 'active')) {
            items.push({ id: `review:${th.id}`, date: th.nextReview, kind: 'review', market: th.market, ticker: th.ticker, title: `檢討 ${th.ticker} 的論點`, detail: th.invalidation, thesis: th });
        }
        th.reviews.forEach((r, i) => items.push({ id: `review:${th.id}:${i}`, date: r.date, kind: 'review', market: th.market, ticker: th.ticker, title: `${th.ticker} 論點檢討：${r.verdict}`, ...(r.note ? { detail: r.note } : {}), thesis: th }));
    }
    for (const t of trades) {
        if (t.type === 'DIVIDEND') continue;
        const cash = t.type === 'DEPOSIT' || t.type === 'WITHDRAW' || t.ticker === 'CASH';
        items.push({
            id: `trade:${t.id}`, date: t.date, kind: 'trade', market: t.market, ...(cash ? {} : { ticker: t.ticker }),
            title: cash ? TRADE_LABEL[t.type] : `${TRADE_LABEL[t.type]} ${t.ticker}`, trade: t,
        });
    }
    for (const p of received) {
        if (!p.date) continue;
        items.push({
            id: `received:${p.market}:${p.ticker}:${p.date}:${items.length}`, date: p.date, kind: p.kind === 'coupon' ? 'coupon' : 'dividend',
            market: p.market, ticker: p.ticker, title: `${p.ticker} ${p.kind === 'coupon' ? '利息入帳' : '股利入帳'}`, amountTWD: p.amountTWD,
        });
    }
    for (const p of projected) {
        if (!p.date) continue;
        const coupon = p.kind === 'coupon';
        items.push({
            id: `projected:${p.market}:${p.ticker}:${p.date}`, date: p.date, kind: coupon ? 'coupon' : 'pay', market: p.market, ticker: p.ticker,
            title: `${p.ticker} ${coupon ? '債券配息' : p.status === 'estimated' ? '預估股利' : '股利發放'}`,
            amountTWD: p.amountTWD, estimated: p.status === 'estimated',
            ...(p.exDate ? { detail: `除息日 ${p.exDate}` } : {}),
        });
    }
    for (const e of announced) {
        if (e.kind === 'coupon' || bondTickers?.has(e.ticker)) continue;
        items.push({
            id: `exdiv:${e.market}:${e.ticker}:${e.exDate}`, date: e.exDate, kind: 'exdiv', market: e.market, ticker: e.ticker,
            title: `${e.ticker} 除息`, detail: e.cashPerShare ? `每股 ${e.cashPerShare}${e.payDate ? `，${e.payDate} 發放` : ''}` : '金額待公告',
        });
    }
    for (const s of splits) {
        items.push({ id: `split:${s.id}`, date: s.date, kind: 'split', market: s.market, ticker: s.ticker, title: `${s.ticker} 股票分割 ${formatRatio(s.ratio)}`, detail: s.note || undefined });
    }
    for (const e of events) {
        items.push({ id: e.id, date: e.date, ...(e.time ? { time: e.time } : {}), kind: e.kind, ...(e.market ? { market: e.market } : {}), ...(e.ticker ? { ticker: e.ticker } : {}), title: e.title, ...(e.detail ? { detail: e.detail } : {}) });
    }
    // de-duplicate (a recorded split may also come from the Nasdaq calendar)
    const seen = new Set<string>();
    const unique = items.filter(i => {
        const key = i.kind === 'split' ? `split:${i.ticker}:${i.date}` : i.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    return unique.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title));
}

export function filterItems(items: CalendarItem[], filters: ReadonlySet<CalendarFilter>): CalendarItem[] {
    const kinds = new Set<CalendarKind>(CALENDAR_FILTERS.filter(f => filters.has(f.id)).flatMap(f => f.kinds as readonly CalendarKind[]));
    return items.filter(i => kinds.has(i.kind));
}

/** Items grouped by date. */
export function byDate(items: CalendarItem[]): Map<string, CalendarItem[]> {
    const out = new Map<string, CalendarItem[]>();
    for (const i of items) {
        const list = out.get(i.date);
        if (list) list.push(i); else out.set(i.date, [i]);
    }
    return out;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 6-week grid (Sunday first) covering `month` (YYYY-MM). */
export function monthGrid(month: string): string[] {
    const first = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1, 1));
    const start = first.getTime() - first.getUTCDay() * 86400000;
    return Array.from({ length: 42 }, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));
}
export const shiftMonth = (month: string, n: number) => {
    const d = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + n, 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
