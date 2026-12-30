import type { Holding, PortfolioSummary, RealizedEvent, StockSplit, Transaction } from '../types';
import { adjustForSplits } from './splits';
import { isPlausibleFxRate } from './fx';
import { fxOf } from './format';
import type { CashFlow } from './finance';

// ------------------------------------------------------------
// Portfolio engine (pure). Average-cost method per ticker, kept
// in two currencies at once:
//   - native: price × qty, as the broker reports it
//   - TWD:    each lot converted at its own trade-date FX rate
// The TWD cost never moves with today's rate, so the gap between
// "native cost × current FX" and "TWD cost" is the FX P&L.
// ------------------------------------------------------------

export interface CurrentFx {
    USD: number;
    JPY: number;
}

/** FX rate to use for one transaction. A missing or implausible stored rate
 *  (e.g. the old silent default of 1) falls back to the current rate rather
 *  than understating a US trade ~32x; such rows are counted as suspect. */
export function resolveTxFx(tx: Pick<Transaction, 'market' | 'exchangeRate'>, fx: CurrentFx): { rate: number; suspect: boolean } {
    if (tx.market === 'TW') return { rate: 1, suspect: false };
    if (isPlausibleFxRate(tx.market, tx.exchangeRate)) return { rate: Number(tx.exchangeRate), suspect: false };
    return { rate: fxOf(tx.market, fx.USD, fx.JPY), suspect: true };
}

/** Oldest first; same-day trades keep their entry order. */
export const sortTransactions = (transactions: Transaction[]): Transaction[] =>
    [...transactions].sort((a, b) => (a.date !== b.date ? a.date.localeCompare(b.date) : a.createdAt - b.createdAt));

const isPositionTx = (t: Transaction) =>
    t.type !== 'DEPOSIT' && t.type !== 'WITHDRAW' && t.ticker !== 'CASH';

/** Paid from / into a USD or JPY account rather than converted from TWD.
 *  Records without a settlement predate the option and count as TWD. */
export const isForeignSettled = (t: Pick<Transaction, 'market' | 'settlement'>) =>
    t.market !== 'TW' && t.settlement === 'FOREIGN';

type Pool = { amount: number; costTWD: number };
const poolCurrency = (t: Transaction) => (t.market === 'JP' ? 'JPY' : 'USD');

/** Spend `amount` of foreign currency from the pool first (at the pool's
 *  carried rate); any shortfall is assumed bought at `rate`. Returns its TWD cost. */
function spendFromPool(pool: Pool, amount: number, rate: number): { costTWD: number; fromPool: number } {
    const fromPool = Math.min(Math.max(pool.amount, 0), Math.max(amount, 0));
    const pooledTWD = pool.amount > 0 ? fromPool * (pool.costTWD / pool.amount) : 0;
    pool.amount -= fromPool;
    pool.costTWD -= pooledTWD;
    if (pool.amount <= EPSILON) { pool.amount = 0; pool.costTWD = 0; }
    return { costTWD: pooledTWD + (amount - fromPool) * rate, fromPool };
}

const EPSILON = 0.000001;

export interface PortfolioInput {
    transactions: Transaction[];
    prices: Record<string, number>;
    fx: CurrentFx;
    cash: { TWD: number; USD: number; JPY: number };
    /** Recorded stock splits; trades before one are restated in today's shares */
    splits?: StockSplit[];
}

export function computePortfolio({ transactions: recorded, prices, fx, cash, splits = [] }: PortfolioInput): PortfolioSummary {
    const transactions = adjustForSplits(recorded, splits);
    type Position = Omit<Holding, 'currentPrice' | 'marketValue' | 'unrealizedPL' | 'unrealizedPLPercent'
        | 'marketValueTWD' | 'unrealizedPLTWD' | 'pricePLTWD' | 'fxPLTWD' | 'weight' | 'priceMissing'>;

    const positions = new Map<string, Position>();
    const realizedEvents: RealizedEvent[] = [];
    let totalRealizedPLTWD = 0;
    let realizedFxPLTWD = 0;
    let totalDividendsTWD = 0;
    let fxSuspectCount = 0;
    const pools: Record<'USD' | 'JPY', Pool> = { USD: { amount: 0, costTWD: 0 }, JPY: { amount: 0, costTWD: 0 } };

    for (const tx of sortTransactions(transactions)) {
        if (!isPositionTx(tx)) continue;
        const { rate, suspect } = resolveTxFx(tx, fx);
        if (suspect) fxSuspectCount++;
        const foreign = isForeignSettled(tx);
        const pool = pools[poolCurrency(tx)];

        let pos = positions.get(tx.ticker);
        if (!pos) {
            pos = { market: tx.market, ticker: tx.ticker, quantity: 0, averageCost: 0, totalCost: 0, totalCostTWD: 0 };
            positions.set(tx.ticker, pos);
        }

        if (tx.type === 'BUY') {
            const costNative = tx.price * tx.quantity + tx.fee;
            pos.totalCost += costNative;
            // Foreign settlement spends currency already held abroad at the rate
            // it was carried at; only the rest counts as bought on the trade date
            pos.totalCostTWD += foreign ? spendFromPool(pool, costNative, rate).costTWD : costNative * rate;
            pos.quantity += tx.quantity;
            pos.averageCost = pos.quantity > 0 ? pos.totalCost / pos.quantity : 0;
            if (!pos.firstBuyDate) pos.firstBuyDate = tx.date;
            // Accrued interest bought with a bond is not cost: it comes back
            // with the next coupon, so it counts as negative interest income
            const accrued = accruedOf(tx);
            if (accrued > 0) totalDividendsTWD -= foreign ? spendFromPool(pool, accrued, rate).costTWD : accrued * rate;
        } else if (tx.type === 'SELL') {
            const proceedsNative = tx.price * tx.quantity - tx.fee - tax(tx);
            // Selling more than is held is a data error; only the shares that
            // exist carry cost, so the excess can't drag in phantom cost.
            const soldQty = Math.min(tx.quantity, Math.max(pos.quantity, 0));
            const ratio = pos.quantity > 0 ? soldQty / pos.quantity : 0;
            const costNativeSold = pos.totalCost * ratio;
            const costTWDSold = pos.totalCostTWD * ratio;

            const fxOnCost = costNativeSold * rate - costTWDSold;
            const pricePart = (proceedsNative - costNativeSold) * rate;
            // TWD settlement converts the proceeds back: price and FX are both
            // realized. Foreign settlement keeps them in the USD/JPY account, so
            // the FX on the cost stays unrealized inside the pool.
            const plTWD = foreign ? pricePart : pricePart + fxOnCost;
            const fxPart = foreign ? 0 : fxOnCost;
            if (foreign) {
                pool.amount += proceedsNative;
                pool.costTWD += costTWDSold + pricePart;
            }
            totalRealizedPLTWD += plTWD;
            realizedFxPLTWD += fxPart;
            // Accrued interest received on a bond sale is interest income
            const accrued = accruedOf(tx);
            if (accrued > 0) {
                totalDividendsTWD += accrued * rate;
                if (foreign) {
                    pool.amount += accrued;
                    pool.costTWD += accrued * rate;
                }
            }
            realizedEvents.push({
                txId: tx.id, date: tx.date, ticker: tx.ticker, market: tx.market,
                quantity: tx.quantity, costTWD: costTWDSold, plTWD, fxPLTWD: fxPart,
                fxDeferredTWD: foreign ? fxOnCost : 0,
            });

            pos.quantity -= tx.quantity;
            pos.totalCost -= costNativeSold;
            pos.totalCostTWD -= costTWDSold;
            if (pos.quantity <= EPSILON) {
                pos.quantity = 0;
                pos.totalCost = 0;
                pos.totalCostTWD = 0;
                pos.averageCost = 0;
                pos.firstBuyDate = undefined;
            }
        } else if (tx.type === 'DIVIDEND') {
            const net = tx.price * tx.quantity - tx.fee - tax(tx);
            totalDividendsTWD += net * rate;
            if (foreign) {
                pool.amount += net;
                pool.costTWD += net * rate;
            }
        }
    }

    const poolSummary = (p: Pool, curFx: number) => ({ amount: p.amount, costTWD: p.costTWD, fxPLTWD: p.amount * curFx - p.costTWD });
    const foreignCash = { USD: poolSummary(pools.USD, fx.USD), JPY: poolSummary(pools.JPY, fx.JPY) };
    const foreignCashFxPLTWD = foreignCash.USD.fxPLTWD + foreignCash.JPY.fxPLTWD;

    const open = [...positions.values()].filter(p => p.quantity > 0);
    const holdings: Holding[] = open.map(p => {
        const curFx = fxOf(p.market, fx.USD, fx.JPY);
        const quoted = prices[p.ticker];
        const priceMissing = !(Number.isFinite(quoted) && quoted > 0);
        // Without a quote, value the position at cost (zero price P&L) rather
        // than at 0, which would read as a total loss and skew every total.
        const currentPrice = priceMissing ? 0 : quoted;
        const marketValue = priceMissing ? p.totalCost : currentPrice * p.quantity;
        const unrealizedPL = marketValue - p.totalCost;
        const marketValueTWD = marketValue * curFx;
        return {
            ...p,
            currentPrice,
            marketValue,
            unrealizedPL,
            unrealizedPLPercent: p.totalCost > 0 ? (unrealizedPL / p.totalCost) * 100 : 0,
            marketValueTWD,
            unrealizedPLTWD: marketValueTWD - p.totalCostTWD,
            pricePLTWD: unrealizedPL * curFx,
            fxPLTWD: p.totalCost * curFx - p.totalCostTWD,
            weight: 0,
            ...(priceMissing ? { priceMissing: true } : {}),
        };
    });

    const totalMarketValueTWD = holdings.reduce((s, h) => s + h.marketValueTWD, 0);
    holdings.forEach(h => { h.weight = totalMarketValueTWD > 0 ? h.marketValueTWD / totalMarketValueTWD : 0; });

    const totalCostTWD = holdings.reduce((s, h) => s + h.totalCostTWD, 0);
    const totalUnrealizedPLTWD = holdings.reduce((s, h) => s + h.unrealizedPLTWD, 0);
    const unrealizedFxPLTWD = holdings.reduce((s, h) => s + h.fxPLTWD, 0);

    const cashUSDinTWD = cash.USD * fx.USD;
    const cashJPYinTWD = cash.JPY * fx.JPY;
    const totalCashInTWD = cash.TWD + cashUSDinTWD + cashJPYinTWD;

    const exposureOf = (market: Holding['market']) =>
        holdings.filter(h => h.market === market).reduce((s, h) => s + h.marketValueTWD, 0);
    const currencyExposure = {
        TWD: exposureOf('TW') + cash.TWD,
        USD: exposureOf('US') + cashUSDinTWD,
        JPY: exposureOf('JP') + cashJPYinTWD,
    };

    const weights = holdings.map(h => h.weight).sort((a, b) => b - a);
    const hhi = weights.reduce((s, w) => s + w * w, 0);
    const concentration = {
        top1: weights[0] ?? 0,
        top5: weights.slice(0, 5).reduce((s, w) => s + w, 0),
        effectiveN: hhi > 0 ? 1 / hhi : 0,
    };

    return {
        totalNetWorthTWD: totalMarketValueTWD + totalCashInTWD,
        totalCostTWD,
        totalRealizedPLTWD,
        totalUnrealizedPLTWD,
        totalDividendsTWD,
        totalCashInTWD,
        cashByCurrency: { ...cash },
        fxRateUSD: fx.USD,
        fxRateJPY: fx.JPY,
        holdings,
        totalMarketValueTWD,
        unrealizedFxPLTWD,
        realizedFxPLTWD,
        realizedEvents,
        currencyExposure,
        concentration,
        fxSuspectCount,
        foreignCash,
        foreignCashFxPLTWD,
        totalPLTWD: totalRealizedPLTWD + totalUnrealizedPLTWD + totalDividendsTWD + foreignCashFxPLTWD,
        totalFxPLTWD: unrealizedFxPLTWD + realizedFxPLTWD + foreignCashFxPLTWD,
    };
}

const tax = (tx: Transaction) => tx.tax || 0;
const accruedOf = (tx: Transaction) => (tx.type === 'BUY' || tx.type === 'SELL' ? tx.accruedInterest || 0 : 0);

/**
 * Money-weighted cash flows of the securities positions, in TWD: buys are
 * outflows, sells and dividends inflows, and today's market value closes the
 * series (bond accrued interest rides along with its trade). Manual cash is excluded — it has no dated history. Pass `ticker`
 * for a single holding's flows.
 *
 * For the whole portfolio, foreign-settled trades only count when TWD
 * actually crosses: sells and dividends kept in USD/JPY are not inflows,
 * buys paid from them are not outflows, and the currency still held abroad
 * is valued at today's rate at the end.
 */
export function buildInvestmentFlows(
    transactions: Transaction[],
    fx: CurrentFx,
    terminalValueTWD: number,
    asOf: Date = new Date(),
    ticker?: string
): CashFlow[] {
    const flows: CashFlow[] = [];
    const pools: Record<'USD' | 'JPY', Pool> = { USD: { amount: 0, costTWD: 0 }, JPY: { amount: 0, costTWD: 0 } };
    for (const tx of sortTransactions(transactions)) {
        if (!isPositionTx(tx)) continue;
        if (ticker !== undefined && tx.ticker !== ticker) continue;
        const { rate } = resolveTxFx(tx, fx);
        const gross = tx.price * tx.quantity;
        const pooled = ticker === undefined && isForeignSettled(tx);
        const pool = pools[poolCurrency(tx)];
        if (tx.type === 'BUY') {
            const cost = gross + tx.fee + accruedOf(tx);
            const outflow = pooled ? (cost - spendFromPool(pool, cost, rate).fromPool) * rate : cost * rate;
            if (outflow > 0) flows.push({ amount: -outflow, date: new Date(tx.date) });
        } else if (tx.type === 'SELL' || tx.type === 'DIVIDEND') {
            const net = gross - tx.fee - tax(tx) + accruedOf(tx);
            if (pooled) pool.amount += net;
            else flows.push({ amount: net * rate, date: new Date(tx.date) });
        }
    }
    const heldAbroad = pools.USD.amount * fx.USD + pools.JPY.amount * fx.JPY;
    const terminal = terminalValueTWD + heldAbroad;
    if (terminal > 0) flows.push({ amount: terminal, date: asOf });
    return flows;
}
