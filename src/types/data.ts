import type { Bond, ChatMessage, DailyNote, Market, Settlement, StockReport, StockSplit, Transaction } from './index';
import type { LedgerAccount, LedgerBudget, LedgerContact, LedgerEntry, LedgerRecurring, PiggyBank } from './ledger';
import type { RevenueGeoEntry } from '../utils/revenueGeo';
import type { NewsScope, NewsSummary } from '../utils/news';
import type { HoldingHealthEntry, MarketRegimeEntry, ProjectionSettings, RebalancePlanSettings, Thesis, TradeRules } from './strategy';
import { DEFAULT_PROJECTION, DEFAULT_REBALANCE, DEFAULT_TRADE_RULES } from './strategy';

// ------------------------------------------------------------
// Shape of the user-data store (SQLite, served by the dev middleware).
// Shared by the client (services/dataStore.ts) and the server
// (server/db/store.ts, server/mcp).
// ------------------------------------------------------------

/** Scalar/JSON settings kept in the `settings` table. */
export interface StoredSettings {
    cash_twd: number;
    cash_usd: number;
    cash_jpy: number;
    fx_usd: number;      // TWD per USD (manual or last refresh)
    fx_jpy: number;      // TWD per JPY
    risk_free: number;   // annual, decimal
    prices: Record<string, number>;     // ticker → last price (native currency)
    prev_close: Record<string, number>; // ticker → previous close
    last_refresh: number;               // ms epoch of the last quote refresh
    dark_mode: boolean;
    color_mode: 'TW' | 'US';            // TW = red up / green down
    advisor_provider: 'claude' | 'gemini'; // who answers the advisor chat
    advisor_claude_model: ClaudeModelChoice;   // 'default' = CLI default (or SDUCK_ADVISOR_MODEL)
    advisor_claude_effort: ClaudeEffortChoice; // 'default' = CLI default
    advisor_gemini_model: GeminiModelChoice;   // API-key path
    gemini_transport: GeminiTransport;         // agy = local Antigravity CLI (Google login), api = GEMINI_API_KEY
    agy_model: AgyModelChoice;                 // agy path: 'auto' = by task, or one model for all
    last_settlement: Settlement;  // the form's default for the next foreign trade
    auto_cash: boolean;           // new trades move the cash balance
    dividend_dismissed: Record<string, number>; // "<market>:<ticker>:<exDate>" → when it was dismissed
    revenue_geography: Record<string, RevenueGeoEntry>; // "<market>:<ticker>" → revenue split by region (AI estimate or manual)
    news_summary: Partial<Record<NewsScope, NewsSummary>>; // today's AI news digest per tab
    trade_rules: TradeRules;                         // pre-trade check limits
    holding_health: Record<string, HoldingHealthEntry>; // "<market>:<ticker>" → dividend health + sector (computed in the browser)
    market_regime: Partial<Record<Market, MarketRegimeEntry>>; // index trend per market (computed in the browser)
    rebalance: RebalancePlanSettings;                // target weights (策略工具 → 再平衡)
    projection: ProjectionSettings;                  // assumptions of 長期試算
    auto_backup: AutoBackupSettings;                 // scheduled backups (server/autoBackup.ts); never part of a backup itself
}


export interface AutoBackupSettings {
    enabled: boolean;
    /** Folder on this machine; `~` allowed */
    folder: string;
    everyHours: number;
    /** Newest backups kept (plus the last one of each recent month) */
    keep: number;
}

export const DEFAULT_AUTO_BACKUP: AutoBackupSettings = { enabled: false, folder: '', everyHours: 24, keep: 30 };

export interface BackupFile { name: string; at: number; bytes: number }

/** GET /api/data/backup */
export interface BackupStatus {
    resolvedFolder: string;
    /** Newest first */
    files: BackupFile[];
    nextAt: number | null;
    /** Why the last attempt failed, or why the folder can't be read */
    error: string | null;
    /** This machine can show a folder dialog */
    supportsPicker: boolean;
}

export const CLAUDE_MODEL_CHOICES = ['default', 'fable', 'opus', 'sonnet', 'haiku'] as const;
export const CLAUDE_EFFORT_CHOICES = ['default', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
/** Text models offered (and backing each other up, utils/modelFallback.ts). 2.5 is closed to new keys; Pro has no free quota. */
export const GEMINI_MODEL_CHOICES = [
    'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash',
    'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.1-pro-preview',
] as const;
/** Models used through the local agy CLI (slugs from `agy models`; they become CLI args). */
export const AGY_MODELS = ['gemini-4-neon-high', 'gemini-4-neon-medium', 'gemini-helium-high', 'gemini-helium-medium'] as const;
/** 'auto' = by task (AGY_TASK_MODELS in utils/modelFallback.ts); a model = that one for everything */
export const AGY_MODEL_CHOICES = ['auto', ...AGY_MODELS] as const;
export const GEMINI_TRANSPORTS = ['agy', 'api'] as const;
export type AgyModel = typeof AGY_MODELS[number];
export type AgyModelChoice = typeof AGY_MODEL_CHOICES[number];
export type GeminiTransport = typeof GEMINI_TRANSPORTS[number];
export type ClaudeModelChoice = typeof CLAUDE_MODEL_CHOICES[number];
export type ClaudeEffortChoice = typeof CLAUDE_EFFORT_CHOICES[number];
export type GeminiModelChoice = typeof GEMINI_MODEL_CHOICES[number];

export type SettingKey = keyof StoredSettings;

export const SETTING_DEFAULTS: StoredSettings = {
    cash_twd: 0,
    cash_usd: 0,
    cash_jpy: 0,
    fx_usd: 32.5,
    fx_jpy: 0.22,
    risk_free: 0.015,
    prices: {},
    prev_close: {},
    last_refresh: 0,
    dark_mode: false,
    color_mode: 'TW',
    advisor_provider: 'claude',
    advisor_claude_model: 'default',
    advisor_claude_effort: 'default',
    advisor_gemini_model: 'gemini-3.5-flash',
    gemini_transport: 'agy',
    agy_model: 'auto',
    last_settlement: 'FOREIGN',
    auto_cash: true,
    dividend_dismissed: {},
    revenue_geography: {},
    news_summary: {},
    trade_rules: DEFAULT_TRADE_RULES,
    holding_health: {},
    market_regime: {},
    rebalance: DEFAULT_REBALANCE,
    projection: DEFAULT_PROJECTION,
    auto_backup: DEFAULT_AUTO_BACKUP,
};

/** String settings and their allowed values. */
export const SETTING_CHOICES: Partial<Record<SettingKey, readonly string[]>> = {
    color_mode: ['TW', 'US'],
    advisor_provider: ['claude', 'gemini'],
    advisor_claude_model: CLAUDE_MODEL_CHOICES,
    advisor_claude_effort: CLAUDE_EFFORT_CHOICES,
    advisor_gemini_model: GEMINI_MODEL_CHOICES,
    gemini_transport: GEMINI_TRANSPORTS,
    agy_model: AGY_MODEL_CHOICES,
    last_settlement: ['TWD', 'FOREIGN'],
};

/** Row collections; future ledger tables get an entry here. */
export interface Collections {
    trades: Transaction;
    journalNotes: DailyNote;
    chatMessages: ChatMessage;
    stockReports: StoredStockReport;
    splits: StockSplit;
    bonds: Bond;
    ledgerAccounts: LedgerAccount;
    ledgerEntries: LedgerEntry;
    piggyBanks: PiggyBank;
    ledgerBudgets: LedgerBudget;
    ledgerContacts: LedgerContact;
    ledgerRecurring: LedgerRecurring;
    theses: Thesis;
}

/** A cached per-stock AI report; id = "<market>:<ticker>|<YYYY-MM-DD>". */
export interface StoredStockReport extends StockReport {
    id: string;
}

export type CollectionName = keyof Collections;

export interface DataSnapshot {
    /** Bumped by every committed change, from any process */
    rev: number;
    trades: Transaction[];
    journalNotes: DailyNote[];
    chatMessages: ChatMessage[];
    stockReports: StoredStockReport[];
    splits: StockSplit[];
    bonds: Bond[];
    ledgerAccounts: LedgerAccount[];
    ledgerEntries: LedgerEntry[];
    piggyBanks: PiggyBank[];
    ledgerBudgets: LedgerBudget[];
    ledgerContacts: LedgerContact[];
    ledgerRecurring: LedgerRecurring[];
    theses: Thesis[];
    settings: Partial<StoredSettings>;
}

export interface CollectionChanges<T> {
    upsert?: T[];
    delete?: string[];
}

export interface DataBatch {
    /** rev the client last loaded; a mismatch means someone else wrote */
    baseRev: number;
    trades?: CollectionChanges<Transaction>;
    journalNotes?: CollectionChanges<DailyNote>;
    chatMessages?: CollectionChanges<ChatMessage>;
    stockReports?: CollectionChanges<StoredStockReport>;
    splits?: CollectionChanges<StockSplit>;
    bonds?: CollectionChanges<Bond>;
    ledgerAccounts?: CollectionChanges<LedgerAccount>;
    ledgerEntries?: CollectionChanges<LedgerEntry>;
    piggyBanks?: CollectionChanges<PiggyBank>;
    ledgerBudgets?: CollectionChanges<LedgerBudget>;
    ledgerContacts?: CollectionChanges<LedgerContact>;
    ledgerRecurring?: CollectionChanges<LedgerRecurring>;
    theses?: CollectionChanges<Thesis>;
    settings?: Partial<StoredSettings>;
}

export interface DataBatchResult {
    rev: number;
    /** true when another writer committed after baseRev (client should reload) */
    conflict: boolean;
}

/** Full replace, used by backup restore and the one-time localStorage import.
 *  Omitted chat/report lists are left as they are. */
export interface DataImport {
    trades: Transaction[];
    journalNotes: DailyNote[];
    chatMessages?: ChatMessage[];
    stockReports?: StoredStockReport[];
    /** Omitted (older backups): the recorded splits / bond terms are kept */
    splits?: StockSplit[];
    bonds?: Bond[];
    /** The whole ledger (omitted: left as it is) */
    ledger?: LedgerData;
    /** Investment theses (omitted: left as they are) */
    theses?: Thesis[];
    settings: Partial<StoredSettings>;
}

export interface LedgerData {
    accounts: LedgerAccount[];
    entries: LedgerEntry[];
    piggyBanks: PiggyBank[];
    budgets: LedgerBudget[];
    contacts: LedgerContact[];
    /** Absent in backups made before fixed income / expenses existed */
    recurring?: LedgerRecurring[];
}
