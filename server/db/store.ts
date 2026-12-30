// ------------------------------------------------------------
// Data access for the SQLite store. Pure functions over a DatabaseSync
// handle, shared by the HTTP data API (server/dataApi.ts) and the MCP
// server, and unit-tested against ':memory:'.
// ------------------------------------------------------------

import type { DatabaseSync } from 'node:sqlite';
import { isRevenueGeoEntry } from '../../src/utils/revenueGeo';
import { isNewsSummaryMap } from '../../src/utils/news';
import type { Bond, ChatMessage, DailyNote, StockSplit, Transaction } from '../../src/types';
import type { LedgerAccount, LedgerBudget, LedgerContact, LedgerCurrency, LedgerEntry, LedgerRecurring, PiggyBank } from '../../src/types/ledger';
import {
    PRE_TRADE_CODES, REVIEW_VERDICTS, THESIS_KINDS, THESIS_STATUSES,
    type HoldingHealthEntry, type MarketRegimeEntry, type PreTradeRecord, type Thesis, type ThesisOutcome, type TradeRules, type ProjectionSettings, type RebalancePlanSettings,
} from '../../src/types/strategy';
import {
    SETTING_CHOICES, SETTING_DEFAULTS,
    type CollectionChanges, type DataBatch, type DataBatchResult, type DataImport,
    type DataSnapshot, type AutoBackupSettings, type SettingKey, type StoredSettings, type StoredStockReport,
} from '../../src/types/data';

export class ValidationError extends Error {}

type Row = Record<string, unknown>;

/** Column mapping for one row collection (camelCase field ↔ snake_case column). */
interface CollectionDef<T> {
    table: string;
    /** [field, column]; the first is the primary key */
    columns: [keyof T & string, string][];
    /** fields stored as JSON text */
    json?: (keyof T & string)[];
    /** fields stored as 0/1 */
    bool?: (keyof T & string)[];
    /** nullable columns: NULL is read back as an absent field */
    optional?: (keyof T & string)[];
    validate: (item: unknown) => T;
    order: string;
}

const TYPES = new Set(['BUY', 'SELL', 'DIVIDEND', 'DEPOSIT', 'WITHDRAW']);
const MARKETS = new Set(['TW', 'US', 'JP']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const fail = (message: string): never => { throw new ValidationError(message); };
const finite = (v: unknown, field: string): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fail(`${field} must be a finite number`);
const text = (v: unknown, field: string): string => (typeof v === 'string' ? v : fail(`${field} must be a string`));

export function validateTrade(item: unknown): Transaction {
    if (!item || typeof item !== 'object') fail('trade must be an object');
    const r = item as Row;
    const id = text(r.id, 'id');
    if (!id) fail('id must not be empty');
    const date = text(r.date, 'date');
    if (!ISO_DATE.test(date)) fail(`date must be YYYY-MM-DD (got ${date})`);
    if (!TYPES.has(r.type as string)) fail(`unknown type ${String(r.type)}`);
    if (!MARKETS.has(r.market as string)) fail(`unknown market ${String(r.market)}`);
    const trade: Transaction = {
        id,
        date,
        type: r.type as Transaction['type'],
        market: r.market as Transaction['market'],
        ticker: text(r.ticker, 'ticker'),
        price: finite(r.price, 'price'),
        quantity: finite(r.quantity, 'quantity'),
        fee: r.fee === undefined ? 0 : finite(r.fee, 'fee'),
        tax: r.tax === undefined ? 0 : finite(r.tax, 'tax'),
        exchangeRate: r.exchangeRate === undefined ? 1 : finite(r.exchangeRate, 'exchangeRate'),
        note: r.note === undefined ? '' : text(r.note, 'note'),
        createdAt: r.createdAt === undefined ? Date.now() : finite(r.createdAt, 'createdAt'),
        ...(r.market !== 'TW' && (r.settlement === 'TWD' || r.settlement === 'FOREIGN') ? { settlement: r.settlement } : {}),
        cashApplied: r.cashApplied === true,
    };
    if (r.accruedInterest !== undefined && r.accruedInterest !== null) {
        const accrued = finite(r.accruedInterest, 'accruedInterest');
        if (accrued < 0) fail('accruedInterest must be >= 0');
        if (accrued > 0) trade.accruedInterest = accrued;
    }
    if (r.settlementAccountId !== undefined && r.settlementAccountId !== null && r.settlementAccountId !== '') {
        trade.settlementAccountId = text(r.settlementAccountId, 'settlementAccountId');
    }
    if (r.settlement !== undefined && r.settlement !== null && r.settlement !== 'TWD' && r.settlement !== 'FOREIGN') {
        fail(`unknown settlement ${String(r.settlement)}`);
    }
    if (r.preTrade !== undefined && r.preTrade !== null) trade.preTrade = validatePreTrade(r.preTrade);
    return trade;
}

export function validateNote(item: unknown): DailyNote {
    if (!item || typeof item !== 'object') fail('note must be an object');
    const r = item as Row;
    const date = text(r.date, 'date');
    if (!ISO_DATE.test(date)) fail(`date must be YYYY-MM-DD (got ${date})`);
    const now = Date.now();
    return {
        id: text(r.id, 'id'),
        date,
        content: text(r.content, 'content'),
        createdAt: r.createdAt === undefined ? now : finite(r.createdAt, 'createdAt'),
        updatedAt: r.updatedAt === undefined ? now : finite(r.updatedAt, 'updatedAt'),
    };
}

export function validateChatMessage(item: unknown): ChatMessage {
    if (!item || typeof item !== 'object') fail('chat message must be an object');
    const r = item as Row;
    if (r.role !== 'user' && r.role !== 'model') fail(`unknown role ${String(r.role)}`);
    return { id: text(r.id, 'id'), role: r.role as ChatMessage['role'], text: text(r.text, 'text'), ts: finite(r.ts, 'ts') };
}

export function validateStockReport(item: unknown): StoredStockReport {
    if (!item || typeof item !== 'object') fail('stock report must be an object');
    const r = item as Row;
    const sources = Array.isArray(r.sources) ? r.sources : fail('sources must be an array');
    return {
        id: text(r.id, 'id'),
        text: text(r.text, 'text'),
        sources: sources.map(s => {
            const o = (s ?? {}) as Row;
            return { title: text(o.title, 'source.title'), uri: text(o.uri, 'source.uri') };
        }),
        generatedAt: finite(r.generatedAt, 'generatedAt'),
    };
}

export function validateSplit(item: unknown): StockSplit {
    if (!item || typeof item !== 'object') fail('split must be an object');
    const r = item as Row;
    const date = text(r.date, 'date');
    if (!ISO_DATE.test(date)) fail(`date must be YYYY-MM-DD (got ${date})`);
    if (!MARKETS.has(r.market as string)) fail(`unknown market ${String(r.market)}`);
    const ratio = finite(r.ratio, 'ratio');
    if (!(ratio > 0)) fail('ratio must be > 0');
    const ticker = text(r.ticker, 'ticker').trim().toUpperCase();
    if (!ticker) fail('ticker must not be empty');
    return {
        id: text(r.id, 'id'),
        market: r.market as StockSplit['market'],
        ticker,
        date,
        ratio,
        note: r.note === undefined ? '' : text(r.note, 'note'),
        createdAt: r.createdAt === undefined ? Date.now() : finite(r.createdAt, 'createdAt'),
    };
}

const FREQUENCIES = new Set([0, 1, 2, 4, 12]);

export function validateBond(item: unknown): Bond {
    if (!item || typeof item !== 'object') fail('bond must be an object');
    const r = item as Row;
    if (!MARKETS.has(r.market as string)) fail(`unknown market ${String(r.market)}`);
    const ticker = text(r.ticker, 'ticker').trim().toUpperCase();
    if (!ticker) fail('ticker must not be empty');
    const couponRate = finite(r.couponRate, 'couponRate');
    if (couponRate < 0 || couponRate > 1) fail('couponRate is an annual decimal (4.25% = 0.0425)');
    const frequency = finite(r.frequency, 'frequency');
    if (!FREQUENCIES.has(frequency)) fail('frequency must be 0 (zero coupon), 1, 2, 4 or 12');
    const maturity = text(r.maturity, 'maturity');
    if (!ISO_DATE.test(maturity)) fail(`maturity must be YYYY-MM-DD (got ${maturity})`);
    const dayCount = (r.dayCount ?? 'ACT/ACT') as Bond['dayCount'];
    if (dayCount !== 'ACT/ACT' && dayCount !== '30/360') fail(`unknown dayCount ${String(dayCount)}`);
    const market = r.market as Bond['market'];
    return {
        // One row per security: the id is derived, so re-saving terms updates it
        id: `${market}:${ticker}`,
        market,
        ticker,
        name: r.name === undefined ? '' : text(r.name, 'name'),
        couponRate,
        frequency: frequency as Bond['frequency'],
        maturity,
        dayCount,
        note: r.note === undefined ? '' : text(r.note, 'note'),
        createdAt: r.createdAt === undefined ? Date.now() : finite(r.createdAt, 'createdAt'),
    };
}

// ---------------- ledger (生活記帳) ----------------

const CURRENCIES = new Set(['TWD', 'USD', 'JPY']);
const ACCOUNT_TYPE_SET = new Set(['cash', 'bank', 'credit_card', 'e_wallet', 'investment', 'other']);
const ENTRY_TYPE_SET = new Set(['expense', 'income', 'transfer', 'lend', 'collect', 'borrow', 'repay', 'writeoff', 'adjust', 'save']);
const LOCAL_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const optionalText = (v: unknown, field: string) => (v === undefined || v === null ? '' : text(v, field));
const optionalNumber = (v: unknown, field: string) => (v === undefined || v === null ? undefined : finite(v, field));
const currency = (v: unknown, field: string) => (CURRENCIES.has(v as string) ? (v as LedgerCurrency) : fail(`${field} must be TWD, USD or JPY`));

export function validateLedgerAccount(item: unknown): LedgerAccount {
    if (!item || typeof item !== 'object') fail('account must be an object');
    const r = item as Row;
    const name = text(r.name, 'name').trim();
    if (!name) fail('account name must not be empty');
    if (!ACCOUNT_TYPE_SET.has(r.type as string)) fail(`unknown account type ${String(r.type)}`);
    const linked = r.linkedMarket ?? undefined;
    if (linked !== undefined && !MARKETS.has(linked as string)) fail(`unknown linkedMarket ${String(linked)}`);
    const creditLimit = optionalNumber(r.creditLimit, 'creditLimit');
    return {
        id: text(r.id, 'id'),
        name,
        type: r.type as LedgerAccount['type'],
        currency: r.currency === undefined ? 'TWD' : currency(r.currency, 'currency'),
        openingBalance: r.openingBalance === undefined ? 0 : finite(r.openingBalance, 'openingBalance'),
        ...(creditLimit !== undefined ? { creditLimit } : {}),
        ...(linked !== undefined ? { linkedMarket: linked as LedgerAccount['linkedMarket'] } : {}),
        archived: r.archived === true,
        sortOrder: r.sortOrder === undefined ? 0 : finite(r.sortOrder, 'sortOrder'),
        note: optionalText(r.note, 'note'),
        createdAt: r.createdAt === undefined ? Date.now() : finite(r.createdAt, 'createdAt'),
    };
}

export function validateLedgerEntry(item: unknown): LedgerEntry {
    if (!item || typeof item !== 'object') fail('entry must be an object');
    const r = item as Row;
    const time = text(r.time, 'time');
    if (!LOCAL_TIME.test(time)) fail(`time must be "YYYY-MM-DD HH:MM:SS" (got ${time})`);
    if (!ENTRY_TYPE_SET.has(r.type as string)) fail(`unknown entry type ${String(r.type)}`);
    const type = r.type as LedgerEntry['type'];
    const amount = finite(r.amount, 'amount');
    if (!['adjust', 'save', 'writeoff'].includes(type) && amount < 0) fail(`${type} amount must be >= 0`);
    const accountId = optionalText(r.accountId, 'accountId') || undefined;
    const toAccountId = optionalText(r.toAccountId, 'toAccountId') || undefined;
    if (['expense', 'income', 'transfer', 'adjust'].includes(type) && !accountId) fail(`${type} needs accountId`);
    if (type === 'transfer') {
        if (!toAccountId) fail('transfer needs toAccountId');
        if (toAccountId === accountId) fail('transfer accounts must differ');
    }
    const counterparty = optionalText(r.counterparty, 'counterparty').trim();
    if (['lend', 'collect', 'borrow', 'repay', 'writeoff'].includes(type) && !counterparty) fail(`${type} needs counterparty`);
    const piggyBankId = optionalText(r.piggyBankId, 'piggyBankId') || undefined;
    if (type === 'save' && !piggyBankId) fail('save needs piggyBankId');
    const fee = r.fee === undefined || r.fee === null ? 0 : finite(r.fee, 'fee');
    if (fee < 0) fail('fee must be >= 0');
    const exchangeRate = optionalNumber(r.exchangeRate, 'exchangeRate');
    if (exchangeRate !== undefined && !(exchangeRate > 0)) fail('exchangeRate must be > 0');
    const toAmount = optionalNumber(r.toAmount, 'toAmount');
    const importKey = optionalText(r.importKey, 'importKey') || undefined;
    return {
        id: text(r.id, 'id'),
        time,
        type,
        ...(accountId ? { accountId } : {}),
        ...(toAccountId && type === 'transfer' ? { toAccountId } : {}),
        amount,
        ...(toAmount !== undefined && type === 'transfer' ? { toAmount } : {}),
        ...(r.toCurrency !== undefined && r.toCurrency !== null && type === 'transfer' ? { toCurrency: currency(r.toCurrency, 'toCurrency') } : {}),
        fee,
        currency: currency(r.currency, 'currency'),
        ...(exchangeRate !== undefined ? { exchangeRate } : {}),
        category: optionalText(r.category, 'category').trim(),
        subcategory: optionalText(r.subcategory, 'subcategory').trim(),
        counterparty,
        ...(piggyBankId ? { piggyBankId } : {}),
        note: optionalText(r.note, 'note'),
        excludeFromBudget: r.excludeFromBudget === true,
        ...(importKey ? { importKey } : {}),
        createdAt: r.createdAt === undefined ? Date.now() : finite(r.createdAt, 'createdAt'),
    };
}

export function validatePiggyBank(item: unknown): PiggyBank {
    if (!item || typeof item !== 'object') fail('piggy bank must be an object');
    const r = item as Row;
    const name = text(r.name, 'name').trim();
    if (!name) fail('piggy bank name must not be empty');
    const target = finite(r.target, 'target');
    if (target < 0) fail('target must be >= 0');
    const targetDate = optionalText(r.targetDate, 'targetDate') || undefined;
    if (targetDate && !ISO_DATE.test(targetDate)) fail('targetDate must be YYYY-MM-DD');
    const accountId = optionalText(r.accountId, 'accountId') || undefined;
    return {
        id: text(r.id, 'id'),
        name,
        target,
        currency: r.currency === undefined ? 'TWD' : currency(r.currency, 'currency'),
        ...(targetDate ? { targetDate } : {}),
        ...(accountId ? { accountId } : {}),
        archived: r.archived === true,
        note: optionalText(r.note, 'note'),
        createdAt: r.createdAt === undefined ? Date.now() : finite(r.createdAt, 'createdAt'),
    };
}

export function validateLedgerBudget(item: unknown): LedgerBudget {
    if (!item || typeof item !== 'object') fail('budget must be an object');
    const r = item as Row;
    const amount = finite(r.amount, 'amount');
    if (amount < 0) fail('budget amount must be >= 0');
    return {
        id: text(r.id, 'id'),
        category: optionalText(r.category, 'category').trim(),
        amount,
        createdAt: r.createdAt === undefined ? Date.now() : finite(r.createdAt, 'createdAt'),
    };
}

export function validateLedgerRecurring(item: unknown): LedgerRecurring {
    if (!item || typeof item !== 'object') fail('recurring item must be an object');
    const r = item as Row;
    const name = text(r.name, 'name').trim();
    if (!name) fail('recurring name must not be empty');
    if (r.type !== 'expense' && r.type !== 'income') fail('recurring type must be expense or income');
    const amount = finite(r.amount, 'amount');
    if (!(amount > 0)) fail('recurring amount must be > 0');
    if (r.frequency !== 'weekly' && r.frequency !== 'monthly' && r.frequency !== 'yearly') fail('frequency must be weekly, monthly or yearly');
    const interval = r.interval === undefined || r.interval === null ? 1 : finite(r.interval, 'interval');
    if (!Number.isInteger(interval) || interval < 1 || interval > 120) fail('interval must be a whole number from 1 to 120');
    const startDate = text(r.startDate, 'startDate');
    if (!ISO_DATE.test(startDate)) fail('startDate must be YYYY-MM-DD');
    const endDate = optionalText(r.endDate, 'endDate') || undefined;
    if (endDate && !ISO_DATE.test(endDate)) fail('endDate must be YYYY-MM-DD');
    const lastDate = optionalText(r.lastDate, 'lastDate') || undefined;
    if (lastDate && !ISO_DATE.test(lastDate)) fail('lastDate must be YYYY-MM-DD');
    const rawShares = r.shares === undefined || r.shares === null ? [] : r.shares;
    if (!Array.isArray(rawShares)) fail('shares must be an array');
    const shares = (rawShares as unknown[]).map(s => {
        const row = (s ?? {}) as Row;
        const share = finite(row.amount, 'share amount');
        if (!(share > 0)) fail('share amount must be > 0');
        const who = text(row.name, 'share name').trim();
        if (!who) fail('share name must not be empty');
        return { name: who, amount: share };
    });
    if (r.type === 'income' && shares.length > 0) fail('only expenses can be shared');
    if (shares.reduce((s, x) => s + x.amount, 0) > amount + 1e-6) fail('shares add up to more than the amount');
    const accountId = optionalText(r.accountId, 'accountId') || undefined;
    return {
        id: text(r.id, 'id'),
        name,
        type: r.type as LedgerRecurring['type'],
        amount,
        currency: r.currency === undefined ? 'TWD' : currency(r.currency, 'currency'),
        ...(accountId ? { accountId } : {}),
        category: optionalText(r.category, 'category').trim(),
        subcategory: optionalText(r.subcategory, 'subcategory').trim(),
        note: optionalText(r.note, 'note'),
        excludeFromBudget: r.excludeFromBudget === true,
        frequency: r.frequency as LedgerRecurring['frequency'],
        interval,
        startDate,
        ...(endDate ? { endDate } : {}),
        shares,
        ...(lastDate ? { lastDate } : {}),
        active: r.active !== false,
        createdAt: r.createdAt === undefined ? Date.now() : finite(r.createdAt, 'createdAt'),
    };
}

export function validateLedgerContact(item: unknown): LedgerContact {
    if (!item || typeof item !== 'object') fail('contact must be an object');
    const r = item as Row;
    const name = text(r.name, 'name').trim();
    if (!name) fail('contact name must not be empty');
    if (r.kind !== undefined && r.kind !== 'person' && r.kind !== 'group') fail(`unknown contact kind ${String(r.kind)}`);
    const members = r.members === undefined || r.members === null ? [] : r.members;
    if (!Array.isArray(members) || !members.every(m => typeof m === 'string')) fail('members must be an array of names');
    return {
        id: text(r.id, 'id'),
        name,
        kind: (r.kind ?? 'person') as LedgerContact['kind'],
        members: (members as string[]).map(m => m.trim()).filter(Boolean),
        archived: r.archived === true,
        note: optionalText(r.note, 'note'),
        createdAt: r.createdAt === undefined ? Date.now() : finite(r.createdAt, 'createdAt'),
    };
}

// ---------------- investment process (theses, pre-trade check) ----------------

const PRE_TRADE_SET = new Set<string>(PRE_TRADE_CODES);

export function validatePreTrade(v: unknown): PreTradeRecord {
    if (!v || typeof v !== 'object' || !Array.isArray((v as Row).warnings)) fail('preTrade must be { warnings: [...] }');
    const warnings = ((v as Row).warnings as unknown[]).map(w => (PRE_TRADE_SET.has(w as string) ? w as PreTradeRecord['warnings'][number] : fail(`unknown pre-trade warning ${String(w)}`)));
    return { warnings: [...new Set(warnings)] };
}

const optionalDate = (v: unknown, field: string): string | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    const s = text(v, field);
    return ISO_DATE.test(s) ? s : fail(`${field} must be YYYY-MM-DD (got ${s})`);
};
const optionalPositive = (v: unknown, field: string): number | undefined => {
    const n = optionalNumber(v, field);
    if (n !== undefined && !(n > 0)) fail(`${field} must be > 0`);
    return n;
};
const nullableNumber = (v: unknown, field: string): number | null => (v === undefined || v === null ? null : finite(v, field));

function validateOutcome(v: unknown): ThesisOutcome {
    if (!v || typeof v !== 'object') fail('outcome must be an object');
    const r = v as Row;
    return {
        realizedPLTWD: finite(r.realizedPLTWD ?? 0, 'outcome.realizedPLTWD'),
        dividendsTWD: finite(r.dividendsTWD ?? 0, 'outcome.dividendsTWD'),
        returnPct: nullableNumber(r.returnPct, 'outcome.returnPct'),
        holdingDays: nullableNumber(r.holdingDays, 'outcome.holdingDays'),
        xirr: nullableNumber(r.xirr, 'outcome.xirr'),
        mae: nullableNumber(r.mae, 'outcome.mae'),
        mfe: nullableNumber(r.mfe, 'outcome.mfe'),
        lessons: optionalText(r.lessons, 'outcome.lessons'),
    };
}

export function validateThesis(item: unknown): Thesis {
    if (!item || typeof item !== 'object') fail('thesis must be an object');
    const r = item as Row;
    if (!MARKETS.has(r.market as string)) fail(`unknown market ${String(r.market)}`);
    const ticker = text(r.ticker, 'ticker').trim().toUpperCase();
    if (!ticker) fail('ticker must not be empty');
    if (!(THESIS_KINDS as readonly string[]).includes(r.kind as string)) fail(`kind must be one of ${THESIS_KINDS.join(', ')}`);
    if (!(THESIS_STATUSES as readonly string[]).includes(r.status as string)) fail(`status must be one of ${THESIS_STATUSES.join(', ')}`);
    const statement = text(r.statement, 'statement').trim();
    if (!statement) fail('statement must not be empty');
    const invalidation = text(r.invalidation, 'invalidation').trim();
    if (!invalidation) fail('invalidation must not be empty: a thesis needs a condition that would prove it wrong');
    const reviewEveryDays = r.reviewEveryDays === undefined || r.reviewEveryDays === null ? 30 : finite(r.reviewEveryDays, 'reviewEveryDays');
    if (!Number.isInteger(reviewEveryDays) || reviewEveryDays < 1 || reviewEveryDays > 730) fail('reviewEveryDays must be a whole number from 1 to 730');
    const targetWeight = optionalNumber(r.targetWeight, 'targetWeight');
    if (targetWeight !== undefined && !(targetWeight > 0 && targetWeight <= 1)) fail('targetWeight is a fraction of net worth (10% = 0.1)');
    const rawReviews = r.reviews === undefined || r.reviews === null ? [] : r.reviews;
    if (!Array.isArray(rawReviews)) fail('reviews must be an array');
    const reviews = (rawReviews as unknown[]).map(x => {
        const o = (x ?? {}) as Row;
        const date = text(o.date, 'review.date');
        if (!ISO_DATE.test(date)) fail('review.date must be YYYY-MM-DD');
        if (!(REVIEW_VERDICTS as readonly string[]).includes(o.verdict as string)) fail(`review.verdict must be one of ${REVIEW_VERDICTS.join(', ')}`);
        return { date, verdict: o.verdict as Thesis['reviews'][number]['verdict'], note: optionalText(o.note, 'review.note') };
    });
    const status = r.status as Thesis['status'];
    const targetPrice = optionalPositive(r.targetPrice, 'targetPrice');
    const stopPrice = optionalPositive(r.stopPrice, 'stopPrice');
    const nextReview = optionalDate(r.nextReview, 'nextReview');
    const openedAt = optionalDate(r.openedAt, 'openedAt');
    const closedAt = optionalDate(r.closedAt, 'closedAt');
    const terminal = status === 'closed' || status === 'invalidated';
    if (terminal && !closedAt) fail(`a ${status} thesis needs closedAt`);
    return {
        id: text(r.id, 'id'),
        market: r.market as Thesis['market'],
        ticker,
        kind: r.kind as Thesis['kind'],
        status,
        statement,
        invalidation,
        ...(targetPrice !== undefined ? { targetPrice } : {}),
        ...(stopPrice !== undefined ? { stopPrice } : {}),
        ...(targetWeight !== undefined ? { targetWeight } : {}),
        reviewEveryDays,
        // A finished thesis has nothing left to review
        ...(nextReview && !terminal ? { nextReview } : {}),
        ...(openedAt ? { openedAt } : {}),
        ...(closedAt && terminal ? { closedAt } : {}),
        reviews,
        ...(r.outcome !== undefined && r.outcome !== null ? { outcome: validateOutcome(r.outcome) } : {}),
        createdAt: r.createdAt === undefined ? Date.now() : finite(r.createdAt, 'createdAt'),
    };
}

export const COLLECTIONS = {
    trades: {
        table: 'trades',
        columns: [
            ['id', 'id'], ['date', 'date'], ['type', 'type'], ['market', 'market'], ['ticker', 'ticker'],
            ['price', 'price'], ['quantity', 'quantity'], ['fee', 'fee'], ['tax', 'tax'],
            ['exchangeRate', 'exchange_rate'], ['note', 'note'], ['createdAt', 'created_at'],
            ['settlement', 'settlement'], ['cashApplied', 'cash_applied'], ['accruedInterest', 'accrued_interest'], ['settlementAccountId', 'settlement_account_id'],
            ['preTrade', 'pre_trade'],
        ],
        json: ['preTrade'],
        bool: ['cashApplied'],
        optional: ['settlement', 'accruedInterest', 'settlementAccountId', 'preTrade'],
        validate: validateTrade,
        order: 'date, created_at',
    } satisfies CollectionDef<Transaction>,
    journalNotes: {
        table: 'journal_notes',
        columns: [['id', 'id'], ['date', 'date'], ['content', 'content'], ['createdAt', 'created_at'], ['updatedAt', 'updated_at']],
        validate: validateNote,
        order: 'date, created_at',
    } satisfies CollectionDef<DailyNote>,
    chatMessages: {
        table: 'chat_messages',
        columns: [['id', 'id'], ['role', 'role'], ['text', 'text'], ['ts', 'ts']],
        validate: validateChatMessage,
        order: 'ts',
    } satisfies CollectionDef<ChatMessage>,
    stockReports: {
        table: 'stock_reports',
        columns: [['id', 'id'], ['text', 'text'], ['sources', 'sources'], ['generatedAt', 'generated_at']],
        json: ['sources'],
        validate: validateStockReport,
        order: 'generated_at',
    } satisfies CollectionDef<StoredStockReport>,
    splits: {
        table: 'stock_splits',
        columns: [['id', 'id'], ['market', 'market'], ['ticker', 'ticker'], ['date', 'date'], ['ratio', 'ratio'], ['note', 'note'], ['createdAt', 'created_at']],
        validate: validateSplit,
        order: 'date',
    } satisfies CollectionDef<StockSplit>,
    bonds: {
        table: 'bonds',
        columns: [
            ['id', 'id'], ['market', 'market'], ['ticker', 'ticker'], ['name', 'name'],
            ['couponRate', 'coupon_rate'], ['frequency', 'frequency'], ['maturity', 'maturity'],
            ['dayCount', 'day_count'], ['note', 'note'], ['createdAt', 'created_at'],
        ],
        validate: validateBond,
        order: 'maturity',
    } satisfies CollectionDef<Bond>,
    ledgerAccounts: {
        table: 'ledger_accounts',
        columns: [
            ['id', 'id'], ['name', 'name'], ['type', 'type'], ['currency', 'currency'],
            ['openingBalance', 'opening_balance'], ['creditLimit', 'credit_limit'], ['linkedMarket', 'linked_market'],
            ['archived', 'archived'], ['sortOrder', 'sort_order'], ['note', 'note'], ['createdAt', 'created_at'],
        ],
        bool: ['archived'],
        optional: ['creditLimit', 'linkedMarket'],
        validate: validateLedgerAccount,
        order: 'sort_order, created_at',
    } satisfies CollectionDef<LedgerAccount>,
    ledgerEntries: {
        table: 'ledger_entries',
        columns: [
            ['id', 'id'], ['time', 'time'], ['type', 'type'], ['accountId', 'account_id'], ['toAccountId', 'to_account_id'],
            ['amount', 'amount'], ['toAmount', 'to_amount'], ['toCurrency', 'to_currency'], ['fee', 'fee'],
            ['currency', 'currency'], ['exchangeRate', 'exchange_rate'], ['category', 'category'], ['subcategory', 'subcategory'],
            ['counterparty', 'counterparty'], ['piggyBankId', 'piggy_bank_id'], ['note', 'note'],
            ['excludeFromBudget', 'exclude_from_budget'], ['importKey', 'import_key'], ['createdAt', 'created_at'],
        ],
        bool: ['excludeFromBudget'],
        optional: ['accountId', 'toAccountId', 'toAmount', 'toCurrency', 'exchangeRate', 'piggyBankId', 'importKey'],
        validate: validateLedgerEntry,
        order: 'time, created_at',
    } satisfies CollectionDef<LedgerEntry>,
    piggyBanks: {
        table: 'piggy_banks',
        columns: [
            ['id', 'id'], ['name', 'name'], ['target', 'target'], ['currency', 'currency'], ['targetDate', 'target_date'],
            ['accountId', 'account_id'], ['archived', 'archived'], ['note', 'note'], ['createdAt', 'created_at'],
        ],
        bool: ['archived'],
        optional: ['targetDate', 'accountId'],
        validate: validatePiggyBank,
        order: 'created_at',
    } satisfies CollectionDef<PiggyBank>,
    ledgerBudgets: {
        table: 'ledger_budgets',
        columns: [['id', 'id'], ['category', 'category'], ['amount', 'amount'], ['createdAt', 'created_at']],
        validate: validateLedgerBudget,
        order: 'category',
    } satisfies CollectionDef<LedgerBudget>,
    ledgerContacts: {
        table: 'ledger_contacts',
        columns: [
            ['id', 'id'], ['name', 'name'], ['kind', 'kind'], ['members', 'members'],
            ['archived', 'archived'], ['note', 'note'], ['createdAt', 'created_at'],
        ],
        json: ['members'],
        bool: ['archived'],
        validate: validateLedgerContact,
        order: 'name',
    } satisfies CollectionDef<LedgerContact>,
    ledgerRecurring: {
        table: 'ledger_recurring',
        columns: [
            ['id', 'id'], ['name', 'name'], ['type', 'type'], ['amount', 'amount'], ['currency', 'currency'],
            ['accountId', 'account_id'], ['category', 'category'], ['subcategory', 'subcategory'], ['note', 'note'],
            ['excludeFromBudget', 'exclude_from_budget'], ['frequency', 'frequency'], ['interval', 'interval'],
            ['startDate', 'start_date'], ['endDate', 'end_date'], ['shares', 'shares'], ['lastDate', 'last_date'],
            ['active', 'active'], ['createdAt', 'created_at'],
        ],
        json: ['shares'],
        bool: ['excludeFromBudget', 'active'],
        optional: ['accountId', 'endDate', 'lastDate'],
        validate: validateLedgerRecurring,
        order: 'created_at',
    } satisfies CollectionDef<LedgerRecurring>,
    theses: {
        table: 'theses',
        columns: [
            ['id', 'id'], ['market', 'market'], ['ticker', 'ticker'], ['kind', 'kind'], ['status', 'status'],
            ['statement', 'statement'], ['invalidation', 'invalidation'], ['targetPrice', 'target_price'],
            ['stopPrice', 'stop_price'], ['targetWeight', 'target_weight'], ['reviewEveryDays', 'review_every_days'],
            ['nextReview', 'next_review'], ['openedAt', 'opened_at'], ['closedAt', 'closed_at'],
            ['reviews', 'reviews'], ['outcome', 'outcome'], ['createdAt', 'created_at'],
        ],
        json: ['reviews', 'outcome'],
        optional: ['targetPrice', 'stopPrice', 'targetWeight', 'nextReview', 'openedAt', 'closedAt', 'outcome'],
        validate: validateThesis,
        order: 'created_at',
    } satisfies CollectionDef<Thesis>,
};

const COLLECTION_NAMES = Object.keys(COLLECTIONS) as (keyof typeof COLLECTIONS)[];

function listRows<T>(db: DatabaseSync, def: CollectionDef<T>): T[] {
    const select = def.columns.map(([field, column]) => `${column} AS "${field}"`).join(', ');
    const rows = db.prepare(`SELECT ${select} FROM ${def.table} ORDER BY ${def.order}`).all() as Row[];
    for (const row of rows) {
        for (const field of def.json ?? []) {
            try { row[field] = JSON.parse(row[field] as string); } catch { row[field] = null; }
        }
        for (const field of def.bool ?? []) row[field] = row[field] === 1;
        for (const field of def.optional ?? []) if (row[field] === null) delete row[field];
    }
    return rows as T[];
}

function applyChanges<T>(db: DatabaseSync, def: CollectionDef<T>, changes: CollectionChanges<unknown> | undefined): void {
    if (!changes) return;
    const now = Date.now();
    if (changes.upsert?.length) {
        const columns = def.columns.map(([, column]) => column);
        const hasUpdatedAt = columns.includes('updated_at');
        const allColumns = hasUpdatedAt ? columns : [...columns, 'updated_at'];
        const placeholders = allColumns.map(() => '?').join(', ');
        const updates = allColumns.slice(1).map(c => `${c} = excluded.${c}`).join(', ');
        const stmt = db.prepare(
            `INSERT INTO ${def.table} (${allColumns.join(', ')}) VALUES (${placeholders})
             ON CONFLICT(${columns[0]}) DO UPDATE SET ${updates}`
        );
        for (const raw of changes.upsert) {
            const item = def.validate(raw) as Row;
            const values = def.columns.map(([field]) => {
                const v = item[field];
                if (def.json?.includes(field)) return v === undefined || v === null ? null : JSON.stringify(v);
                if (def.bool?.includes(field)) return v ? 1 : 0;
                return (v ?? null) as string | number | null;
            });
            stmt.run(...(hasUpdatedAt ? values : [...values, now]));
        }
    }
    if (changes.delete?.length) {
        const stmt = db.prepare(`DELETE FROM ${def.table} WHERE ${def.columns[0][1]} = ?`);
        for (const id of changes.delete) stmt.run(text(id, 'id'));
    }
}

// ---------------- settings ----------------

const isNumberRecord = (v: unknown): v is Record<string, number> =>
    !!v && typeof v === 'object' && !Array.isArray(v)
    && Object.values(v as Row).every(x => typeof x === 'number' && Number.isFinite(x));

const isPlainObject = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
/** Settings whose values are objects of structured entries, not plain numbers. */
const OBJECT_SETTINGS: Partial<Record<SettingKey, (v: unknown) => boolean>> = {
    revenue_geography: v => isPlainObject(v) && Object.values(v).every(isRevenueGeoEntry),
    news_summary: isNewsSummaryMap,
    trade_rules: isTradeRules,
    holding_health: v => isPlainObject(v) && Object.values(v).every(isHoldingHealthEntry),
    rebalance: isRebalance,
    projection: isProjection,
    auto_backup: isAutoBackup,
    market_regime: v => isPlainObject(v)
        && Object.entries(v).every(([market, entry]) => MARKETS.has(market) && isMarketRegimeEntry(entry)),
};

function isTradeRules(v: unknown): v is TradeRules {
    if (!isPlainObject(v)) return false;
    const fraction = (x: unknown) => typeof x === 'number' && x > 0 && x <= 1;
    // maxBroadEtfWeight / broadEtfs came later: optional, defaults fill them in
    const broadOk = v.maxBroadEtfWeight === undefined || fraction(v.maxBroadEtfWeight);
    const listOk = v.broadEtfs === undefined || (Array.isArray(v.broadEtfs) && v.broadEtfs.length <= 200
        && v.broadEtfs.every(k => typeof k === 'string' && /^(TW|US|JP):[A-Z0-9.-]{1,20}$/.test(k)));
    return fraction(v.maxPositionWeight) && fraction(v.maxSectorWeight) && fraction(v.maxRiskPerTrade) && broadOk && listOk
        && typeof v.requireThesis === 'boolean'
        && typeof v.revengeDays === 'number' && Number.isInteger(v.revengeDays) && v.revengeDays >= 0 && v.revengeDays <= 90;
}

const inRange = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

function isRebalance(v: unknown): v is RebalancePlanSettings {
    if (!isPlainObject(v) || !isPlainObject(v.targets)) return false;
    const targets = Object.entries(v.targets);
    return targets.length <= 500
        && targets.every(([key, w]) => /^(TW|US|JP):\S{1,40}$/.test(key) && inRange(w, 0, 1))
        && targets.reduce((sum, [, w]) => sum + (w as number), 0) <= 1.0001
        && inRange(v.band, 0, 0.5) && typeof v.includeCash === 'boolean';
}

function isProjection(v: unknown): v is ProjectionSettings {
    return isPlainObject(v) && inRange(v.years, 1, 60) && inRange(v.monthlyTWD, -1e8, 1e8) && inRange(v.annualReturn, -0.5, 0.5)
        && inRange(v.volatility, 0, 1) && inRange(v.inflation, -0.1, 0.3) && inRange(v.goalTWD, 0, 1e12);
}

function isAutoBackup(v: unknown): v is AutoBackupSettings {
    return isPlainObject(v) && typeof v.enabled === 'boolean' && typeof v.folder === 'string' && v.folder.length <= 1000 && !v.folder.includes('\0')
        && inRange(v.everyHours, 1, 24 * 31) && Number.isInteger(v.keep) && inRange(v.keep, 1, 1000);
}

function isHoldingHealthEntry(v: unknown): v is HoldingHealthEntry {
    if (!isPlainObject(v)) return false;
    return ['OK', 'WARN', 'REVIEW'].includes(v.state as string)
        && Array.isArray(v.findings)
        && v.findings.every(f => isPlainObject(f) && typeof f.trigger === 'string' && (f.level === 'WARN' || f.level === 'REVIEW') && typeof f.message === 'string')
        && typeof v.asOf === 'string' && ISO_DATE.test(v.asOf);
}

function isMarketRegimeEntry(v: unknown): v is MarketRegimeEntry {
    if (!isPlainObject(v)) return false;
    const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
    return ['bull', 'range', 'correction', 'bear'].includes(v.state as string)
        && typeof v.symbol === 'string'
        && ['ceiling', 'close', 'ma50', 'ma200', 'slope200', 'drawdown', 'vol20'].every(k => num(v[k]))
        && typeof v.date === 'string' && typeof v.asOf === 'string';
}

function validateSetting(key: string, value: unknown): void {
    if (!(key in SETTING_DEFAULTS)) fail(`unknown setting ${key}`);
    const choices = SETTING_CHOICES[key as SettingKey];
    if (choices) {
        if (!choices.includes(value as string)) fail(`${key} must be one of ${choices.join(', ')}`);
        return;
    }
    const expected = SETTING_DEFAULTS[key as SettingKey];
    if (typeof expected === 'number') finite(value, key);
    else if (typeof expected === 'boolean') { if (typeof value !== 'boolean') fail(`${key} must be a boolean`); }
    else if (OBJECT_SETTINGS[key as SettingKey]) { if (!OBJECT_SETTINGS[key as SettingKey]!(value)) fail(`${key} has an invalid entry`); }
    else if (!isNumberRecord(value)) fail(`${key} must be an object of numbers`);
}

export function readSettings(db: DatabaseSync): Partial<StoredSettings> {
    const out: Row = {};
    for (const { key, value } of db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]) {
        try { out[key] = JSON.parse(value); } catch { /* skip a corrupt value */ }
    }
    return out as Partial<StoredSettings>;
}

export function readSetting<K extends SettingKey>(db: DatabaseSync, key: K): StoredSettings[K] {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return SETTING_DEFAULTS[key];
    try { return JSON.parse(row.value); } catch { return SETTING_DEFAULTS[key]; }
}

function writeSettings(db: DatabaseSync, settings: Partial<StoredSettings> | undefined): void {
    if (!settings) return;
    const stmt = db.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );
    for (const [key, value] of Object.entries(settings)) {
        validateSetting(key, value);
        stmt.run(key, JSON.stringify(value), Date.now());
    }
}

// ---------------- whole-store operations ----------------

export const getRev = (db: DatabaseSync): number =>
    (db.prepare(`SELECT value FROM meta WHERE key = 'rev'`).get() as { value: number }).value;

/** Run `fn` in a write transaction (IMMEDIATE: takes the write lock up front,
 *  so a rev read inside it can't race another process's commit). */
export function inWriteTransaction<T>(db: DatabaseSync, fn: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
        const result = fn();
        db.exec('COMMIT');
        return result;
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

export function readSnapshot(db: DatabaseSync): DataSnapshot {
    return {
        rev: getRev(db),
        trades: listRows(db, COLLECTIONS.trades),
        journalNotes: listRows(db, COLLECTIONS.journalNotes),
        chatMessages: listRows(db, COLLECTIONS.chatMessages),
        stockReports: listRows(db, COLLECTIONS.stockReports),
        splits: listRows(db, COLLECTIONS.splits),
        bonds: listRows(db, COLLECTIONS.bonds),
        ledgerAccounts: listRows(db, COLLECTIONS.ledgerAccounts),
        ledgerEntries: listRows(db, COLLECTIONS.ledgerEntries),
        piggyBanks: listRows(db, COLLECTIONS.piggyBanks),
        ledgerBudgets: listRows(db, COLLECTIONS.ledgerBudgets),
        ledgerContacts: listRows(db, COLLECTIONS.ledgerContacts),
        ledgerRecurring: listRows(db, COLLECTIONS.ledgerRecurring),
        theses: listRows(db, COLLECTIONS.theses),
        settings: readSettings(db),
    };
}

export function isEmpty(db: DatabaseSync): boolean {
    const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    return count('trades') === 0 && count('journal_notes') === 0 && count('settings') === 0;
}

export function applyBatch(db: DatabaseSync, batch: DataBatch): DataBatchResult {
    return inWriteTransaction(db, () => {
        const conflict = getRev(db) !== batch.baseRev;
        for (const name of COLLECTION_NAMES) applyChanges(db, COLLECTIONS[name] as CollectionDef<unknown>, batch[name]);
        writeSettings(db, batch.settings);
        return { rev: getRev(db), conflict };
    });
}

/** Replace everything with `data` (backup restore, first-run import). */
export function importAll(db: DatabaseSync, data: DataImport): number {
    return inWriteTransaction(db, () => {
        db.exec('DELETE FROM trades; DELETE FROM journal_notes;');
        applyChanges(db, COLLECTIONS.trades, { upsert: data.trades });
        applyChanges(db, COLLECTIONS.journalNotes, { upsert: data.journalNotes });
        if (data.chatMessages) {
            db.exec('DELETE FROM chat_messages');
            applyChanges(db, COLLECTIONS.chatMessages, { upsert: data.chatMessages });
        }
        if (data.splits) {
            db.exec('DELETE FROM stock_splits');
            applyChanges(db, COLLECTIONS.splits, { upsert: data.splits });
        }
        if (data.bonds) {
            db.exec('DELETE FROM bonds');
            applyChanges(db, COLLECTIONS.bonds, { upsert: data.bonds });
        }
        // The ledger only travels in backups that carry it; an older backup leaves it alone
        if (data.ledger) {
            db.exec('DELETE FROM ledger_entries; DELETE FROM ledger_accounts; DELETE FROM piggy_banks; DELETE FROM ledger_budgets; DELETE FROM ledger_contacts;');
            applyChanges(db, COLLECTIONS.ledgerAccounts, { upsert: data.ledger.accounts });
            applyChanges(db, COLLECTIONS.ledgerEntries, { upsert: data.ledger.entries });
            applyChanges(db, COLLECTIONS.piggyBanks, { upsert: data.ledger.piggyBanks });
            applyChanges(db, COLLECTIONS.ledgerBudgets, { upsert: data.ledger.budgets });
            applyChanges(db, COLLECTIONS.ledgerContacts, { upsert: data.ledger.contacts });
            // Backups from before fixed income / expenses existed leave them alone
            if (data.ledger.recurring) {
                db.exec('DELETE FROM ledger_recurring');
                applyChanges(db, COLLECTIONS.ledgerRecurring, { upsert: data.ledger.recurring });
            }
        }
        if (data.theses) {
            db.exec('DELETE FROM theses');
            applyChanges(db, COLLECTIONS.theses, { upsert: data.theses });
        }
        if (data.stockReports) {
            db.exec('DELETE FROM stock_reports');
            applyChanges(db, COLLECTIONS.stockReports, { upsert: data.stockReports });
        }
        writeSettings(db, data.settings);
        return getRev(db);
    });
}

/** "Reset all data": trades, notes, cash and quotes. FX and preferences stay. */
export function resetData(db: DatabaseSync): number {
    return inWriteTransaction(db, () => {
        db.exec(`DELETE FROM trades; DELETE FROM journal_notes; DELETE FROM theses;
                 DELETE FROM settings WHERE key IN ('cash_twd', 'cash_usd', 'cash_jpy', 'prices', 'prev_close', 'last_refresh');`);
        return getRev(db);
    });
}
