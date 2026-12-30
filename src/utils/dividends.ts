import type { Market, StockSplit, Transaction } from '../types';
import { splitFactor } from './splits';

// ------------------------------------------------------------
// Ex-dividend events and the "record this dividend?" inbox.
// Sources (fetched in services/api.ts):
//   TW listed → TWSE TWT49U 除權除息計算結果表 (date range, whole market)
//   TW OTC    → TPEx exDailyQ (date range, whole market, has 現金股利)
//   US        → Nasdaq.com /api/quote/X/dividends
//   JP has no free source; JP dividends are recorded by hand.
// Pure parsing and matching, so it can be tested without the network.
// ------------------------------------------------------------

export interface DividendEvent {
    market: Market;
    ticker: string;
    exDate: string;          // YYYY-MM-DD
    payDate?: string;        // known for US (Nasdaq)
    /** Cash per share in the market currency; null = not published in the
     *  summary table (TWSE 權息 rows need the per-stock detail) */
    cashPerShare: number | null;
    /** A scheduled bond coupon (utils/bonds.ts) rather than a stock ex-dividend */
    kind?: 'coupon';
}

export interface PendingDividend extends DividendEvent {
    id: string;              // "<market>:<ticker>:<exDate>"
    /** Shares held at the close before the ex-date */
    shares: number;
    /** Suggested trade date: the pay date when known, else the ex-date */
    date: string;
    /** Suggested withholding / supplementary premium, market currency */
    tax: number;
}

const rocToISO = (s: string): string | null => {
    // "115年10月01日" / "115/10/01"
    const m = s.match(/(\d{2,3})\D(\d{1,2})\D(\d{1,2})/);
    if (!m) return null;
    return `${Number(m[1]) + 1911}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
};
const usToISO = (s: string | undefined): string | undefined => {
    const m = s?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return m ? `${m[3]}-${m[1]}-${m[2]}` : undefined;
};
const num = (s: unknown): number | null => {
    const n = parseFloat(String(s ?? '').replace(/[$,\s]/g, ''));
    return Number.isFinite(n) ? n : null;
};

/** TWSE TWT49U: [date, code, name, close, ref, 權值+息值, 權/息, …]. 息 rows carry the cash
 *  dividend directly; 權息 rows mix stock and cash, so their cash comes from the detail. */
export function parseTwseExRights(json: unknown): DividendEvent[] {
    const data = (json as { stat?: string; data?: unknown[][] } | null)?.data;
    if (!Array.isArray(data)) return [];
    const out: DividendEvent[] = [];
    for (const row of data) {
        const exDate = rocToISO(String(row[0] ?? ''));
        const ticker = String(row[1] ?? '').trim();
        const kind = String(row[6] ?? '').trim();
        if (!exDate || !ticker || (kind !== '息' && kind !== '權息')) continue;
        const cash = kind === '息' ? num(row[5]) : null;
        if (cash !== null && cash <= 0) continue;
        out.push({ market: 'TW', ticker, exDate, cashPerShare: cash });
    }
    return out;
}

/** TWSE TWT49UDetail: "(每股配發現金股利)除息" = "5 元／股". */
export function parseTwseExRightDetail(json: unknown): number | null {
    const j = json as { fields?: string[]; data?: unknown[][] } | null;
    const col = j?.fields?.findIndex(f => f.includes('現金股利')) ?? -1;
    const cell = col >= 0 ? j?.data?.[0]?.[col] : undefined;
    const cash = num(String(cell ?? '').replace(/元.*$/, ''));
    return cash !== null && cash > 0 ? cash : null;
}

/** TPEx exDailyQ: tables[0].data rows, 除權息日期 [0], 代號 [1], 權/息 [8], 現金股利 [13]. */
export function parseTpexExRights(json: unknown): DividendEvent[] {
    const table = (json as { tables?: { fields?: string[]; data?: unknown[][] }[] } | null)?.tables?.[0];
    if (!table || !Array.isArray(table.data)) return [];
    const cashCol = table.fields?.indexOf('現金股利') ?? -1;
    const out: DividendEvent[] = [];
    for (const row of table.data) {
        const exDate = rocToISO(String(row[0] ?? ''));
        const ticker = String(row[1] ?? '').trim();
        const cash = num(row[cashCol >= 0 ? cashCol : 13]);
        if (!exDate || !ticker || cash === null || cash <= 0) continue;
        out.push({ market: 'TW', ticker, exDate, cashPerShare: cash });
    }
    return out;
}

/** Nasdaq dividends: rows of { exOrEffDate, type, amount: "$0.27", paymentDate }. */
export function parseNasdaqDividends(json: unknown, ticker: string): DividendEvent[] | null {
    const rows = (json as { data?: { dividends?: { rows?: Record<string, string>[] | null } } | null } | null)?.data?.dividends?.rows;
    if (!Array.isArray(rows)) return null;
    const out: DividendEvent[] = [];
    for (const r of rows) {
        if (r.type && r.type !== 'Cash') continue;
        const exDate = usToISO(r.exOrEffDate);
        const cash = num(r.amount);
        if (!exDate || cash === null || cash <= 0) continue;
        out.push({ market: 'US', ticker, exDate, payDate: usToISO(r.paymentDate), cashPerShare: cash });
    }
    return out;
}

const keyOf = (market: Market, ticker: string) => `${market}:${ticker.trim().toUpperCase()}`;
export const dividendId = (e: Pick<DividendEvent, 'market' | 'ticker' | 'exDate'>) => `${keyOf(e.market, e.ticker)}:${e.exDate}`;

const addDays = (iso: string, days: number) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
};

/** Shares held at the close before `exDate`, in that day's shares (splits up to it applied). */
export function sharesBefore(trades: Transaction[], splits: StockSplit[], market: Market, ticker: string, exDate: string): number {
    const key = keyOf(market, ticker);
    const upToEx = splits.filter(s => s.date <= exDate);
    let shares = 0;
    for (const t of trades) {
        if (keyOf(t.market, t.ticker) !== key || t.date >= exDate) continue;
        const q = t.quantity * splitFactor(upToEx, t.market, t.ticker, t.date);
        if (t.type === 'BUY') shares += q;
        else if (t.type === 'SELL') shares -= q;
    }
    return shares > 1e-9 ? shares : 0;
}

/** Suggested tax: US 30% withholding; TW 2.11% 二代健保 on a single payment ≥ NT$20,000. */
export function suggestedTax(market: Market, gross: number): number {
    if (market === 'US') return Math.round(gross * 0.3 * 100) / 100;
    if (market === 'TW') return gross >= 20000 ? Math.round(gross * 0.0211) : 0;
    return 0;
}

/**
 * Ex-dividend events that have passed, hit a position, and aren't recorded
 * or dismissed. A DIVIDEND trade counts as recording the event when it is
 * dated from 10 days before its ex-date up to the next ex-date of the same
 * security (or 120 days), and each trade covers one event at most.
 */
export function pendingDividends({ events, trades, splits, dismissed, today, lookbackDays = 60 }: {
    events: DividendEvent[];
    trades: Transaction[];
    splits: StockSplit[];
    dismissed: Record<string, number>;
    today: string;
    lookbackDays?: number;
}): PendingDividend[] {
    const earliest = addDays(today, -lookbackDays);
    const unique = [...new Map(events.map(e => [dividendId(e), e])).values()]
        .sort((a, b) => a.exDate.localeCompare(b.exDate));
    const used = new Set<string>();
    const out: PendingDividend[] = [];

    for (const [i, e] of unique.entries()) {
        const key = keyOf(e.market, e.ticker);
        const next = unique.slice(i + 1).find(n => keyOf(n.market, n.ticker) === key);
        const windowEnd = next ? addDays(next.exDate, -1) : addDays(e.exDate, 120);
        const recorded = trades.find(t => t.type === 'DIVIDEND' && !used.has(t.id) && keyOf(t.market, t.ticker) === key
            && t.date >= addDays(e.exDate, -10) && t.date <= windowEnd);
        if (recorded) {
            used.add(recorded.id);
            continue;
        }
        if (e.exDate > today || e.exDate < earliest || dismissed[dividendId(e)]) continue;
        const shares = sharesBefore(trades, splits, e.market, e.ticker, e.exDate);
        if (shares <= 0) continue;
        const gross = (e.cashPerShare ?? 0) * shares;
        // Treasury and most corporate coupons are exempt from US withholding for non-residents (W-8BEN)
        const tax = e.kind === 'coupon' ? 0 : suggestedTax(e.market, gross);
        out.push({ ...e, id: dividendId(e), shares, date: e.payDate ?? e.exDate, tax });
    }
    return out;
}

/** "1151103" (TPEx OpenAPI, ROC yyyMMdd without separators) → ISO. */
const rocCompactToISO = (s: string): string | null => {
    const m = s.trim().match(/^(\d{3})(\d{2})(\d{2})$/);
    return m ? `${Number(m[1]) + 1911}-${m[2]}-${m[3]}` : rocToISO(s);
};

/**
 * TWSE TWT48U 除權除息預告表: [date, code, name, 權/息, …, 現金股利 (index 7), …].
 * Cash still to be announced ("待公告") comes back as null; pure stock dividends are skipped.
 */
export function parseTwseExRightPreview(json: unknown): DividendEvent[] {
    const data = (json as { data?: unknown[][] } | null)?.data;
    if (!Array.isArray(data)) return [];
    const out: DividendEvent[] = [];
    for (const row of data) {
        const exDate = rocToISO(String(row[0] ?? ''));
        const ticker = String(row[1] ?? '').trim();
        const kind = String(row[3] ?? '').trim();
        if (!exDate || !ticker || !kind.includes('息')) continue;
        const raw = String(row[7] ?? '');
        const cash = /待公告/.test(raw) ? null : num(raw.replace(/<[^>]*>/g, ''));
        out.push({ market: 'TW', ticker, exDate, cashPerShare: cash !== null && cash > 0 ? cash : null });
    }
    return out;
}

/** TPEx OpenAPI tpex_exright_prepost (上櫃除權除息預告): rows of { ExRrightsExDividendDate, SecuritiesCompanyCode, ExRrightsExDividend, CashDividend }. */
export function parseTpexExRightPreview(json: unknown): DividendEvent[] {
    if (!Array.isArray(json)) return [];
    const out: DividendEvent[] = [];
    for (const r of json as Record<string, unknown>[]) {
        const exDate = rocCompactToISO(String(r.ExRrightsExDividendDate ?? ''));
        const ticker = String(r.SecuritiesCompanyCode ?? '').trim();
        if (!exDate || !ticker || !String(r.ExRrightsExDividend ?? '').includes('息')) continue;
        const cash = num(r.CashDividend);
        out.push({ market: 'TW', ticker, exDate, cashPerShare: cash !== null && cash > 0 ? cash : null });
    }
    return out;
}
