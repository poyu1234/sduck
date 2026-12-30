// ------------------------------------------------------------
// MCP tool implementations over the SQLite store. Plain functions of
// (db, args) → JSON-able result so they can be unit-tested; index.ts
// only declares schemas and wires them to the MCP server.
//
// Numbers use the app's own engine (computePortfolio etc.), so what
// Claude reports matches what the web app shows.
// ------------------------------------------------------------

import type { DatabaseSync } from 'node:sqlite';
import type { Bond, Market, Settlement, StockSplit, Transaction, TransactionType } from '../../src/types';
import { bondsByTicker, summarizeBonds, type BondRow } from '../../src/utils/bonds';
import { defaultSettlementAccount, isCashOrBankAccount, ledgerCashByCurrency, settlementCandidates, settlementCurrency } from '../../src/utils/ledgerTrades';
import { adjustForSplits, formatRatio } from '../../src/utils/splits';
import { SETTING_DEFAULTS, type StoredSettings } from '../../src/types/data';
import { buildInvestmentFlows } from '../../src/utils/portfolio';
import { calculatePeriodStats } from '../../src/utils/analytics';
import { calculateXIRR } from '../../src/utils/finance';
import { isPlausibleFxRate } from '../../src/utils/fx';
import { generateId } from '../../src/utils/id';
import { findDuplicates } from '../../src/utils/duplicates';
import { matchStatement } from '../../src/utils/statementMatch';
import { applyDelta, cashDelta, mergeDeltas, type CashDeltas, type CashKey } from '../../src/utils/cashEffect';
import { localISODate } from '../../src/utils/format';
import { applyBatch, getRev, readSetting, readSnapshot, ValidationError } from '../db/store';
import { pct, portfolioOf, quotesAsOf, round, settingsOf } from './context';
import { checkBuy, preTradeContext } from './strategyTools';
import type { PreTradeFinding } from '../../src/utils/preTradeCheck';

// ---------------- read tools ----------------

export function portfolioSummary(db: DatabaseSync) {
    const { snapshot, settings, fx, summary } = portfolioOf(db);
    const xirr = calculateXIRR(buildInvestmentFlows(snapshot.trades, fx, summary.totalMarketValueTWD));
    return {
        currency: 'TWD',
        quotesAsOf: quotesAsOf(settings),
        netWorth: round(summary.totalNetWorthTWD),
        holdingsMarketValue: round(summary.totalMarketValueTWD),
        cash: { totalTWD: round(summary.totalCashInTWD), byCurrency: summary.cashByCurrency },
        holdingsCost: round(summary.totalCostTWD),
        unrealizedPL: round(summary.totalUnrealizedPLTWD),
        unrealizedFxPart: round(summary.unrealizedFxPLTWD),
        realizedPL: round(summary.totalRealizedPLTWD),
        realizedFxPart: round(summary.realizedFxPLTWD),
        dividends: round(summary.totalDividendsTWD),
        // Left in USD/JPY accounts by foreign-settled sells/dividends; FX P&L unrealized until converted
        foreignSettledCash: {
            USD: { amount: round(summary.foreignCash.USD.amount), carriedTWD: round(summary.foreignCash.USD.costTWD) },
            JPY: { amount: round(summary.foreignCash.JPY.amount, 0), carriedTWD: round(summary.foreignCash.JPY.costTWD) },
            unrealizedFxPL: round(summary.foreignCashFxPLTWD),
        },
        totalPL: round(summary.totalPLTWD),
        totalFxPart: round(summary.totalFxPLTWD),
        investmentXirrPercent: xirr === null ? null : pct(xirr),
        fxRates: { USD: fx.USD, JPY: fx.JPY },
        currencyExposurePercent: Object.fromEntries(
            Object.entries(summary.currencyExposure).map(([cur, v]) => [cur, summary.totalNetWorthTWD > 0 ? pct(v / summary.totalNetWorthTWD) : 0])
        ),
        concentration: {
            top1Percent: pct(summary.concentration.top1),
            top5Percent: pct(summary.concentration.top5),
            effectiveN: round(summary.concentration.effectiveN, 1),
        },
        holdingsCount: summary.holdings.length,
        tradesWithSuspectFxRate: summary.fxSuspectCount,
    };
}

/** Terms and numbers of one bond held, for tool output. */
const bondFacts = (r: BondRow) => ({
    name: r.bond.name,
    couponRatePercent: pct(r.bond.couponRate),
    couponsPerYear: r.bond.frequency,
    maturity: r.bond.maturity,
    dayCount: r.bond.dayCount,
    faceValue: r.face,
    yearsToMaturity: round(r.years, 2),
    ytmAtPricePercent: r.ytmAtPrice === null ? null : pct(r.ytmAtPrice),
    ytmAtAverageCostPercent: r.ytmAtCost === null ? null : pct(r.ytmAtCost),
    modifiedDuration: r.modifiedDuration === null ? null : round(r.modifiedDuration, 2),
    accruedInterestToday: round(r.accrued),
    nextCoupon: r.nextCoupon,
    matured: r.matured,
});

export function listHoldings(db: DatabaseSync, { market }: { market?: Market } = {}) {
    const { settings, summary, snapshot } = portfolioOf(db);
    const bondRows = new Map(summarizeBonds(snapshot.bonds, summary.holdings, localISODate()).rows.map(r => [r.bond.ticker, r]));
    return {
        quotesAsOf: quotesAsOf(settings),
        ...(bondRows.size > 0 ? { bondNote: 'Rows with a "bond" field are individual bonds: quantity is the face value and prices are per 1 of face (0.985 = 98.5%); their price is entered by hand, not quoted.' } : {}),
        holdings: summary.holdings
            .filter(h => !market || h.market === market)
            .sort((a, b) => b.marketValueTWD - a.marketValueTWD)
            .map(h => ({
                market: h.market,
                ticker: h.ticker,
                quantity: h.quantity,
                averageCostNative: round(h.averageCost, 4),
                priceNative: h.currentPrice,
                priceMissing: h.priceMissing ?? false,
                marketValueTWD: round(h.marketValueTWD),
                weightPercent: pct(h.weight),
                costTWD: round(h.totalCostTWD),
                unrealizedPLTWD: round(h.unrealizedPLTWD),
                unrealizedPLPercent: round(h.unrealizedPLPercent),
                pricePartTWD: round(h.pricePLTWD),
                fxPartTWD: round(h.fxPLTWD),
                ...(bondRows.has(h.ticker) ? { bond: bondFacts(bondRows.get(h.ticker)!) } : {}),
            })),
    };
}

/** Bond terms, and for bonds held: yields, duration and the next year of cash flows. */
export function listBonds(db: DatabaseSync) {
    const { snapshot, summary } = portfolioOf(db);
    const s = summarizeBonds(snapshot.bonds, summary.holdings, localISODate());
    const held = new Set(s.rows.map(r => r.bond.ticker));
    return {
        units: 'faceValue in the bond currency; prices per 1 of face; coupon amounts in the bond currency',
        held: s.rows.map(r => ({ market: r.bond.market, ticker: r.bond.ticker, ...bondFacts(r) })),
        portfolio: {
            ytmPercent: s.ytm === null ? null : pct(s.ytm),
            modifiedDuration: s.modifiedDuration === null ? null : round(s.modifiedDuration, 2),
            couponsNext12Months: Object.fromEntries(Object.entries(s.nextYearCoupons).map(([c, v]) => [c, round(v)])),
        },
        cashFlowsNext12Months: s.cashFlows.map(f => ({ ...f, coupon: round(f.coupon), principal: round(f.principal) })),
        notHeld: snapshot.bonds.filter(b => !held.has(b.ticker)),
    };
}

/** Record or update a bond's terms (one row per market:ticker). */
export function saveBond(db: DatabaseSync, input: {
    market: Market; ticker: string; name?: string; couponRatePercent: number; couponsPerYear: Bond['frequency'];
    maturity: string; dayCount?: Bond['dayCount']; note?: string;
}) {
    const ticker = input.ticker.trim().toUpperCase();
    const old = readSnapshot(db).bonds.find(b => b.market === input.market && b.ticker === ticker);
    const bond: Bond = {
        id: `${input.market}:${ticker}`,
        market: input.market,
        ticker,
        name: input.name ?? old?.name ?? '',
        couponRate: input.couponsPerYear === 0 ? 0 : input.couponRatePercent / 100,
        frequency: input.couponsPerYear,
        maturity: input.maturity,
        dayCount: input.dayCount ?? old?.dayCount ?? 'ACT/ACT',
        note: input.note ?? old?.note ?? '',
        createdAt: old?.createdAt ?? Date.now(),
    };
    const { rev } = applyBatch(db, { baseRev: getRev(db), bonds: { upsert: [bond] } });
    return { before: old ?? null, saved: bond, rev };
}

export interface TradeFilter {
    ticker?: string;
    market?: Market;
    type?: TransactionType;
    from?: string;
    to?: string;
    limit?: number;
}

export function listTrades(db: DatabaseSync, f: TradeFilter = {}) {
    const ticker = f.ticker?.trim().toUpperCase();
    const all = readSnapshot(db).trades
        .filter(t => (!ticker || t.ticker === ticker) && (!f.market || t.market === f.market) && (!f.type || t.type === f.type)
            && (!f.from || t.date >= f.from) && (!f.to || t.date <= f.to))
        .sort((a, b) => (a.date !== b.date ? b.date.localeCompare(a.date) : b.createdAt - a.createdAt));
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 500);
    return { total: all.length, returned: Math.min(limit, all.length), trades: all.slice(0, limit) };
}

export function realizedPL(db: DatabaseSync, { from, to }: { from: string; to: string }) {
    const { snapshot, fx, summary } = portfolioOf(db);
    const stats = calculatePeriodStats(snapshot.trades, summary.realizedEvents, fx, from, to);
    return {
        from, to, currency: 'TWD',
        realizedPL: round(stats.realizedPL),
        realizedFxPart: round(stats.realizedFxPL),
        dividendsNet: round(stats.dividends),
        sells: summary.realizedEvents
            .filter(e => e.date >= from && e.date <= to)
            .map(e => ({
                date: e.date, market: e.market, ticker: e.ticker, quantity: e.quantity, plTWD: round(e.plTWD), fxPartTWD: round(e.fxPLTWD),
                ...(e.fxDeferredTWD ? { fxKeptInForeignCashTWD: round(e.fxDeferredTWD) } : {}),
            })),
    };
}

export function listNotes(db: DatabaseSync, { from, to, query, limit }: { from?: string; to?: string; query?: string; limit?: number } = {}) {
    const q = query?.trim().toLowerCase();
    const notes = readSnapshot(db).journalNotes
        .filter(n => (!from || n.date >= from) && (!to || n.date <= to) && (!q || n.content.toLowerCase().includes(q)))
        .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt);
    return { total: notes.length, notes: notes.slice(0, Math.min(Math.max(limit ?? 30, 1), 200)) };
}

// ---------------- write tools ----------------

export interface TradeInput {
    date: string;
    type: TransactionType;
    market: Market;
    ticker: string;
    price: number;
    quantity: number;
    fee?: number;
    tax?: number;
    exchangeRate?: number;
    note?: string;
    settlement?: Settlement;
    accruedInterest?: number;
    /** 生活記帳 account name or id the cash went out of / into */
    settlementAccount?: string;
}

/** Settings changes that apply cash deltas to the current balances (or sync from ledger cash/bank accounts when present). */
function cashSettings(db: DatabaseSync, deltas: CashDeltas, afterTrades?: Transaction[]): Partial<Record<CashKey, number>> {
    if (afterTrades) {
        const snapshot = readSnapshot(db);
        const s = { ...SETTING_DEFAULTS, ...snapshot.settings };
        const ledgerCash = ledgerCashByCurrency({
            accounts: snapshot.ledgerAccounts,
            entries: snapshot.ledgerEntries,
            trades: afterTrades,
            fx: { USD: s.fx_usd, JPY: s.fx_jpy },
        });
        if (ledgerCash) {
            return {
                cash_twd: ledgerCash.TWD,
                cash_usd: ledgerCash.USD,
                cash_jpy: ledgerCash.JPY,
            };
        }
    }
    const out: Partial<Record<CashKey, number>> = {};
    for (const [key, delta] of Object.entries(deltas) as [CashKey, number][]) out[key] = applyDelta(readSetting(db, key), delta);
    return out;
}

const MARKET_CURRENCY: Record<Market, string> = { TW: 'TWD', US: 'USD', JP: 'JPY' };
/** How recent a foreign trade must be to default to the stored current FX rate. */
const FX_DEFAULT_MAX_AGE_DAYS = 3;

function resolveExchangeRate(input: Pick<TradeInput, 'market' | 'date' | 'exchangeRate'>, settings: StoredSettings, today: string): number {
    if (input.market === 'TW') return 1;
    if (input.exchangeRate !== undefined) {
        if (!isPlausibleFxRate(input.market, input.exchangeRate)) {
            throw new ValidationError(`exchangeRate ${input.exchangeRate} is not a plausible TWD per ${MARKET_CURRENCY[input.market]} rate`);
        }
        return input.exchangeRate;
    }
    const ageDays = (Date.parse(today) - Date.parse(input.date)) / 86_400_000;
    if (ageDays > FX_DEFAULT_MAX_AGE_DAYS) {
        throw new ValidationError(
            `exchangeRate is required for a ${input.market} trade dated ${input.date}: give the trade-date TWD per ${MARKET_CURRENCY[input.market]} rate (P&L in TWD depends on it)`
        );
    }
    return input.market === 'US' ? settings.fx_usd : settings.fx_jpy;
}

function checkTradeNumbers(t: Pick<Transaction, 'price' | 'quantity' | 'fee' | 'tax' | 'ticker'>) {
    if (!t.ticker) throw new ValidationError('ticker must not be empty');
    if (!(t.price > 0)) throw new ValidationError('price must be > 0');
    if (!(t.quantity > 0)) throw new ValidationError('quantity must be > 0');
    if (t.fee < 0 || t.tax < 0) throw new ValidationError('fee and tax must be >= 0');
}

const keyOf = (t: Pick<Transaction, 'market' | 'ticker'>) => `${t.market}:${t.ticker}`;

/** A ledger account by name or id that can settle this trade (right currency, not a card or investment account). */
function resolveSettlementAccount(db: DatabaseSync, ref: string, t: Pick<Transaction, 'market' | 'settlement'>): string {
    const accounts = readSnapshot(db).ledgerAccounts;
    const account = accounts.find(a => a.id === ref || a.name === ref);
    if (!account) throw new ValidationError(`settlementAccount: no ledger account named ${ref} (see ledger_accounts)`);
    const currency = settlementCurrency(t);
    if (!settlementCandidates(accounts, currency).some(a => a.id === account.id)) {
        throw new ValidationError(`settlementAccount ${account.name} can't settle a ${currency} trade (needs an active ${currency} cash / bank / e-wallet / other account)`);
    }
    return account.id;
}

/** Bond trades are in face value at a price per 1 of face; accrued interest belongs to bond buys/sells only. */
function checkBondTrade(bonds: Map<string, Bond>, t: Transaction) {
    const bond = bonds.get(t.ticker);
    if (!bond) {
        if (t.accruedInterest) throw new ValidationError(`accruedInterest is only for bonds; record the terms of ${t.ticker} with save_bond first`);
        return;
    }
    if (t.type !== 'DIVIDEND' && t.price > 3) {
        throw new ValidationError(`${t.ticker} is a bond: price is per 1 of face (98.5% → 0.985), got ${t.price}`);
    }
    if (t.type === 'DIVIDEND' && t.price > 0.5) {
        throw new ValidationError(`${t.ticker} is a bond: a coupon's price is the coupon per 1 of face (2.25% → 0.0225), got ${t.price}`);
    }
}

/** Shares of one ticker, in today's shares (after splits), after all buys and sells. */
const netShares = (trades: Transaction[], key: string, splits: StockSplit[]) => adjustForSplits(trades.filter(t => keyOf(t) === key), splits)
    .reduce((q, t) => q + (t.type === 'BUY' ? t.quantity : t.type === 'SELL' ? -t.quantity : 0), 0);

/** A change must not leave any touched ticker with negative shares. */
function assertNoOversell(db: DatabaseSync, before: Transaction[], after: Transaction[], touched: Pick<Transaction, 'market' | 'ticker'>[]) {
    const { splits } = readSnapshot(db);
    for (const key of new Set(touched.map(keyOf))) {
        const net = netShares(after, key, splits);
        if (net < -1e-9) {
            throw new ValidationError(`this would leave ${key} at ${round(net, 4)} shares (currently ${round(netShares(before, key, splits), 4)} held, in post-split shares)`);
        }
    }
}

/** Identical trades (date/type/market/ticker/price/quantity) are rejected
 *  unless `allowDuplicate` says they are genuinely separate fills. */
export function addTrades(
    db: DatabaseSync,
    inputs: TradeInput[],
    today: string = localISODate(),
    { allowDuplicate = false, adjustCash }: { allowDuplicate?: boolean; adjustCash?: boolean } = {}
) {
    if (inputs.length === 0) throw new ValidationError('no trades given');
    const settings = settingsOf(db);
    const { trades: existing, bonds, ledgerAccounts, ledgerEntries } = readSnapshot(db);
    const bondMap = bondsByTicker(bonds);
    const now = Date.now();
    const trades: Transaction[] = [];
    for (let i = 0; i < inputs.length; i++) {
        const input = inputs[i];
        const t: Transaction = {
            id: generateId(),
            date: input.date,
            type: input.type,
            market: input.market,
            ticker: input.ticker.trim().toUpperCase(),
            price: input.price,
            quantity: input.quantity,
            fee: input.fee ?? 0,
            tax: input.tax ?? 0,
            exchangeRate: resolveExchangeRate(input, settings, today),
            note: input.note ?? '',
            createdAt: now + i, // keeps same-day order as given
            // Same defaults as the app's form: the last settlement used, and the auto-cash preference
            ...(input.market !== 'TW' ? { settlement: input.settlement ?? settings.last_settlement } : {}),
            cashApplied: adjustCash ?? settings.auto_cash,
            ...((input.type === 'BUY' || input.type === 'SELL') && input.accruedInterest ? { accruedInterest: input.accruedInterest } : {}),
        };
        if (input.settlementAccount !== undefined) {
            if (input.settlementAccount !== '') t.settlementAccountId = resolveSettlementAccount(db, input.settlementAccount, t);
        } else if (t.cashApplied) {
            const defAcc = defaultSettlementAccount([...existing, ...trades], ledgerAccounts, settlementCurrency(t), ledgerEntries);
            if (defAcc) t.settlementAccountId = defAcc;
        }
        // With ledger cash, a trade moves cash exactly when it has a settlement account (as in the form)
        if (ledgerAccounts.some(isCashOrBankAccount)) t.cashApplied = !!t.settlementAccountId;
        checkTradeNumbers(t);
        checkBondTrade(bondMap, t);
        trades.push(t);
    }
    if (!allowDuplicate) {
        const clashes = trades.flatMap((t, i) => {
            const matches = findDuplicates([...existing, ...trades.slice(0, i)], t);
            return matches.length > 0 ? [`${t.date} ${t.type} ${t.market}:${t.ticker} ${t.price} × ${t.quantity} (existing id: ${matches.map(m => m.id).join(', ')})`] : [];
        });
        if (clashes.length > 0) {
            throw new ValidationError(`already recorded — nothing was added:\n${clashes.join('\n')}\nIf these really are separate trades, ask the user and call again with allowDuplicate: true.`);
        }
    }
    const after = [...existing, ...trades];
    assertNoOversell(db, existing, after, trades);
    // The same pre-trade check as the form, against the portfolio before this batch;
    // the warnings are stored on each BUY (they never block)
    const before = portfolioOf(db);
    const checkCtx = preTradeContext(before.snapshot, before.settings, before.summary);
    const preTradeWarnings: Record<string, PreTradeFinding[]> = {};
    for (const t of trades) {
        const findings = checkBuy(checkCtx, before.summary, new Set(bondMap.keys()), t);
        if (!findings) continue;
        t.preTrade = { warnings: findings.map(w => w.code) };
        if (findings.length > 0) preTradeWarnings[`${t.date} ${t.market}:${t.ticker}`] = findings;
    }
    // Not identical, but perhaps the same trade in other words (settlement date, rounded price, fills)
    const likelyDuplicates = matchStatement(trades, existing).flatMap((m, i) => (m.status === 'likely'
        ? [{ added: trades[i].id, resembles: m.matches.map(x => ({ id: x.id, date: x.date, price: x.price, quantity: x.quantity })) }] : []));
    const cash = cashSettings(db, mergeDeltas(trades.map(t => cashDelta(null, t))), after);
    const { rev } = applyBatch(db, { baseRev: getRev(db), trades: { upsert: trades }, settings: cash });
    return { added: trades, cashAfter: cash, rev, ...(likelyDuplicates.length > 0 ? { likelyDuplicates } : {}), ...(Object.keys(preTradeWarnings).length > 0 ? { preTradeWarnings } : {}) };
}

export function updateTrade(db: DatabaseSync, id: string, changes: Partial<TradeInput>, today: string = localISODate()) {
    const settings = settingsOf(db);
    const snapshot = readSnapshot(db);
    const existing = snapshot.trades;
    const old = existing.find(t => t.id === id);
    if (!old) throw new ValidationError(`no trade with id ${id}`);
    const { settlementAccount, ...fields } = changes;
    const merged: Transaction = { ...old, ...fields, ticker: (changes.ticker ?? old.ticker).trim().toUpperCase() };
    if (settlementAccount !== undefined) {
        if (settlementAccount === '') delete merged.settlementAccountId;
        else merged.settlementAccountId = resolveSettlementAccount(db, settlementAccount, merged);
    } else if (old.settlementAccountId && settlementCurrency(merged) !== settlementCurrency(old)) {
        const nextAcc = defaultSettlementAccount(existing, snapshot.ledgerAccounts, settlementCurrency(merged), snapshot.ledgerEntries);
        if (nextAcc) merged.settlementAccountId = nextAcc;
        else delete merged.settlementAccountId;
    }
    // Keep the stored rate unless the market/date changed or a new rate was given
    const rateInputs = changes.exchangeRate !== undefined || changes.market !== undefined || changes.date !== undefined;
    const updated: Transaction = {
        ...merged,
        exchangeRate: rateInputs ? resolveExchangeRate({ ...merged, exchangeRate: changes.exchangeRate }, settings, today) : old.exchangeRate,
    };
    if ((updated.type !== 'BUY' && updated.type !== 'SELL') || !updated.accruedInterest) delete updated.accruedInterest;
    checkTradeNumbers(updated);
    checkBondTrade(bondsByTicker(snapshot.bonds), updated);
    const after = existing.map(t => (t.id === id ? updated : t));
    assertNoOversell(db, existing, after, [old, updated]);
    const cash = cashSettings(db, cashDelta(old, updated), after);
    const { rev } = applyBatch(db, { baseRev: getRev(db), trades: { upsert: [updated] }, settings: cash });
    return { before: old, after: updated, cashAfter: cash, rev };
}

export function deleteTrade(db: DatabaseSync, id: string) {
    const existing = readSnapshot(db).trades;
    const old = existing.find(t => t.id === id);
    if (!old) throw new ValidationError(`no trade with id ${id}`);
    const after = existing.filter(t => t.id !== id);
    assertNoOversell(db, existing, after, [old]);
    const cash = cashSettings(db, cashDelta(old, null), after);
    const { rev } = applyBatch(db, { baseRev: getRev(db), trades: { delete: [id] }, settings: cash });
    return { deleted: old, cashAfter: cash, rev };
}

export function saveNote(db: DatabaseSync, { id, date, content }: { id?: string; date?: string; content: string }) {
    const notes = readSnapshot(db).journalNotes;
    const now = Date.now();
    const old = id ? notes.find(n => n.id === id) : undefined;
    if (id && !old) throw new ValidationError(`no note with id ${id}`);
    const note = old
        ? { ...old, content, date: date ?? old.date, updatedAt: now }
        : { id: generateId(), date: date ?? localISODate(), content, createdAt: now, updatedAt: now };
    const { rev } = applyBatch(db, { baseRev: getRev(db), journalNotes: { upsert: [note] } });
    return { note, rev };
}

/** Manual cash for one currency. When the ledger has cash / bank accounts, investment cash is
 *  their balance and is read-only here: corrections go on a specific ledger account. */
export function setCash(db: DatabaseSync, { currency, amount }: { currency: 'TWD' | 'USD' | 'JPY'; amount: number }) {
    if (!Number.isFinite(amount) || amount < 0) throw new ValidationError('amount must be >= 0');
    if (readSnapshot(db).ledgerAccounts.some(isCashOrBankAccount)) {
        throw new ValidationError('investment cash comes from the 生活記帳 cash / bank accounts and cannot be set directly: correct the right account with add_ledger_entries (type "adjust", signed amount; see ledger_accounts for balances)');
    }
    const key = `cash_${currency.toLowerCase()}` as 'cash_twd' | 'cash_usd' | 'cash_jpy';
    const before = readSetting(db, key);
    const { rev } = applyBatch(db, { baseRev: getRev(db), settings: { [key]: amount } });
    return { currency, before, after: amount, rev };
}

// ---------------- ad-hoc SQL ----------------

const MAX_SQL_ROWS = 200;

/** Read-only SQL. `readOnlyDb` must be opened with readOnly: true, so even
 *  a statement that slips past the prefix check cannot write. */
export function querySql(readOnlyDb: DatabaseSync, sql: string) {
    const trimmed = sql.trim().replace(/;\s*$/, '');
    if (!/^(select|with|pragma\s+table_info)\b/i.test(trimmed) || trimmed.includes(';')) {
        throw new ValidationError('only a single SELECT / WITH query (or PRAGMA table_info) is allowed');
    }
    const rows = readOnlyDb.prepare(trimmed).all();
    return { rowCount: rows.length, truncated: rows.length > MAX_SQL_ROWS, rows: rows.slice(0, MAX_SQL_ROWS) };
}

// ---------------- stock splits ----------------

export function listSplits(db: DatabaseSync, { ticker }: { ticker?: string } = {}) {
    const t = ticker?.trim().toUpperCase();
    return {
        splits: readSnapshot(db).splits
            .filter(s => !t || s.ticker === t)
            .map(s => ({ ...s, label: formatRatio(s.ratio) })),
    };
}

/** Record a split on its ex-date; earlier trades are then counted in new shares. */
export function addSplit(db: DatabaseSync, input: { market: Market; ticker: string; date: string; ratio: number; note?: string }) {
    const ticker = input.ticker.trim().toUpperCase();
    if (!(input.ratio > 0) || input.ratio === 1) throw new ValidationError('ratio must be > 0 and not 1 (new shares per old share, e.g. 100 for 1→100, 0.1 for 10→1)');
    const snapshot = readSnapshot(db);
    if (snapshot.splits.some(s => s.market === input.market && s.ticker === ticker && s.date === input.date)) {
        throw new ValidationError(`a split of ${input.market}:${ticker} on ${input.date} is already recorded`);
    }
    const split: StockSplit = { id: generateId(), market: input.market, ticker, date: input.date, ratio: input.ratio, note: input.note ?? '', createdAt: Date.now() };
    const { rev } = applyBatch(db, { baseRev: getRev(db), splits: { upsert: [split] } });
    return { added: { ...split, label: formatRatio(split.ratio) }, rev };
}
