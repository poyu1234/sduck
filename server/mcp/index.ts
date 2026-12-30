// ------------------------------------------------------------
// Sduck MCP server (stdio). Gives Claude Code / Claude Desktop the
// user's portfolio from data/sduck.db: read tools, trade/note/cash
// writes, and read-only SQL. Run with:  npx tsx server/mcp/index.ts
//
// It opens the same SQLite file as the web app's dev server; the web
// app polls the store revision and picks up writes made here.
// ------------------------------------------------------------

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { defaultDbPath, openDatabase } from '../db/schema';
import { ValidationError } from '../db/store';
import * as tools from './tools';
import * as ledger from './ledgerTools';
import * as strategy from './strategyTools';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dbPath = defaultDbPath(projectRoot);
const db = openDatabase(dbPath);
const readOnlyDb = openDatabase(dbPath, { readOnly: true });

const server = new McpServer({ name: 'sduck', version: '1.0.0' });

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

/** JSON result, or a tool error (not a protocol error) for bad input. */
function run(fn: () => unknown): ToolResult {
    try {
        return { content: [{ type: 'text', text: JSON.stringify(fn(), null, 2) }] };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!(error instanceof ValidationError)) console.error('[sduck-mcp]', error);
        return { content: [{ type: 'text', text: message }], isError: true };
    }
}

const market = z.enum(['TW', 'US', 'JP']);
const tradeType = z.enum(['BUY', 'SELL', 'DIVIDEND']);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const READ = { readOnlyHint: true, openWorldHint: false } as const;

const tradeFields = {
    date: isoDate.describe('Trade date, YYYY-MM-DD'),
    type: tradeType.describe('BUY, SELL, or DIVIDEND (price = dividend per share)'),
    market: market.describe('TW (Taiwan, TWD), US (USD), JP (Tokyo, JPY)'),
    ticker: z.string().describe('Exchange code without suffix: 2330, AAPL, 7203'),
    price: z.number().positive().describe('Per-share price in the market currency'),
    quantity: z.number().positive().describe('Shares'),
    fee: z.number().min(0).optional().describe('Broker fee, market currency (default 0)'),
    tax: z.number().min(0).optional().describe('Transaction tax or dividend withholding, market currency (default 0)'),
    exchangeRate: z.number().positive().optional()
        .describe('TWD per unit of the trade currency on the trade date (e.g. 32.1 for USD). Required for US/JP trades older than 3 days; ignored for TW'),
    note: z.string().optional(),
    settlement: z.enum(['TWD', 'FOREIGN']).optional()
        .describe('US/JP only. TWD = broker converted from a TWD account (exchangeRate is the broker rate; FX P&L realized on sale); FOREIGN = paid from / into a USD or JPY account (FX P&L stays unrealized). Default: the user\'s last choice'),
    accruedInterest: z.number().min(0).optional()
        .describe('Bonds only: accrued interest (前手息) paid on a BUY or received on a SELL, in the bond currency, on top of price × face'),
    settlementAccount: z.string().optional()
        .describe('生活記帳 account (name or id, see ledger_accounts) the cash came out of / went into; the ledger then shows the trade as cash moving to or from investments. TWD account for TW and TWD-settled trades, USD/JPY account for FOREIGN. Default: none (not synced). In update_trade, "" removes it'),
};

server.registerTool('portfolio_summary', {
    title: 'Portfolio summary',
    description: 'Net worth, cash, cost, unrealized/realized P&L (with FX parts), dividends, money-weighted XIRR, currency exposure and concentration. All amounts in TWD, using the last refreshed quotes (quotesAsOf).',
    annotations: READ,
}, () => run(() => tools.portfolioSummary(db)));

server.registerTool('list_holdings', {
    title: 'List holdings',
    description: 'Current positions sorted by TWD market value: shares, average cost, price, weight, unrealized P&L split into price and FX parts. Individual bonds carry a "bond" field (quantity = face value, prices per 1 of face, yield and duration).',
    inputSchema: { market: market.optional() },
    annotations: READ,
}, args => run(() => tools.listHoldings(db, args)));

server.registerTool('list_trades', {
    title: 'List trades',
    description: 'Investment transactions, newest first, with optional filters. Returns ids needed by update_trade / delete_trade.',
    inputSchema: {
        ticker: z.string().optional(),
        market: market.optional(),
        type: z.enum(['BUY', 'SELL', 'DIVIDEND', 'DEPOSIT', 'WITHDRAW']).optional(),
        from: isoDate.optional().describe('Inclusive start date'),
        to: isoDate.optional().describe('Inclusive end date'),
        limit: z.number().int().min(1).max(500).optional().describe('Default 50'),
    },
    annotations: READ,
}, args => run(() => tools.listTrades(db, args)));

server.registerTool('realized_pl', {
    title: 'Realized P&L for a period',
    description: 'Realized P&L (average-cost, TWD at each trade\'s own FX rate) and net dividends between two dates inclusive, with each sell.',
    inputSchema: { from: isoDate, to: isoDate },
    annotations: READ,
}, args => run(() => tools.realizedPL(db, args)));

server.registerTool('list_notes', {
    title: 'List journal notes',
    description: 'Market journal notes (觀察日誌), newest first, optionally filtered by date range or text.',
    inputSchema: {
        from: isoDate.optional(),
        to: isoDate.optional(),
        query: z.string().optional().describe('Case-insensitive substring'),
        limit: z.number().int().min(1).max(200).optional().describe('Default 30'),
    },
    annotations: READ,
}, args => run(() => tools.listNotes(db, args)));

server.registerTool('query_sql', {
    title: 'Read-only SQL',
    description: 'Run one read-only SELECT against the SQLite store (max 200 rows). Tables: trades(id, date, type, market, ticker, price, quantity, fee, tax, exchange_rate, note, created_at, updated_at), journal_notes(id, date, content, created_at, updated_at), settings(key, value JSON), chat_messages(id, role, text, ts), stock_reports(id "<market>:<ticker>|<date>", text, sources JSON, generated_at), stock_splits(id, market, ticker, date, ratio, note), ledger_accounts(id, name, type, currency, opening_balance, credit_limit, linked_market, archived), ledger_entries(id, time local "YYYY-MM-DD HH:MM:SS", type expense|income|transfer|lend|collect|borrow|repay|writeoff|adjust|save, account_id, to_account_id, amount, to_amount, fee, currency, exchange_rate TWD per unit, category, subcategory, counterparty, piggy_bank_id, note, exclude_from_budget), ledger_budgets(category "" = overall, amount TWD/month), piggy_banks, ledger_contacts(name, kind, members JSON), bonds(id "<market>:<ticker>", market, ticker, name, coupon_rate annual decimal, frequency coupons/year 0 = zero coupon, maturity, day_count). Bond trades: quantity = face value, price per 1 of face, trades.accrued_interest = 前手息 paid/received. Trades keep the quantities/prices as recorded; trades dated before a split are in pre-split shares (the other tools restate them). Prices/fees are in the market currency; exchange_rate is TWD per unit. For cost basis and P&L prefer the other tools — they apply the app\'s average-cost engine.',
    inputSchema: { sql: z.string() },
    annotations: READ,
}, ({ sql }) => run(() => tools.querySql(readOnlyDb, sql)));

server.registerTool('list_splits', {
    title: 'List stock splits',
    description: 'Recorded stock splits. A trade dated before a split is counted as quantity × ratio at price ÷ ratio in holdings and P&L.',
    inputSchema: { ticker: z.string().optional() },
    annotations: READ,
}, args => run(() => tools.listSplits(db, args)));

server.registerTool('add_split', {
    title: 'Record a stock split',
    description: 'Record a split or reverse split on its ex-date (the first day quotes are in new shares). Do not also edit the old trades. Confirm with the user first.',
    inputSchema: {
        market,
        ticker: z.string(),
        date: isoDate.describe('Ex-date, YYYY-MM-DD'),
        ratio: z.number().positive().describe('New shares per old share: 100 for 1→100, 0.1 for a 10→1 reverse split'),
        note: z.string().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, args => run(() => tools.addSplit(db, args)));

server.registerTool('list_bonds', {
    title: 'List bonds',
    description: 'Individual bonds: terms (coupon, frequency, maturity), and for those held the face value, yield to maturity at the entered price and at average cost, modified duration, accrued interest, and coupons/principal due in the next 12 months.',
    annotations: READ,
}, () => run(() => tools.listBonds(db)));

server.registerTool('save_bond', {
    title: 'Record bond terms',
    description: 'Record or update the terms of an individual bond (one per market + ticker). Needed before its first trade: bond trades then use quantity = face value and price per 1 of face (98.5% → 0.985), coupons are DIVIDEND trades with price = coupon per 1 of face, redemption at maturity is a SELL at 1. Confirm with the user first.',
    inputSchema: {
        market: market.describe('Currency of the bond: US = USD'),
        ticker: z.string().describe('ISIN or CUSIP (or the broker\'s code)'),
        name: z.string().optional(),
        couponRatePercent: z.number().min(0).max(100).describe('Annual coupon in percent, e.g. 4.25'),
        couponsPerYear: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(4), z.literal(12)]).describe('0 = zero coupon; US Treasuries and most corporates pay 2'),
        maturity: isoDate,
        dayCount: z.enum(['ACT/ACT', '30/360']).optional().describe('Accrued interest convention: ACT/ACT for Treasuries (default), 30/360 for most corporates'),
        note: z.string().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}, args => run(() => tools.saveBond(db, args)));

server.registerTool('add_trades', {
    title: 'Add trades',
    description: 'Record one or more BUY / SELL / DIVIDEND transactions. Rejects sells beyond the shares held, implausible FX rates, and trades identical (date, type, market, ticker, price, quantity) to one already recorded — check list_trades first. A result with likelyDuplicates means an added trade closely resembles an existing one: tell the user and offer to delete it. For an individual bond (see list_bonds / save_bond): quantity = face value, price per 1 of face (98.5% → 0.985), accruedInterest = 前手息. Confirm the details with the user before calling.',
    inputSchema: {
        trades: z.array(z.object(tradeFields)).min(1).max(100),
        allowDuplicate: z.boolean().optional()
            .describe('Only after the user confirms that an identical trade is a separate fill (e.g. two orders at the same price on one day)'),
        adjustCash: z.boolean().optional()
            .describe('Move the cash balance (TWD cash, or USD/JPY cash for foreign settlement). Default: the user\'s app preference. Use false for historical trades the balance already reflects'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, ({ trades, allowDuplicate, adjustCash }) => run(() => tools.addTrades(db, trades, undefined, { allowDuplicate, adjustCash })));

server.registerTool('update_trade', {
    title: 'Update a trade',
    description: 'Change fields of an existing trade (id from list_trades). Only the given fields change. If the trade moved cash when recorded (cashApplied), the cash balance is adjusted by the difference.',
    inputSchema: {
        id: z.string(),
        date: tradeFields.date.optional(),
        type: tradeType.optional(),
        market: market.optional(),
        ticker: z.string().optional(),
        price: tradeFields.price.optional(),
        quantity: tradeFields.quantity.optional(),
        fee: tradeFields.fee,
        tax: tradeFields.tax,
        exchangeRate: tradeFields.exchangeRate,
        note: z.string().optional(),
        settlement: tradeFields.settlement,
        accruedInterest: tradeFields.accruedInterest,
        settlementAccount: tradeFields.settlementAccount,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
}, ({ id, ...changes }) => run(() => tools.updateTrade(db, id, changes)));

server.registerTool('delete_trade', {
    title: 'Delete a trade',
    description: 'Delete one trade by id (from list_trades). Returns the deleted row so it can be re-added if needed.',
    inputSchema: { id: z.string() },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
}, ({ id }) => run(() => tools.deleteTrade(db, id)));

server.registerTool('save_note', {
    title: 'Save a journal note',
    description: 'Add a market journal note (觀察日誌), or replace the content of an existing one by id. Write notes in Traditional Chinese unless the user asks otherwise.',
    inputSchema: {
        id: z.string().optional().describe('Existing note id to update; omit to add'),
        date: isoDate.optional().describe('Default today'),
        content: z.string().min(1),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, args => run(() => tools.saveNote(db, args)));

server.registerTool('set_cash', {
    title: 'Set cash balance',
    description: 'Set the manually tracked cash balance for one currency (an absolute amount, not a delta). Only while the 生活記帳 ledger has no cash / bank accounts; otherwise cash is their balance — correct an account with add_ledger_entries (type adjust).',
    inputSchema: { currency: z.enum(['TWD', 'USD', 'JPY']), amount: z.number().min(0) },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
}, args => run(() => tools.setCash(db, args)));

// ---------------- 生活記帳 (ledger) ----------------

const entryType = z.enum(['expense', 'income', 'transfer', 'lend', 'collect', 'borrow', 'repay', 'writeoff', 'adjust', 'save']);
const ledgerEntryFields = {
    time: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/).optional().describe('Local time "YYYY-MM-DD HH:MM:SS"; or give date'),
    date: isoDate.optional().describe('Date (noon) when time is not given; default now'),
    type: entryType.describe('expense/income; transfer (amount out incl. fee, toAccount gets amount - fee); lend (I pay for/lend to counterparty), collect (they pay me back), borrow (they pay for/lend me), repay (I pay them back); writeoff (settle a debt without money: >0 their debt becomes my expense, <0 mine becomes income); adjust (signed balance correction)'),
    amount: z.number().describe('Positive (signed only for adjust / writeoff)'),
    currency: z.enum(['TWD', 'USD', 'JPY']).optional().describe('Default: the account currency'),
    exchangeRate: z.number().positive().optional().describe('TWD per unit for USD/JPY; default today\'s rate'),
    account: z.string().optional().describe('Account name or id (see ledger_accounts); required for expense/income/transfer/adjust'),
    toAccount: z.string().optional().describe('Transfer destination'),
    toAmount: z.number().optional().describe('Transfer: amount arriving, if not amount - fee'),
    fee: z.number().min(0).optional(),
    category: z.string().optional().describe('Use an existing category (see ledger_month) when one fits'),
    subcategory: z.string().optional(),
    counterparty: z.string().optional().describe('Person or group for lend/collect/borrow/repay/writeoff'),
    note: z.string().optional(),
    excludeFromBudget: z.boolean().optional(),
};

server.registerTool('ledger_overview', {
    title: 'Ledger overview',
    description: '生活記帳 at a glance: personal net worth (accounts, cards, debts, plus the stock portfolio), this month\'s spending/income/top categories/budgets/daily allowance, piggy banks, and how many sanity-check issues exist. Amounts in TWD.',
    annotations: READ,
}, () => run(() => ledger.ledgerOverview(db)));

server.registerTool('ledger_month', {
    title: 'Ledger month analysis',
    description: 'One month in detail: spending by category vs last month and the 3-month average, income sources, budgets, daily totals, and the 10 biggest expenses.',
    inputSchema: { month: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('YYYY-MM, default this month') },
    annotations: READ,
}, args => run(() => ledger.ledgerMonth(db, args)));

server.registerTool('list_ledger_entries', {
    title: 'List ledger entries',
    description: 'Bookkeeping entries, newest first, with filters. Returns ids for update_ledger_entry / delete_ledger_entry.',
    inputSchema: {
        from: isoDate.optional(), to: isoDate.optional(), type: entryType.optional(),
        category: z.string().optional(), account: z.string().optional().describe('Name or id'),
        counterparty: z.string().optional(), query: z.string().optional().describe('Substring of note / category / counterparty'),
        limit: z.number().int().min(1).max(500).optional().describe('Default 50'),
    },
    annotations: READ,
}, args => run(() => ledger.listLedgerEntries(db, args)));

server.registerTool('ledger_accounts', {
    title: 'Ledger accounts',
    description: 'Cash, bank, credit card, e-wallet and investment accounts with balances (account currency and TWD). Credit cards are negative when owed. Investment accounts linked to a market are valued at the stock mode\'s holdings.',
    annotations: READ,
}, () => run(() => ledger.ledgerAccountsTool(db)));

server.registerTool('ledger_debts', {
    title: 'Ledger debts',
    description: 'Money lent to / borrowed from each person or group, net per counterparty (positive = they owe me).',
    inputSchema: { includeSettled: z.boolean().optional() },
    annotations: READ,
}, args => run(() => ledger.ledgerDebtsTool(db, args)));

server.registerTool('ledger_checks', {
    title: 'Ledger sanity checks',
    description: '帳務合理性檢查: impossible balances, likely duplicates, future entries, stale debts, frequent balance corrections, missing exchange rates, outliers, budget overruns.',
    annotations: READ,
}, () => run(() => ledger.ledgerChecksTool(db)));

server.registerTool('ledger_recurring', {
    title: 'Fixed income and expenses',
    description: '固定收支 (salary, rent, subscriptions): each rule with its schedule, next date, the shares paid for other people, the monthly totals in TWD, and the occurrences that are due but not yet recorded or skipped. Read-only — the user records or skips them in the app.',
    annotations: READ,
}, () => run(() => ledger.ledgerRecurringTool(db)));

server.registerTool('add_ledger_entries', {
    title: 'Add ledger entries',
    description: 'Record bookkeeping entries (expenses, income, transfers, loans). Check list_ledger_entries first to avoid duplicates and confirm the details with the user before calling.',
    inputSchema: { entries: z.array(z.object(ledgerEntryFields)).min(1).max(100) },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, ({ entries }) => run(() => ledger.addLedgerEntries(db, entries)));

server.registerTool('update_ledger_entry', {
    title: 'Update a ledger entry',
    description: 'Change fields of a bookkeeping entry (id from list_ledger_entries); only the given fields change.',
    inputSchema: { id: z.string(), ...Object.fromEntries(Object.entries(ledgerEntryFields).map(([k, v]) => [k, v.optional()])) },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
}, ({ id, ...changes }) => run(() => ledger.updateLedgerEntry(db, id as string, changes)));

server.registerTool('delete_ledger_entry', {
    title: 'Delete a ledger entry',
    description: 'Delete one bookkeeping entry by id. Returns it so it can be re-added.',
    inputSchema: { id: z.string() },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
}, ({ id }) => run(() => ledger.deleteLedgerEntry(db, id)));

// ---------------- investment process: theses, review, snapshots, pre-trade check ----------------

const thesisKind = z.enum(['dividend', 'growth', 'value', 'cyclical', 'event', 'allocation', 'other'])
    .describe('dividend 存股, growth 成長, value 價值, cyclical 景氣循環, event 事件, allocation ETF 配置, other');

server.registerTool('list_theses', {
    title: 'List investment theses',
    description: '投資論點: why each position is owned, what would prove it wrong (invalidation), the review schedule and last verdict, the position now (from the trades) and what was realized while the thesis was open. Also lists held positions that have no open thesis. Ids are needed by save_thesis / review_thesis / close_thesis.',
    inputSchema: {
        status: z.enum(['open', 'idea', 'watching', 'active', 'closed', 'invalidated']).optional().describe('open = idea, watching or active'),
        market: market.optional(),
        ticker: z.string().optional(),
    },
    annotations: READ,
}, args => run(() => strategy.listTheses(db, args)));

server.registerTool('theses_due', {
    title: 'Theses due for review',
    description: 'Open theses whose review date has come (most overdue first), with the invalidation condition, the position, the last verdict and the dividend-health state. Check each against its invalidation condition.',
    inputSchema: { asOf: isoDate.optional().describe('Default today') },
    annotations: READ,
}, args => run(() => strategy.thesesDue(db, args)));

server.registerTool('performance_review', {
    title: 'Performance review for a period',
    description: '績效檢討: per-sell win rate, average win / loss, expectancy, profit factor, by market / thesis kind / sector; positions fully closed with holding days; dividends; process metrics (new positions with a thesis, buys saved with pre-trade warnings and how they turned out, theses reviewed on time, lessons written). TWD.',
    inputSchema: {
        period: z.enum(['week', 'month']).optional().describe('week = the last 7 days, month = this calendar month so far (default week)'),
        from: isoDate.optional().describe('Overrides period'),
        to: isoDate.optional().describe('Default today'),
    },
    annotations: READ,
}, args => run(() => strategy.performanceReviewTool(db, args)));

server.registerTool('dividend_health', {
    title: 'Dividend health (存股健檢)',
    description: 'OK / WARN / REVIEW per holding from the triggers T1 dividend cut, T2 payout over EPS, T5 falling EPS without dividend growth, T6 irregular payer, with the payout ratio and sector. A snapshot the app computes (see asOf / daysOld). Never a sell signal: REVIEW means the user should look again.',
    annotations: READ,
}, () => run(() => strategy.dividendHealthTool(db)));

server.registerTool('market_regime', {
    title: 'Market state per market',
    description: 'TW / US / JP index trend (bull, range, correction, bear) with a suggested ceiling for the stock share of that market\'s sleeve, against the actual share (holdings in that market vs cash in its currency). A snapshot the app computes (daysOld). A posture, not a signal.',
    annotations: READ,
}, () => run(() => strategy.marketRegimeTool(db)));

server.registerTool('rebalance_plan', {
    title: 'Rebalancing plan (再平衡)',
    description: 'Shares to buy / sell to bring the holdings to the target weights the user set in the app (策略工具 → 再平衡), acting only outside the tolerance band. mode "full" trades both ways; "buy" only spreads newMoneyTWD over what is short, selling nothing. Records nothing.',
    inputSchema: {
        mode: z.enum(['full', 'buy']).optional().describe('Default full, or buy when newMoneyTWD is given'),
        newMoneyTWD: z.number().positive().optional().describe('New money to invest, TWD'),
    },
    annotations: READ,
}, args => run(() => strategy.rebalancePlanTool(db, args)));

server.registerTool('pre_trade_check', {
    title: 'Pre-trade check',
    description: 'Run the app\'s pre-trade check on a proposed BUY before recording it: weight of the holding and its sector after the buy (broad-market ETFs listed in trade_rules.broadEtfs have their own cap and no sector), a new position without a thesis, buying back soon after a losing sell, averaging down while the thesis or dividend health is in doubt, a bear market, cash, and the loss at a stop vs the per-trade limit (settings trade_rules). Warnings never block.',
    inputSchema: {
        market,
        ticker: z.string(),
        price: z.number().positive(),
        quantity: z.number().positive(),
        fee: z.number().min(0).optional(),
        date: isoDate.optional(),
        stopPrice: z.number().positive().optional().describe('Planned stop; defaults to the thesis stop'),
        exchangeRate: z.number().positive().optional().describe('TWD per unit for US / JP; default the stored current rate'),
    },
    annotations: READ,
}, args => run(() => strategy.preTradeCheckTool(db, args)));

server.registerTool('save_thesis', {
    title: 'Save an investment thesis',
    description: 'Write a new thesis (market, ticker, kind, statement, invalidation required; one open thesis per security), or edit an open one by id: its fields, or a forward status move (idea → watching → active). Positions are never stored here; they come from the trades. Write in Traditional Chinese. Confirm with the user before calling.',
    inputSchema: {
        id: z.string().optional().describe('Existing thesis to edit; omit to create'),
        market: market.optional(),
        ticker: z.string().optional(),
        kind: thesisKind.optional(),
        statement: z.string().optional().describe('Why own it: what has to be true'),
        invalidation: z.string().optional().describe('What would prove the thesis wrong, concretely (e.g. 連兩年減配, 毛利率跌破 40%)'),
        status: z.enum(['idea', 'watching', 'active']).optional(),
        targetPrice: z.number().positive().nullable().optional().describe('null removes it'),
        stopPrice: z.number().positive().nullable().optional().describe('null removes it'),
        targetWeight: z.number().gt(0).max(1).nullable().optional().describe('Intended share of net worth as a fraction (10% = 0.1); null removes it'),
        reviewEveryDays: z.number().int().min(1).max(730).optional().describe('Default 90 for dividend / allocation, 14 for event, else 30'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, args => run(() => strategy.saveThesis(db, args)));

server.registerTool('review_thesis', {
    title: 'Record a thesis review',
    description: 'Record today\'s review of an open thesis and schedule the next one (OK keeps the cadence; WARN / REVIEW / BROKEN come back within 14 days). BROKEN does not close it or sell anything: ask the user, then close_thesis.',
    inputSchema: {
        id: z.string(),
        verdict: z.enum(['OK', 'WARN', 'REVIEW', 'BROKEN']).describe('OK 照計畫, WARN 留意, REVIEW 需要重新評估, BROKEN 論點已破'),
        note: z.string().optional(),
        nextReview: isoDate.optional().describe('Override the next review date'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, args => run(() => strategy.reviewThesisTool(db, args)));

server.registerTool('close_thesis', {
    title: 'Close an investment thesis',
    description: 'Finish a thesis: closed (position exited as planned) or invalidated (the thesis broke). Stores the outcome computed from the trades (realized P&L, dividends, return, holding days, XIRR) and the lessons. Does not sell anything. Ask the user for the lessons; confirm before calling.',
    inputSchema: {
        id: z.string(),
        status: z.enum(['closed', 'invalidated']),
        lessons: z.string().describe('What was learned, in the user\'s words'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, args => run(() => strategy.closeThesis(db, args)));

await server.connect(new StdioServerTransport());
console.error(`[sduck-mcp] ready (${dbPath})`);
