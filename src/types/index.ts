import type { PreTradeRecord } from './strategy';

export type TransactionType = 'BUY' | 'SELL' | 'DIVIDEND' | 'DEPOSIT' | 'WITHDRAW';
export type Market = 'TW' | 'US' | 'JP';

export interface Transaction {
    id: string;
    date: string; // YYYY-MM-DD
    type: TransactionType;
    market: Market;
    ticker: string; // "CASH" for Deposit/Withdraw if generic? Or empty?
    price: number; // For Deposit/Withdraw, this is the Amount
    quantity: number; // For Deposit/Withdraw, usually 1? 
    fee: number;
    tax: number; // For dividend tax or withholding tax
    exchangeRate: number; // 1 for TW
    note: string;
    createdAt: number;
    /** US/JP only. TWD = the broker converted from a TWD account at `exchangeRate`
     *  (absent on older records, which are treated as TWD); FOREIGN = paid
     *  from / paid into a USD or JPY account. */
    settlement?: Settlement;
    /** This trade moved the cash balance when it was recorded, so editing or
     *  deleting it moves it back. Older and imported trades never did. */
    cashApplied?: boolean;
    /** Bonds only: accrued interest (前手息) paid on a buy or received on a
     *  sell, in the market currency, on top of price × quantity. */
    accruedInterest?: number;
    /** 生活記帳 account the cash of this trade went out of / into; the ledger
     *  shows the trade as a transfer between it and the stock side */
    settlementAccountId?: string;
    /** BUY saved through the pre-trade check: the warnings shown at the time */
    preTrade?: PreTradeRecord;
}

export type Settlement = 'TWD' | 'FOREIGN';

export interface Holding {
    market: Market;
    ticker: string;
    quantity: number;
    averageCost: number; // Per share cost
    currentPrice: number; // Manually updated by user
    totalCost: number; // averageCost * quantity
    marketValue: number; // currentPrice * quantity
    unrealizedPL: number; // marketValue - totalCost
    unrealizedPLPercent: number; // (unrealizedPL / totalCost) * 100
    firstBuyDate?: string; // For CAGR calculation
    // TWD view. Cost is fixed at each trade's own FX rate, so FX moves show
    // up as fxPLTWD instead of silently changing the cost basis.
    totalCostTWD: number;
    marketValueTWD: number; // marketValue at the current FX rate
    unrealizedPLTWD: number; // marketValueTWD - totalCostTWD = pricePLTWD + fxPLTWD
    pricePLTWD: number; // (marketValue - totalCost) at the current FX rate
    fxPLTWD: number; // totalCost at the current rate minus totalCostTWD
    weight: number; // share of total holdings market value (TWD), 0..1
    /** No quote yet: valued at cost so a missing price doesn't read as a -100% loss */
    priceMissing?: boolean;
}

/** Realized result of one SELL transaction. */
export interface RealizedEvent {
    txId: string;
    date: string;
    ticker: string;
    market: Market;
    quantity: number;
    costTWD: number; // cost basis of the shares sold, at their buy rates
    plTWD: number; // proceeds at the sell rate minus cost at the buy rates
    fxPLTWD: number; // FX part of plTWD
    /** Foreign-settled sell: the FX gain/loss on the cost stays in the foreign
     *  cash pool (not realized until the currency is converted back). */
    fxDeferredTWD: number;
}

/** Foreign currency left in a USD/JPY account by foreign-settled trades, with
 *  the TWD it is carried at (so its FX P&L can be shown and later buys use it). */
export interface ForeignCashPool {
    amount: number;   // native currency
    costTWD: number;
    fxPLTWD: number;  // amount × current rate − costTWD (unrealized)
}

export interface PortfolioSummary {
    totalNetWorthTWD: number;
    totalCostTWD: number;
    totalRealizedPLTWD: number;
    totalUnrealizedPLTWD: number;
    totalDividendsTWD: number;
    totalCashInTWD: number; // Manually maintained cash, converted to TWD
    cashByCurrency: { TWD: number; USD: number; JPY: number }; // Raw per-currency cash input
    fxRateUSD: number; // User defined reference rate (USD -> TWD)
    fxRateJPY: number; // User defined reference rate (JPY -> TWD)
    holdings: Holding[];
    totalMarketValueTWD: number; // holdings only, excluding cash
    unrealizedFxPLTWD: number; // FX part of totalUnrealizedPLTWD
    realizedFxPLTWD: number; // FX part of totalRealizedPLTWD
    realizedEvents: RealizedEvent[];
    /** Holdings + cash per currency, in TWD */
    currencyExposure: { TWD: number; USD: number; JPY: number };
    /** Based on holdings weights: largest, top-5 sum, and 1/HHI */
    concentration: { top1: number; top5: number; effectiveN: number };
    /** Foreign trades whose stored FX rate is implausible (current rate used instead) */
    fxSuspectCount: number;
    /** Currency kept abroad by foreign-settled trades */
    foreignCash: { USD: ForeignCashPool; JPY: ForeignCashPool };
    /** Unrealized FX P&L of foreignCash, in TWD */
    foreignCashFxPLTWD: number;
    /** realized + unrealized + dividends + foreign-cash FX */
    totalPLTWD: number;
    /** FX part of totalPLTWD */
    totalFxPLTWD: number;
}

export interface StockAnalysis {
    ticker: string;
    // Fundamentals from API
    beta: number | null; // computed from 1y daily returns vs. the market index; Yahoo's as fallback
    betaSource?: 'computed' | 'yahoo';
    peTrailing: number | null;
    peForward: number | null;
    roe: number | null;
    epsGrowth: number | null;
    dividendYield: number | null; // Current Yield %
    dividendRate: number | null; // Annual Dividend Amount
    // Calculated Metrics (1y daily returns vs. TW ^TWII / US ^GSPC / JP ^N225)
    alpha: number | null; // annualized Jensen's alpha (regression intercept)
    sharpe: number | null;
    annVol: number | null; // annualized volatility
    // From this holding's own cash flows (TWD, incl. dividends and sells)
    xirr: number | null; // money-weighted annual return; null when held < 90 days
    totalReturn: number | null; // (inflows + market value) / outflows - 1
    yieldOnCost: number | null;
    // Data for PE Band
    epsHistory: { date: string; eps: number }[];
    // Sector info
    sector?: string;
    industry?: string;
    bookValue: number | null;
    trailingEps: number | null;
    forwardEps: number | null;

    // Debug info
    error?: string;
}

export interface DailyNote {
    id: string;
    date: string; // YYYY-MM-DD
    content: string;
    createdAt: number;
    updatedAt: number;
}

export interface ChatMessage {
    id: string;
    role: 'user' | 'model';
    text: string;
    ts: number;
}

export interface StockReportSource {
    title: string;
    uri: string;
}

export interface StockReport {
    text: string;
    sources: StockReportSource[];
    generatedAt: number;
}

/** A stock split (or reverse split) on its ex-date: from `date` on, prices are
 *  quoted in new shares, `ratio` new shares per old one (1→100 = 100, 10→1 = 0.1). */
export interface StockSplit {
    id: string;
    market: Market;
    ticker: string;
    date: string; // YYYY-MM-DD, first trading day in post-split shares
    ratio: number;
    note: string;
    createdAt: number;
}

export type CouponFrequency = 0 | 1 | 2 | 4 | 12;
export type DayCount = 'ACT/ACT' | '30/360';

/**
 * Terms of an individual bond (overseas bonds bought through a broker).
 * Its trades use the ordinary trade rows with quantity = face value and
 * price = clean price per 1 of face (98.5% → 0.985), so price × quantity is
 * the money paid like any other trade; coupons are DIVIDEND trades with
 * price = coupon per 1 of face. Bonds get no market quotes: the price is
 * whatever the user last entered.
 */
export interface Bond {
    id: string; // '<market>:<ticker>'
    market: Market;
    ticker: string; // ISIN / CUSIP or the broker code
    name: string;
    couponRate: number; // annual, decimal (4.25% → 0.0425)
    /** Coupons per year; 0 = zero coupon */
    frequency: CouponFrequency;
    maturity: string; // YYYY-MM-DD
    /** Accrued interest convention: ACT/ACT (Treasuries) or 30/360 (most corporates) */
    dayCount: DayCount;
    note: string;
    createdAt: number;
}
