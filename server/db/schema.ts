// ------------------------------------------------------------
// SQLite schema for the user's data (data/sduck.db).
//
// The web app (through the Vite middleware) and the MCP server open the
// same file from separate processes; WAL mode lets them read while the
// other writes, and busy_timeout makes a writer wait instead of failing.
//
// Migrations run in order and are tracked in PRAGMA user_version. Never
// edit a shipped migration — append a new one (e.g. the ledger tables
// for day-to-day bookkeeping).
// ------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

/** Tables whose changes bump `meta.rev` (migration 1; later ones add their own). */
const V1_TABLES = ['trades', 'journal_notes', 'settings'];

const revTriggers = (table: string) => ['INSERT', 'UPDATE', 'DELETE'].map(op => `
    CREATE TRIGGER ${table}_rev_${op.toLowerCase()} AFTER ${op} ON ${table}
    BEGIN UPDATE meta SET value = value + 1 WHERE key = 'rev'; END;`).join('\n');

export const MIGRATIONS: string[] = [
    // 1 — investment trades, journal notes, key-value settings
    `
    CREATE TABLE meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
    INSERT INTO meta (key, value) VALUES ('rev', 0);

    -- Investment transactions (the app's Transaction type). Named "trades"
    -- so the future bookkeeping ledger can have its own entries table.
    CREATE TABLE trades (
        id            TEXT PRIMARY KEY,
        date          TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        type          TEXT NOT NULL CHECK (type IN ('BUY', 'SELL', 'DIVIDEND', 'DEPOSIT', 'WITHDRAW')),
        market        TEXT NOT NULL CHECK (market IN ('TW', 'US', 'JP')),
        ticker        TEXT NOT NULL,
        price         REAL NOT NULL,
        quantity      REAL NOT NULL,
        fee           REAL NOT NULL DEFAULT 0,
        tax           REAL NOT NULL DEFAULT 0,
        exchange_rate REAL NOT NULL DEFAULT 1, -- TWD per unit of the trade currency
        note          TEXT NOT NULL DEFAULT '',
        created_at    INTEGER NOT NULL,       -- ms epoch
        updated_at    INTEGER NOT NULL
    );
    CREATE INDEX trades_date ON trades (date);
    CREATE INDEX trades_ticker ON trades (market, ticker);

    CREATE TABLE journal_notes (
        id         TEXT PRIMARY KEY,
        date       TEXT NOT NULL,
        content    TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE INDEX journal_notes_date ON journal_notes (date);

    -- Small scalar/JSON values: cash, FX, quotes, preferences (see SETTING_KEYS)
    CREATE TABLE settings (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL, -- JSON
        updated_at INTEGER NOT NULL
    );
    ${V1_TABLES.map(revTriggers).join('\n')}
    `,

    // 2 — advisor chat history and per-stock AI reports, so every browser
    // on this machine sees the same conversation and reuses paid reports
    `
    CREATE TABLE chat_messages (
        id   TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK (role IN ('user', 'model')),
        text TEXT NOT NULL,
        ts   INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE INDEX chat_messages_ts ON chat_messages (ts);

    -- id = "<market>:<ticker>|<YYYY-MM-DD>"; one report per holding per day
    CREATE TABLE stock_reports (
        id           TEXT PRIMARY KEY,
        text         TEXT NOT NULL,
        sources      TEXT NOT NULL DEFAULT '[]', -- JSON [{ title, uri }]
        generated_at INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
    );
    ${['chat_messages', 'stock_reports'].map(revTriggers).join('\n')}
    `,

    // 3 — settlement currency of foreign trades, and whether a trade moved
    // the cash balance when it was recorded (so edits/deletes can undo it)
    `
    ALTER TABLE trades ADD COLUMN settlement TEXT CHECK (settlement IN ('TWD', 'FOREIGN'));
    ALTER TABLE trades ADD COLUMN cash_applied INTEGER NOT NULL DEFAULT 0;
    `,

    // 4 — stock splits (ex-date + ratio); the engine restates earlier trades in new shares
    `
    CREATE TABLE stock_splits (
        id         TEXT PRIMARY KEY,
        market     TEXT NOT NULL CHECK (market IN ('TW', 'US', 'JP')),
        ticker     TEXT NOT NULL,
        date       TEXT NOT NULL,
        ratio      REAL NOT NULL CHECK (ratio > 0),
        note       TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (market, ticker, date)
    );
    ${revTriggers('stock_splits')}
    `,

    // 5 — individual bonds: their terms, and the accrued interest (前手息)
    // paid or received on a bond trade (trades keep quantity = face value,
    // price = clean price per 1 of face)
    `
    CREATE TABLE bonds (
        id          TEXT PRIMARY KEY,           -- "<market>:<ticker>"
        market      TEXT NOT NULL CHECK (market IN ('TW', 'US', 'JP')),
        ticker      TEXT NOT NULL,
        name        TEXT NOT NULL DEFAULT '',
        coupon_rate REAL NOT NULL CHECK (coupon_rate >= 0),       -- annual, decimal
        frequency   INTEGER NOT NULL CHECK (frequency IN (0, 1, 2, 4, 12)),
        maturity    TEXT NOT NULL,
        day_count   TEXT NOT NULL DEFAULT 'ACT/ACT' CHECK (day_count IN ('ACT/ACT', '30/360')),
        note        TEXT NOT NULL DEFAULT '',
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL,
        UNIQUE (market, ticker)
    );
    ${revTriggers('bonds')}
    ALTER TABLE trades ADD COLUMN accrued_interest REAL;
    `,

    // 6 — day-to-day bookkeeping (生活記帳): accounts, entries, budgets,
    // piggy banks and the people / groups money is lent to or borrowed from
    `
    CREATE TABLE ledger_accounts (
        id              TEXT PRIMARY KEY,
        name            TEXT NOT NULL,
        type            TEXT NOT NULL CHECK (type IN ('cash', 'bank', 'credit_card', 'e_wallet', 'investment', 'other')),
        currency        TEXT NOT NULL DEFAULT 'TWD' CHECK (currency IN ('TWD', 'USD', 'JPY')),
        opening_balance REAL NOT NULL DEFAULT 0,
        credit_limit    REAL,
        linked_market   TEXT CHECK (linked_market IN ('TW', 'US', 'JP')),
        archived        INTEGER NOT NULL DEFAULT 0,
        sort_order      INTEGER NOT NULL DEFAULT 0,
        note            TEXT NOT NULL DEFAULT '',
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL
    );

    CREATE TABLE ledger_entries (
        id                  TEXT PRIMARY KEY,
        time                TEXT NOT NULL,      -- local "YYYY-MM-DD HH:MM:SS"
        type                TEXT NOT NULL CHECK (type IN ('expense', 'income', 'transfer', 'lend', 'collect', 'borrow', 'repay', 'writeoff', 'adjust', 'save')),
        account_id          TEXT,
        to_account_id       TEXT,
        amount              REAL NOT NULL,
        to_amount           REAL,
        to_currency         TEXT CHECK (to_currency IN ('TWD', 'USD', 'JPY')),
        fee                 REAL NOT NULL DEFAULT 0,
        currency            TEXT NOT NULL CHECK (currency IN ('TWD', 'USD', 'JPY')),
        exchange_rate       REAL,               -- TWD per unit of currency
        category            TEXT NOT NULL DEFAULT '',
        subcategory         TEXT NOT NULL DEFAULT '',
        counterparty        TEXT NOT NULL DEFAULT '',
        piggy_bank_id       TEXT,
        note                TEXT NOT NULL DEFAULT '',
        exclude_from_budget INTEGER NOT NULL DEFAULT 0,
        import_key          TEXT,
        created_at          INTEGER NOT NULL,
        updated_at          INTEGER NOT NULL
    );
    CREATE INDEX ledger_entries_time ON ledger_entries (time);
    CREATE INDEX ledger_entries_account ON ledger_entries (account_id);
    CREATE UNIQUE INDEX ledger_entries_import_key ON ledger_entries (import_key) WHERE import_key IS NOT NULL;

    CREATE TABLE piggy_banks (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        target      REAL NOT NULL,
        currency    TEXT NOT NULL DEFAULT 'TWD' CHECK (currency IN ('TWD', 'USD', 'JPY')),
        target_date TEXT,
        account_id  TEXT,
        archived    INTEGER NOT NULL DEFAULT 0,
        note        TEXT NOT NULL DEFAULT '',
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
    );

    -- Monthly budgets in TWD; category '' = overall
    CREATE TABLE ledger_budgets (
        id         TEXT PRIMARY KEY,
        category   TEXT NOT NULL UNIQUE,
        amount     REAL NOT NULL CHECK (amount >= 0),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );

    CREATE TABLE ledger_contacts (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL UNIQUE,
        kind       TEXT NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'group')),
        members    TEXT NOT NULL DEFAULT '[]',   -- JSON array of names
        archived   INTEGER NOT NULL DEFAULT 0,
        note       TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    ${['ledger_accounts', 'ledger_entries', 'piggy_banks', 'ledger_budgets', 'ledger_contacts'].map(revTriggers).join('\n')}
    `,

    // 7 — the ledger account a trade was settled from / into (生活記帳 sync)
    `
    ALTER TABLE trades ADD COLUMN settlement_account_id TEXT;
    `,

    // 8 — fixed income / expenses (薪資、訂閱…): the app asks when one is due
    `
    CREATE TABLE ledger_recurring (
        id                  TEXT PRIMARY KEY,
        name                TEXT NOT NULL,
        type                TEXT NOT NULL CHECK (type IN ('expense', 'income')),
        amount              REAL NOT NULL CHECK (amount > 0),
        currency            TEXT NOT NULL DEFAULT 'TWD',
        account_id          TEXT,
        category            TEXT NOT NULL DEFAULT '',
        subcategory         TEXT NOT NULL DEFAULT '',
        note                TEXT NOT NULL DEFAULT '',
        exclude_from_budget INTEGER NOT NULL DEFAULT 0,
        frequency           TEXT NOT NULL CHECK (frequency IN ('weekly', 'monthly', 'yearly')),
        interval            INTEGER NOT NULL DEFAULT 1 CHECK (interval >= 1),
        start_date          TEXT NOT NULL,
        end_date            TEXT,
        shares              TEXT NOT NULL DEFAULT '[]',   -- JSON [{ name, amount }]: paid for others
        last_date           TEXT,                          -- last occurrence recorded or skipped
        active              INTEGER NOT NULL DEFAULT 1,
        created_at          INTEGER NOT NULL,
        updated_at          INTEGER NOT NULL
    );
    ${revTriggers('ledger_recurring')}
    `,

    // 9 — investment theses (why a holding is owned, what would break it,
    // when to look again) and the pre-trade check a BUY was saved with.
    // Positions are never stored here: they come from the trades.
    `
    CREATE TABLE theses (
        id                TEXT PRIMARY KEY,
        market            TEXT NOT NULL CHECK (market IN ('TW', 'US', 'JP')),
        ticker            TEXT NOT NULL,
        kind              TEXT NOT NULL,
        status            TEXT NOT NULL CHECK (status IN ('idea', 'watching', 'active', 'closed', 'invalidated')),
        statement         TEXT NOT NULL,
        invalidation      TEXT NOT NULL,
        target_price      REAL,
        stop_price        REAL,
        target_weight     REAL,
        review_every_days INTEGER NOT NULL DEFAULT 30,
        next_review       TEXT,
        opened_at         TEXT,
        closed_at         TEXT,
        reviews           TEXT NOT NULL DEFAULT '[]', -- JSON [{ date, verdict, note }]
        outcome           TEXT,                       -- JSON, set when closed / invalidated
        created_at        INTEGER NOT NULL,
        updated_at        INTEGER NOT NULL
    );
    CREATE INDEX theses_ticker ON theses (market, ticker);
    ${revTriggers('theses')}
    ALTER TABLE trades ADD COLUMN pre_trade TEXT; -- JSON { warnings: [...] }
    `,
];

/** Default database file; SDUCK_DB overrides it (tests, a scratch copy). */
export function defaultDbPath(projectRoot: string): string {
    return process.env.SDUCK_DB ? path.resolve(process.env.SDUCK_DB) : path.join(projectRoot, 'data', 'sduck.db');
}

export function migrate(db: DatabaseSync): void {
    const current = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    for (let v = current; v < MIGRATIONS.length; v++) {
        db.exec('BEGIN');
        try {
            db.exec(MIGRATIONS[v]);
            db.exec(`PRAGMA user_version = ${v + 1}`);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    }
}

/** Open (creating if needed) and migrate. ':memory:' works for tests. */
export function openDatabase(file: string, { readOnly = false }: { readOnly?: boolean } = {}): DatabaseSync {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file, { readOnly });
    db.exec('PRAGMA busy_timeout = 5000');
    if (!readOnly) {
        if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
        migrate(db);
    }
    return db;
}
