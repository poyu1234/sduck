// ------------------------------------------------------------
// A persistent key → value cache with synchronous reads, for everything
// that is expensive to refetch or recompute: daily price series,
// whole-market tables, and computed results (backtests, per-stock
// analysis, sector history).
//
// IndexedDB holds the data (no 5 MB localStorage limit); `hydratePersistCache`
// copies it into memory once at startup, so hooks can read it synchronously
// while rendering. Writes go to memory at once and to IndexedDB in the
// background. Without IndexedDB (tests, private windows) it is a plain
// in-memory cache.
// ------------------------------------------------------------

export interface PersistEntry<T = unknown> {
    data: T;
    timestamp: number;
}

const DB_NAME = 'sduck_cache';
const STORE = 'entries';
/** Entries untouched for this long are dropped at startup. */
const MAX_AGE_MS = 14 * 86400000;
const MAX_ENTRIES = 600;

const memory = new Map<string, PersistEntry>();
let db: IDBDatabase | null = null;
let hydrated: Promise<void> | null = null;

function openDb(): Promise<IDBDatabase | null> {
    return new Promise(resolve => {
        try {
            if (typeof indexedDB === 'undefined') return resolve(null);
            const request = indexedDB.open(DB_NAME, 1);
            request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => resolve(null);
            request.onblocked = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
}

/** Which entries to keep: recent ones, newest first, up to the cap. */
export function pruneEntries<T extends { timestamp: number }>(entries: [string, T][], now: number, maxAge = MAX_AGE_MS, maxEntries = MAX_ENTRIES): { keep: [string, T][]; drop: string[] } {
    const sorted = [...entries].sort((a, b) => b[1].timestamp - a[1].timestamp);
    const keep = sorted.filter(([, e], i) => i < maxEntries && now - e.timestamp <= maxAge);
    const kept = new Set(keep.map(([k]) => k));
    return { keep, drop: sorted.filter(([k]) => !kept.has(k)).map(([k]) => k) };
}

/** Load the stored entries into memory. Call once before rendering; safe to call again. */
export function hydratePersistCache(): Promise<void> {
    hydrated ??= (async () => {
        db = await openDb();
        if (!db) return;
        const entries = await new Promise<[string, PersistEntry][]>(resolve => {
            const out: [string, PersistEntry][] = [];
            try {
                const cursor = db!.transaction(STORE, 'readonly').objectStore(STORE).openCursor();
                cursor.onsuccess = () => {
                    const c = cursor.result;
                    if (!c) return resolve(out);
                    const v = c.value as PersistEntry;
                    if (v && typeof v.timestamp === 'number') out.push([String(c.key), v]);
                    c.continue();
                };
                cursor.onerror = () => resolve(out);
            } catch {
                resolve(out);
            }
        });
        const { keep, drop } = pruneEntries(entries, Date.now());
        // Anything written before hydration finished is newer: keep it
        for (const [key, entry] of keep) if (!memory.has(key)) memory.set(key, entry);
        if (drop.length > 0) {
            try {
                const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
                drop.forEach(key => store.delete(key));
            } catch { /* pruning is best effort */ }
        }
    })();
    return hydrated;
}

export function persistGet<T>(key: string): PersistEntry<T> | undefined {
    return memory.get(key) as PersistEntry<T> | undefined;
}

/** The value if it was stored within `ttl` ms. */
export function persistFresh<T>(key: string, ttl: number, now = Date.now()): T | undefined {
    const entry = memory.get(key);
    return entry && now - entry.timestamp < ttl ? entry.data as T : undefined;
}

export function persistSet<T>(key: string, data: T, timestamp = Date.now()): void {
    const entry = { data, timestamp };
    memory.set(key, entry);
    if (!db) return;
    try {
        db.transaction(STORE, 'readwrite').objectStore(STORE).put(entry, key);
    } catch { /* memory still has it */ }
}

export function persistDelete(key: string): void {
    memory.delete(key);
    try { db?.transaction(STORE, 'readwrite').objectStore(STORE).delete(key); } catch { /* ignore */ }
}

/** Mark entries under a prefix as expired but keep their data (stale fallback). */
export function persistExpire(prefix: string): void {
    for (const [key, entry] of memory) {
        if (key.startsWith(prefix) && entry.timestamp !== 0) persistSet(key, entry.data, 0);
    }
}

/** Drop everything (the "clear caches" action). */
export function persistClear(): void {
    memory.clear();
    try { db?.transaction(STORE, 'readwrite').objectStore(STORE).clear(); } catch { /* ignore */ }
}

/** Short stable key for a long signature string (two 32-bit FNV-1a passes). */
export function hashKey(text: string): string {
    let a = 0x811c9dc5, b = 0x01000193;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 0x01000193);
        b = Math.imul(b ^ c, 0x811c9dc5) + i;
    }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36) + text.length.toString(36);
}

/**
 * A Map-like view for computed results keyed by an input signature
 * (backtests, per-stock analysis, sector history): the same get / has / set
 * the hooks used on their in-memory Maps, but surviving a reload.
 *
 * `last(group)` is the newest result whatever its inputs: something to show
 * at once while the current one is computed.
 */
export function resultCache<T>(prefix: string, ttl: number) {
    const keyOf = (signature: string) => `calc:${prefix}:${hashKey(signature)}`;
    return {
        get: (signature: string) => persistFresh<T>(keyOf(signature), ttl),
        has: (signature: string) => persistFresh<T>(keyOf(signature), ttl) !== undefined,
        set: (signature: string, value: T, group = '') => {
            persistSet(keyOf(signature), value);
            persistSet(`calc:${prefix}:last:${group}`, value);
        },
        last: (group = '') => persistGet<T>(`calc:${prefix}:last:${group}`)?.data,
    };
}
