import type { Bond, ChatMessage, DailyNote, StockReport, StockSplit, Transaction } from '../types';
import type { DataImport, DataSnapshot, LedgerData, SettingKey, StoredSettings, StoredStockReport } from '../types/data';
import type { Thesis } from '../types/strategy';
import { SETTING_CHOICES, SETTING_DEFAULTS } from '../types/data';

// ------------------------------------------------------------
// Backup format v2 — everything the user typed in, not just the
// transaction list. Old backups (a bare transactions array) are
// still accepted on import.
// ------------------------------------------------------------

export interface BackupV2 {
    version: 2;
    exportedAt: string;
    transactions: Transaction[];
    dailyNotes: DailyNote[];
    cash: { TWD: number; USD: number; JPY: number };
    fx: { USD: number; JPY: number };
    prices: Record<string, number>;
    settings: { darkMode?: boolean; colorMode?: 'TW' | 'US'; riskFree?: number };
    /** Absent in older backups (restoring one keeps the recorded splits / bond terms) */
    splits?: StockSplit[];
    bonds?: Bond[];
    /** 生活記帳 (absent in older backups) */
    ledger?: LedgerData;
    /** Investment theses (absent in older backups: restoring one keeps them) */
    theses?: Thesis[];
    /** Rules and choices the user set (absent in older backups: kept as they are) */
    preferences?: Partial<StoredSettings>;
}

/** Settings worth carrying in a backup besides cash, FX, prices and display.
 *  Not auto_backup (a path on one machine) nor what the app computes again. */
const PREFERENCE_KEYS = [
    'trade_rules', 'rebalance', 'projection', 'auto_cash', 'last_settlement', 'dividend_dismissed', 'revenue_geography',
    'advisor_provider', 'advisor_claude_model', 'advisor_claude_effort', 'advisor_gemini_model', 'gemini_transport', 'agy_model',
] as const satisfies readonly SettingKey[];

function pickPreferences(source: Partial<Record<SettingKey, unknown>>): Partial<StoredSettings> {
    const out: Partial<Record<SettingKey, unknown>> = {};
    for (const key of PREFERENCE_KEYS) {
        const value = source[key];
        // A choice this version doesn't offer (a retired model) would fail the whole restore
        if (value === undefined || (SETTING_CHOICES[key] && !SETTING_CHOICES[key].includes(value as string))) continue;
        out[key] = value;
    }
    return out as Partial<StoredSettings>;
}

export type ParsedBackup =
    | { kind: 'v2'; data: BackupV2 }
    | { kind: 'legacy'; transactions: Transaction[] };

/** localStorage keys that held user data before the SQLite store. Read
 *  only for the one-time import and as the error screen's last resort.
 *  (sduck_theme is still written, as a mirror for the loading screen.) */
export const STORAGE_KEYS = {
    transactions: 'sduck_transactions',
    dailyNotes: 'sduck_daily_notes',
    cashTWD: 'sduck_cash_twd',
    cashUSD: 'sduck_cash_usd',
    cashJPY: 'sduck_cash_jpy',
    fxUSD: 'sduck_fx_rate',
    fxJPY: 'sduck_fx_rate_jpy',
    prices: 'sduck_prices',
    darkMode: 'sduck_theme',
    colorMode: 'sduck_color_mode',
    riskFree: 'sduck_risk_free',
    prevClose: 'sduck_prev_close',
    lastRefresh: 'sduck_last_refresh',
    chat: 'sduck_chat',
    stockReports: 'sduck_stock_reports',
} as const;

/** Caches that are safe to drop — they refill from the network. */
export const REBUILDABLE_KEYS = ['sduck_api_cache', 'sduck_stock_reports', 'sduck_view'];

type BackupInput = Omit<BackupV2, 'version' | 'exportedAt'>;

export function buildBackup(input: BackupInput, now: Date = new Date()): BackupV2 {
    return { version: 2, exportedAt: now.toISOString(), ...input };
}

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

const isTransaction = (t: unknown): t is Transaction => {
    if (!t || typeof t !== 'object') return false;
    const r = t as Record<string, unknown>;
    return typeof r.id === 'string' && typeof r.date === 'string' && typeof r.type === 'string'
        && typeof r.ticker === 'string' && typeof r.price === 'number' && typeof r.quantity === 'number';
};

const isNote = (n: unknown): n is DailyNote => {
    if (!n || typeof n !== 'object') return false;
    const r = n as Record<string, unknown>;
    return typeof r.id === 'string' && typeof r.date === 'string' && typeof r.content === 'string';
};

const isLedger = (v: unknown): v is LedgerData => {
    const l = v as Record<string, unknown> | null;
    return !!l && typeof l === 'object' && ['accounts', 'entries', 'piggyBanks', 'budgets', 'contacts'].every(k => Array.isArray(l[k]));
};

/** Validate an imported backup file. Throws with a user-facing message. */
export function parseBackup(json: unknown): ParsedBackup {
    if (Array.isArray(json)) {
        if (!json.every(isTransaction)) throw new Error('舊版備份格式錯誤：部分交易缺少必要欄位。');
        return { kind: 'legacy', transactions: json };
    }
    if (!json || typeof json !== 'object') throw new Error('不是有效的備份檔。');

    const r = json as Record<string, unknown>;
    if (r.version !== 2) throw new Error(`不支援的備份版本：${String(r.version)}`);
    if (!Array.isArray(r.transactions) || !r.transactions.every(isTransaction)) {
        throw new Error('備份檔的交易資料格式錯誤。');
    }

    const cash = (r.cash ?? {}) as Record<string, unknown>;
    const fx = (r.fx ?? {}) as Record<string, unknown>;
    const settings = (r.settings ?? {}) as Record<string, unknown>;
    const prices: Record<string, number> = {};
    if (r.prices && typeof r.prices === 'object') {
        for (const [k, v] of Object.entries(r.prices as Record<string, unknown>)) {
            if (typeof v === 'number' && Number.isFinite(v)) prices[k] = v;
        }
    }

    return {
        kind: 'v2',
        data: {
            version: 2,
            exportedAt: typeof r.exportedAt === 'string' ? r.exportedAt : '',
            transactions: r.transactions,
            dailyNotes: Array.isArray(r.dailyNotes) ? r.dailyNotes.filter(isNote) : [],
            cash: { TWD: num(cash.TWD, 0), USD: num(cash.USD, 0), JPY: num(cash.JPY, 0) },
            fx: { USD: num(fx.USD, 32.5), JPY: num(fx.JPY, 0.22) },
            prices,
            settings: {
                darkMode: typeof settings.darkMode === 'boolean' ? settings.darkMode : undefined,
                colorMode: settings.colorMode === 'TW' || settings.colorMode === 'US' ? settings.colorMode : undefined,
                riskFree: typeof settings.riskFree === 'number' ? settings.riskFree : undefined,
            },
            // Rows are validated by the store on import
            ...(Array.isArray(r.splits) ? { splits: r.splits as StockSplit[] } : {}),
            ...(Array.isArray(r.bonds) ? { bonds: r.bonds as Bond[] } : {}),
            ...(isLedger(r.ledger) ? { ledger: r.ledger } : {}),
            ...(Array.isArray(r.theses) ? { theses: r.theses as Thesis[] } : {}),
            ...(r.preferences && typeof r.preferences === 'object' ? { preferences: pickPreferences(r.preferences as Partial<StoredSettings>) } : {}),
        },
    };
}

/** Build a backup straight from storage — used by the error screen, where
 *  React state may be unusable. Corrupted entries fall back to empty. */
export function readBackupFromStorage(storage: Pick<Storage, 'getItem'>, now: Date = new Date()): BackupV2 {
    const read = <T,>(key: string, fallback: T): T => {
        try {
            const raw = storage.getItem(key);
            return raw === null ? fallback : (JSON.parse(raw) as T);
        } catch {
            return fallback;
        }
    };
    const k = STORAGE_KEYS;
    return buildBackup({
        transactions: read<Transaction[]>(k.transactions, []),
        dailyNotes: read<DailyNote[]>(k.dailyNotes, []),
        cash: { TWD: read(k.cashTWD, 0), USD: read(k.cashUSD, 0), JPY: read(k.cashJPY, 0) },
        fx: { USD: read(k.fxUSD, 32.5), JPY: read(k.fxJPY, 0.22) },
        prices: read<Record<string, number>>(k.prices, {}),
        settings: {
            darkMode: read<boolean | undefined>(k.darkMode, undefined),
            colorMode: read<'TW' | 'US' | undefined>(k.colorMode, undefined),
            riskFree: read<number | undefined>(k.riskFree, undefined),
        },
    }, now);
}

// ------------------------------------------------------------
// Conversions between backups, the SQLite store, and the
// pre-SQLite localStorage layout.
// ------------------------------------------------------------

/** Backup file from a store snapshot. */
export function backupFromSnapshot(
    snapshot: Pick<DataSnapshot, 'trades' | 'journalNotes' | 'settings'>
        & Partial<Pick<DataSnapshot, 'splits' | 'bonds' | 'ledgerAccounts' | 'ledgerEntries' | 'piggyBanks' | 'ledgerBudgets' | 'ledgerContacts' | 'ledgerRecurring' | 'theses'>>,
    now: Date = new Date()
): BackupV2 {
    const s = { ...SETTING_DEFAULTS, ...snapshot.settings };
    const preferences = pickPreferences(snapshot.settings);
    return buildBackup({
        transactions: snapshot.trades,
        dailyNotes: snapshot.journalNotes,
        cash: { TWD: s.cash_twd, USD: s.cash_usd, JPY: s.cash_jpy },
        fx: { USD: s.fx_usd, JPY: s.fx_jpy },
        prices: s.prices,
        settings: { darkMode: s.dark_mode, colorMode: s.color_mode, riskFree: s.risk_free },
        ...(snapshot.splits ? { splits: snapshot.splits } : {}),
        ...(snapshot.bonds ? { bonds: snapshot.bonds } : {}),
        ...(snapshot.ledgerAccounts ? {
            ledger: {
                accounts: snapshot.ledgerAccounts,
                entries: snapshot.ledgerEntries ?? [],
                piggyBanks: snapshot.piggyBanks ?? [],
                budgets: snapshot.ledgerBudgets ?? [],
                contacts: snapshot.ledgerContacts ?? [],
                recurring: snapshot.ledgerRecurring ?? [],
            },
        } : {}),
        ...(snapshot.theses ? { theses: snapshot.theses } : {}),
        ...(Object.keys(preferences).length > 0 ? { preferences } : {}),
    }, now);
}

/** Store contents for a restored v2 backup (replaces trades and notes). */
export function importFromBackup(data: BackupV2): DataImport {
    const settings: Partial<StoredSettings> = {
        ...data.preferences,
        cash_twd: data.cash.TWD,
        cash_usd: data.cash.USD,
        cash_jpy: data.cash.JPY,
        fx_usd: data.fx.USD,
        fx_jpy: data.fx.JPY,
        prices: data.prices,
    };
    if (data.settings.riskFree !== undefined) settings.risk_free = data.settings.riskFree;
    if (data.settings.darkMode !== undefined) settings.dark_mode = data.settings.darkMode;
    if (data.settings.colorMode !== undefined) settings.color_mode = data.settings.colorMode;
    return {
        trades: data.transactions, journalNotes: data.dailyNotes, settings,
        ...(data.splits ? { splits: data.splits } : {}),
        ...(data.bonds ? { bonds: data.bonds } : {}),
        ...(data.ledger ? { ledger: data.ledger } : {}),
        ...(data.theses ? { theses: data.theses } : {}),
    };
}

/**
 * The pre-SQLite localStorage data as a store import, or null when this
 * browser holds none. Includes the old single-object cash format.
 */
export function importFromLocalStorage(storage: Pick<Storage, 'getItem'>): DataImport | null {
    const k = STORAGE_KEYS;
    const has = (key: string) => storage.getItem(key) !== null;
    if (![k.transactions, k.dailyNotes, k.cashTWD, k.cashUSD, k.cashJPY, k.prices, 'sduck_manual_cash'].some(has)) return null;

    const read = <T,>(key: string, fallback: T): T => {
        try {
            const raw = storage.getItem(key);
            return raw === null ? fallback : (JSON.parse(raw) as T);
        } catch {
            return fallback;
        }
    };
    const data = importFromBackup(readBackupFromStorage(storage));
    if (!has(k.cashTWD) && has('sduck_manual_cash')) {
        const old = read<{ TWD?: number; USD?: number; JPY?: number }>('sduck_manual_cash', {});
        const fx = data.settings.fx_usd ?? SETTING_DEFAULTS.fx_usd;
        const fxJPY = data.settings.fx_jpy ?? SETTING_DEFAULTS.fx_jpy;
        data.settings.cash_twd = Math.round((old.TWD || 0) + (old.USD || 0) * fx + (old.JPY || 0) * fxJPY);
    }
    const riskFree = read<number | undefined>(k.riskFree, undefined);
    if (typeof riskFree === 'number') data.settings.risk_free = riskFree;
    const prevClose = read<Record<string, number>>(k.prevClose, {});
    if (Object.keys(prevClose).length > 0) data.settings.prev_close = prevClose;
    const lastRefresh = read<number>(k.lastRefresh, 0);
    if (lastRefresh > 0) data.settings.last_refresh = lastRefresh;

    // Chat and AI reports predate ids; derive stable ones so a re-import dedups
    const chat = read<unknown>(k.chat, []);
    data.chatMessages = (Array.isArray(chat) ? chat as Partial<ChatMessage>[] : [])
        .filter(m => (m.role === 'user' || m.role === 'model') && typeof m.text === 'string' && typeof m.ts === 'number')
        .map((m, i) => ({ id: m.id ?? `legacy-${m.ts}-${i}`, role: m.role!, text: m.text!, ts: m.ts! }));
    const reports = read<Record<string, Partial<StockReport>>>(k.stockReports, {});
    data.stockReports = Object.entries(reports && typeof reports === 'object' ? reports : {})
        .filter(([, r]) => typeof r?.text === 'string' && typeof r.generatedAt === 'number')
        .map(([id, r]): StoredStockReport => ({ id, text: r.text!, sources: Array.isArray(r.sources) ? r.sources : [], generatedAt: r.generatedAt! }));
    return data;
}
