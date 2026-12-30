import type { Market, StockSplit, Transaction } from '../types';
import { computePortfolio } from './portfolio';
import { adjustForSplits } from './splits';
import { daysApart, looksLikeSameTrade } from './statementMatch';
import type { HoldingRow } from './statementTable';

// ------------------------------------------------------------
// Broker's 庫存市值表 against the holdings the recorded trades add up to on
// that day (pure). Shares are the check; cost only gets a remark, because
// brokers count fees and cash dividends in their own ways.
// ------------------------------------------------------------

export type HoldingIssue = 'ok' | 'cost' | 'quantity' | 'only_statement' | 'only_app';

export interface HoldingHint {
    kind: 'duplicate' | 'unsettled' | 'split' | 'stock_dividend' | 'missing_buy' | 'missing_sell' | 'other_broker';
    message: string;
    /** Recorded trades worth looking at */
    trades: Transaction[];
}

export interface HoldingCheckRow {
    market: Market;
    ticker: string;
    name: string;
    issue: HoldingIssue;
    statementQuantity: number;
    appQuantity: number;
    /** app − statement */
    difference: number;
    statementCost: number | null;
    appCost: number | null;
    statementValue: number | null;
    hints: HoldingHint[];
}

export interface HoldingCheck {
    rows: HoldingCheckRow[];
    counts: Record<HoldingIssue, number>;
}

const COST_TOLERANCE = 0.02;
const EPSILON = 1e-6;
const keyOf = (market: Market, ticker: string) => `${market}:${ticker.trim().toUpperCase()}`;
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(EPSILON, Math.abs(b) * 1e-6);

/** One line per security: a table lists 現股 and 融資 apart, and two brokers' tables can be checked together. */
export function mergeHoldings(rows: readonly HoldingRow[]): HoldingRow[] {
    const out = new Map<string, HoldingRow>();
    for (const r of rows) {
        const key = keyOf(r.market, r.ticker);
        const seen = out.get(key);
        if (!seen) { out.set(key, { ...r, ticker: r.ticker.trim().toUpperCase() }); continue; }
        const quantity = seen.quantity + r.quantity;
        out.set(key, {
            ...seen,
            quantity,
            avgCost: seen.avgCost !== null && r.avgCost !== null ? (seen.avgCost * seen.quantity + r.avgCost * r.quantity) / quantity : null,
            marketValue: seen.marketValue !== null && r.marketValue !== null ? seen.marketValue + r.marketValue : null,
            price: seen.price ?? r.price,
        });
    }
    return [...out.values()];
}

export function checkHoldings({ statement, trades, splits, asOf, markets, exclude = new Set() }: {
    statement: readonly HoldingRow[];
    /** As recorded (not restated for splits) */
    trades: readonly Transaction[];
    splits: readonly StockSplit[];
    /** The table's date */
    asOf: string;
    /** Markets the table covers; app holdings elsewhere aren't expected on it */
    markets: readonly Market[];
    /** Bond tickers: their quantity is a face value */
    exclude?: ReadonlySet<string>;
}): HoldingCheck {
    // In that day's shares: later splits hadn't happened yet
    const past = adjustForSplits(trades.filter(t => t.date <= asOf && !exclude.has(t.ticker)), splits.filter(s => s.date <= asOf));
    const { holdings } = computePortfolio({ transactions: past, prices: {}, fx: { USD: 1, JPY: 1 }, cash: { TWD: 0, USD: 0, JPY: 0 } });
    const app = new Map(holdings.filter(h => markets.includes(h.market)).map(h => [keyOf(h.market, h.ticker), h]));
    const rows: HoldingCheckRow[] = [];

    for (const s of mergeHoldings(statement)) {
        const key = keyOf(s.market, s.ticker);
        const h = app.get(key);
        app.delete(key);
        const appQuantity = h?.quantity ?? 0;
        const same = near(appQuantity, s.quantity);
        const costOff = same && s.avgCost !== null && s.avgCost > 0 && !!h && Math.abs(h.averageCost - s.avgCost) > s.avgCost * COST_TOLERANCE;
        rows.push({
            market: s.market, ticker: s.ticker, name: s.name,
            issue: !h ? 'only_statement' : !same ? 'quantity' : costOff ? 'cost' : 'ok',
            statementQuantity: s.quantity, appQuantity, difference: appQuantity - s.quantity,
            statementCost: s.avgCost, appCost: h?.averageCost ?? null, statementValue: s.marketValue,
            hints: same ? [] : hintsFor(s.quantity, appQuantity, past.filter(t => keyOf(t.market, t.ticker) === key), asOf),
        });
    }
    for (const [key, h] of app) {
        rows.push({
            market: h.market, ticker: h.ticker, name: '', issue: 'only_app',
            statementQuantity: 0, appQuantity: h.quantity, difference: h.quantity,
            statementCost: null, appCost: h.averageCost, statementValue: null,
            hints: [...hintsFor(0, h.quantity, past.filter(t => keyOf(t.market, t.ticker) === key), asOf),
                { kind: 'other_broker', message: '如果這檔放在另一家券商，把那家的庫存表也加進來一起對。', trades: [] }],
        });
    }
    const rank: Record<HoldingIssue, number> = { quantity: 0, only_statement: 1, only_app: 2, cost: 3, ok: 4 };
    rows.sort((a, b) => rank[a.issue] - rank[b.issue]);
    const counts: Record<HoldingIssue, number> = { ok: 0, cost: 0, quantity: 0, only_statement: 0, only_app: 0 };
    rows.forEach(r => { counts[r.issue]++; });
    return { rows, counts };
}

/** What usually explains a difference in shares, most likely first. */
function hintsFor(statement: number, app: number, trades: Transaction[], asOf: string): HoldingHint[] {
    const difference = app - statement;
    const size = Math.abs(difference);
    const hints: HoldingHint[] = [];
    // Too many shares: a buy too many or a sell too few. Too few: the reverse.
    const extra = trades.filter(t => t.type === (difference > 0 ? 'BUY' : 'SELL') && near(t.quantity, size));
    const twin = extra.flatMap(t => { const other = trades.find(o => o.id !== t.id && looksLikeSameTrade(o, t)); return other ? [[other, t]] : []; })[0];
    if (twin) hints.push({ kind: 'duplicate', message: '這兩筆很像同一筆交易記了兩次，刪掉一筆股數就會一致。', trades: twin });
    const fresh = extra.find(t => daysApart(t.date, asOf) <= 3 && !twin);
    if (fresh) hints.push({ kind: 'unsettled', message: '這筆剛成交，庫存表可能要到交割後才更新。', trades: [fresh] });
    if (statement > 0 && app > 0) {
        const ratio = statement / app;
        const whole = ratio > 1 ? ratio : 1 / ratio;
        if (whole >= 1.99 && near(whole, Math.round(whole))) hints.push({ kind: 'split', message: `股數剛好差 ${Math.round(whole)} 倍，可能有${ratio > 1 ? '股票分割' : '股票合併'}還沒記錄（資料與設定 → 資料修復 → 股票分割）。`, trades: [] });
        else if (ratio > 1 && ratio <= 1.35 && !twin) hints.push({ kind: 'stock_dividend', message: `券商多了 ${((ratio - 1) * 100).toFixed(2)}%，可能是配股還沒記錄（資料與設定 → 資料修復 → 股票分割，比例填 ${Number(ratio.toFixed(6))}）。`, trades: [] });
    }
    if (!twin && !fresh && !hints.some(h => h.kind === 'split')) hints.push(difference > 0
        ? { kind: 'missing_sell', message: '可能漏記了賣出，或買入多記了。', trades: extra.slice(0, 3) }
        : { kind: 'missing_buy', message: '可能漏記了買入，或賣出多記了。', trades: extra.slice(0, 3) });
    return hints;
}
