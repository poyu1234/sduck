// ------------------------------------------------------------
// On-disk store for everything fetched from market-data upstreams:
//   responses — cached upstream bodies (gzip), served fresh or, when the
//               upstream fails, stale
//   bars      — daily OHLCV per symbol, kept for good and only extended
//
// A separate file from the user's data (node_modules/.cache/, rebuildable).
// It replaces one JSON file that was rewritten in full after every fetch.
// ------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

export interface CachedResponse { data: string; timestamp: number }

/** One daily bar; open / high / low / volume only where the source has them. */
export interface Bar { date: string; close: number; open?: number; high?: number; low?: number; volume?: number }

/** What is known about a symbol's stored bars. */
export interface SeriesMeta {
    symbol: string;
    source: string;
    /** History was requested from this date on (the first bar may be later: a young listing) */
    coveredFrom: string;
    checkedAt: number;
}

const DAY = 86400000;
/** Responses nobody asked for in this long are dropped at startup. */
const UNUSED_MS = 60 * DAY;

const SCHEMA = `
    CREATE TABLE IF NOT EXISTS responses (
        key     TEXT PRIMARY KEY,
        body    BLOB NOT NULL,
        ts      INTEGER NOT NULL,
        used_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bars (
        symbol TEXT NOT NULL, date TEXT NOT NULL,
        open REAL, high REAL, low REAL, close REAL NOT NULL, volume REAL,
        PRIMARY KEY (symbol, date)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS series (
        symbol TEXT PRIMARY KEY, source TEXT NOT NULL, covered_from TEXT NOT NULL, checked_at INTEGER NOT NULL
    );
`;

export class MarketCache {
    private db: DatabaseSync;

    constructor(file: string) {
        if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
        this.db = new DatabaseSync(file);
        this.db.exec('PRAGMA busy_timeout = 3000');
        if (file !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL');
        this.db.exec(SCHEMA);
    }

    getResponse(key: string, now = Date.now()): CachedResponse | undefined {
        const row = this.db.prepare('SELECT body, ts, used_at FROM responses WHERE key = ?').get(key) as { body: Uint8Array; ts: number; used_at: number } | undefined;
        if (!row) return undefined;
        // Once a day is precise enough for pruning, and keeps reads from writing
        if (now - row.used_at > DAY) this.db.prepare('UPDATE responses SET used_at = ? WHERE key = ?').run(now, key);
        return { data: gunzipSync(row.body).toString('utf8'), timestamp: row.ts };
    }

    setResponse(key: string, data: string, timestamp = Date.now()): void {
        this.db.prepare('INSERT INTO responses (key, body, ts, used_at) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET body = excluded.body, ts = excluded.ts, used_at = excluded.used_at')
            .run(key, gzipSync(data, { level: 3 }), timestamp, timestamp);
    }

    pruneResponses(now = Date.now()): number {
        return Number(this.db.prepare('DELETE FROM responses WHERE used_at < ?').run(now - UNUSED_MS).changes);
    }

    getSeriesMeta(symbol: string): SeriesMeta | undefined {
        const r = this.db.prepare('SELECT source, covered_from, checked_at FROM series WHERE symbol = ?').get(symbol) as { source: string; covered_from: string; checked_at: number } | undefined;
        return r && { symbol, source: r.source, coveredFrom: r.covered_from, checkedAt: r.checked_at };
    }

    /** Bars on or after `from`, oldest first. */
    getBars(symbol: string, from = ''): Bar[] {
        const rows = this.db.prepare('SELECT date, open, high, low, close, volume FROM bars WHERE symbol = ? AND date >= ? ORDER BY date').all(symbol, from) as Record<string, number | string | null>[];
        return rows.map(r => {
            const bar: Bar = { date: r.date as string, close: r.close as number };
            if (r.open !== null) bar.open = r.open as number;
            if (r.high !== null) bar.high = r.high as number;
            if (r.low !== null) bar.low = r.low as number;
            if (r.volume !== null) bar.volume = r.volume as number;
            return bar;
        });
    }

    /** Store bars and their meta in one transaction; `replace` drops the symbol's old bars first. */
    saveBars(meta: SeriesMeta, bars: Bar[], replace = false): void {
        this.db.exec('BEGIN IMMEDIATE');
        try {
            if (replace) this.db.prepare('DELETE FROM bars WHERE symbol = ?').run(meta.symbol);
            const insert = this.db.prepare(`INSERT INTO bars (symbol, date, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (symbol, date) DO UPDATE SET open = excluded.open, high = excluded.high, low = excluded.low, close = excluded.close, volume = excluded.volume`);
            for (const b of bars) insert.run(meta.symbol, b.date, b.open ?? null, b.high ?? null, b.low ?? null, b.close, b.volume ?? null);
            this.db.prepare(`INSERT INTO series (symbol, source, covered_from, checked_at) VALUES (?, ?, ?, ?)
                ON CONFLICT (symbol) DO UPDATE SET source = excluded.source, covered_from = excluded.covered_from, checked_at = excluded.checked_at`)
                .run(meta.symbol, meta.source, meta.coveredFrom, meta.checkedAt);
            this.db.exec('COMMIT');
        } catch (error) {
            this.db.exec('ROLLBACK');
            throw error;
        }
    }

    /**
     * One-time import of the old JSON cache. Price history goes to `onHistory`
     * instead: it was keyed by today's date (a new copy every day) and now
     * lives in `bars` (seedHistory).
     */
    importJson(file: string, onHistory?: (r: { url: string; data: string; timestamp: number }) => void, now = Date.now()): number {
        const count = (this.db.prepare('SELECT COUNT(*) AS n FROM responses').get() as { n: number }).n;
        if (count > 0) return 0;
        let entries: [string, { data?: unknown; statusCode?: number; timestamp?: number }][];
        try {
            entries = Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')));
        } catch {
            return 0;
        }
        let imported = 0;
        this.db.exec('BEGIN');
        for (const [key, e] of entries) {
            if (e.statusCode !== 200 || typeof e.data !== 'string' || typeof e.timestamp !== 'number') continue;
            if (/\/historical\?|\/finance\/chart\//.test(key)) { onHistory?.({ url: key, data: e.data, timestamp: e.timestamp }); continue; }
            if (now - e.timestamp > UNUSED_MS) continue;
            this.setResponse(key, e.data, e.timestamp);
            imported++;
        }
        this.db.exec('COMMIT');
        return imported;
    }

    close(): void { this.db.close(); }
}
