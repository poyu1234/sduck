import type { Market, Transaction } from '../types';
import type { LedgerAccount, LedgerCurrency, LedgerEntry } from '../types/ledger';
import { accountBalances, type FxRates } from './ledger';

// ------------------------------------------------------------
// The stock side as seen by the 生活記帳 ledger (pure).
//
// The stock database owns investments. A trade recorded with a
// settlement account shows up in the ledger as cash moving between that
// account and the stock side (a buy leaves it, a sell or dividend comes
// in) — derived on the fly, never stored, so editing or deleting the trade
// in the stock mode is reflected at once. Ledger entries that are about
// investments (on a market-linked investment account, or iCost's "stock"
// subcategory) still move balances but are not living income or spending.
// ------------------------------------------------------------

/** Virtual account for a market's holdings when no ledger account is linked to it. */
export const stockAccountId = (market: Market) => `stock:${market}`;
export const isStockAccountId = (id: string | undefined) => !!id && id.startsWith('stock:');
export const STOCK_ACCOUNT_LABEL: Record<Market, string> = { TW: '台股（投資模式）', US: '美股（投資模式）', JP: '日股（投資模式）' };

/** Currency the cash of a trade moved in: TWD unless it was settled from a foreign account. */
export const settlementCurrency = (t: Pick<Transaction, 'market' | 'settlement'>): LedgerCurrency =>
    t.market === 'TW' || t.settlement !== 'FOREIGN' ? 'TWD' : t.market === 'JP' ? 'JPY' : 'USD';

/** Accounts a trade in this currency can be settled from (no cards, no investment accounts). */
export const settlementCandidates = (accounts: readonly LedgerAccount[], currency: LedgerCurrency) =>
    accounts.filter(a => !a.archived && a.currency === currency && a.type !== 'credit_card' && a.type !== 'investment');

/** The settlement account used by the latest trade in this currency, else the latest investment transfer in the ledger, else the first bank/cash account. */
export function defaultSettlementAccount(
    trades: readonly Transaction[],
    accounts: readonly LedgerAccount[],
    currency: LedgerCurrency,
    entries?: readonly LedgerEntry[],
): string | undefined {
    const candidates = settlementCandidates(accounts, currency);
    if (candidates.length === 0) return undefined;
    const ok = new Set(candidates.map(a => a.id));
    let best: Transaction | undefined;
    for (const t of trades) {
        if (!t.settlementAccountId || !ok.has(t.settlementAccountId) || settlementCurrency(t) !== currency) continue;
        if (!best || t.date > best.date || (t.date === best.date && t.createdAt > best.createdAt)) best = t;
    }
    if (best?.settlementAccountId) return best.settlementAccountId;
    if (entries && entries.length > 0) {
        const linked = linkedInvestmentIds(accounts);
        let bestTime = '';
        let bestAccount: string | undefined;
        for (const e of entries) {
            if (!isInvestmentFlow(e, linked)) continue;
            const id = e.accountId && ok.has(e.accountId) ? e.accountId : e.toAccountId && ok.has(e.toAccountId) ? e.toAccountId : undefined;
            if (id && e.time >= bestTime) {
                bestTime = e.time;
                bestAccount = id;
            }
        }
        if (bestAccount) return bestAccount;
    }
    return candidates.find(a => a.type === 'bank')?.id ?? candidates.find(a => a.type === 'cash')?.id ?? candidates[0]?.id;
}

/** Unarchived cash and bank accounts — the source of truth for investment-mode cash when the ledger is in use. */
export const isCashOrBankAccount = (a: LedgerAccount) => !a.archived && (a.type === 'cash' || a.type === 'bank');

/** Sum of unarchived cash + bank account balances per currency, or null when the ledger has none. */
export function cashFromBalances(accounts: readonly LedgerAccount[], balances: ReadonlyMap<string, number>): Record<LedgerCurrency, number> | null {
    const cashAccounts = accounts.filter(isCashOrBankAccount);
    if (cashAccounts.length === 0) return null;
    const out: Record<LedgerCurrency, number> = { TWD: 0, USD: 0, JPY: 0 };
    for (const a of cashAccounts) {
        out[a.currency] = Math.round((out[a.currency] + (balances.get(a.id) ?? 0)) * 100) / 100;
    }
    return out;
}

/** Investment-mode cash per currency computed from the ledger's cash + bank accounts (including settled stock trades). */
export function ledgerCashByCurrency({ accounts, entries, trades, fx }: {
    accounts: readonly LedgerAccount[];
    entries: readonly LedgerEntry[];
    trades: readonly Transaction[];
    fx: FxRates;
}): Record<LedgerCurrency, number> | null {
    if (!accounts.some(isCashOrBankAccount)) return null;
    const all = buildLedgerEntries({ entries, accounts, trades });
    return cashFromBalances(accounts, accountBalances(accounts, all, fx));
}

const LABEL = { BUY: '買入', SELL: '賣出', DIVIDEND: '股利' } as const;

/** Ledger entries for trades that carry a settlement account. */
export function tradeLedgerEntries(trades: readonly Transaction[], accounts: readonly LedgerAccount[]): LedgerEntry[] {
    const linked = new Map<Market, string>();
    for (const a of accounts) if (a.type === 'investment' && a.linkedMarket && !linked.has(a.linkedMarket)) linked.set(a.linkedMarket, a.id);
    const out: LedgerEntry[] = [];
    for (const t of trades) {
        if (!t.settlementAccountId || (t.type !== 'BUY' && t.type !== 'SELL' && t.type !== 'DIVIDEND')) continue;
        const gross = t.price * t.quantity;
        const accrued = t.type === 'DIVIDEND' ? 0 : t.accruedInterest || 0;
        const native = t.type === 'BUY' ? gross + t.fee + accrued : gross - t.fee - (t.tax || 0) + accrued;
        const currency = settlementCurrency(t);
        // TWD-settled foreign trades moved TWD at the broker's rate
        const amount = t.market !== 'TW' && currency === 'TWD' ? native * t.exchangeRate : native;
        if (!(amount > 0)) continue;
        const stockSide = linked.get(t.market) ?? stockAccountId(t.market);
        const base = {
            id: `trade:${t.id}`,
            tradeId: t.id,
            investment: true,
            time: `${t.date} 12:00:00`,
            amount,
            fee: 0,
            currency,
            ...(currency !== 'TWD' ? { exchangeRate: t.exchangeRate } : {}),
            category: '投資',
            subcategory: LABEL[t.type],
            counterparty: '',
            note: `${LABEL[t.type]} ${t.ticker}${t.type === 'DIVIDEND' ? '' : ` × ${t.quantity}`}`,
            excludeFromBudget: true,
            createdAt: t.createdAt,
        };
        if (t.type === 'BUY') out.push({ ...base, type: 'transfer', accountId: t.settlementAccountId, toAccountId: stockSide, toAmount: amount });
        else if (t.type === 'SELL') out.push({ ...base, type: 'transfer', accountId: stockSide, toAccountId: t.settlementAccountId, toAmount: amount });
        else out.push({ ...base, type: 'income', accountId: t.settlementAccountId });
    }
    return out;
}

/** Ledger ids of investment accounts that stand for a stock market. */
export const linkedInvestmentIds = (accounts: readonly LedgerAccount[]) =>
    new Set(accounts.filter(a => a.type === 'investment' && a.linkedMarket).map(a => a.id));

/** Cash to or from investments, rather than living income or spending. */
export function isInvestmentFlow(e: LedgerEntry, linked: ReadonlySet<string>): boolean {
    return !!e.tradeId
        || (!!e.accountId && (linked.has(e.accountId) || isStockAccountId(e.accountId)))
        || (!!e.toAccountId && (linked.has(e.toAccountId) || isStockAccountId(e.toAccountId)))
        || /^stock$/i.test(e.subcategory.trim());
}

/**
 * Everything the ledger works with: the stored entries, marked when they are
 * investment flows, plus the entries derived from settled trades.
 */
export function buildLedgerEntries({ entries, accounts, trades }: {
    entries: readonly LedgerEntry[];
    accounts: readonly LedgerAccount[];
    trades: readonly Transaction[];
}): LedgerEntry[] {
    const linked = linkedInvestmentIds(accounts);
    const marked = entries.map(e => (isInvestmentFlow(e, linked) ? { ...e, investment: true } : e));
    return [...marked, ...tradeLedgerEntries(trades, accounts)];
}
