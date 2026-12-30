// ------------------------------------------------------------
// Which API-cache entries are worth persisting to localStorage.
//
// localStorage (~5MB) is shared with the user's transactions, so
// a cache that fills it makes *data* writes fail. Only small,
// per-symbol entries are persisted; bulky ones (daily series,
// whole-market tables) stay in memory — the API gateway's
// disk cache serves them instantly after a reload anyway.
// ------------------------------------------------------------

export const PERSISTED_PREFIXES = ['price:', 'fx:', 'fx_hist:', 'details:', 'symsearch:', 'news:', 'bond_terms:'];

export const MAX_PERSISTED_BYTES = 1_500_000;

/** Persistable subset of the cache, newest first, capped at `maxBytes`
 *  of serialized size. */
export function filterPersistableCache<T extends { timestamp: number }>(
    entries: Iterable<[string, T]>,
    maxBytes: number = MAX_PERSISTED_BYTES
): Record<string, T> {
    const kept = [...entries]
        .filter(([key]) => PERSISTED_PREFIXES.some(p => key.startsWith(p)))
        .sort((a, b) => b[1].timestamp - a[1].timestamp);

    const out: Record<string, T> = {};
    let size = 2; // "{}"
    for (const [key, value] of kept) {
        const len = JSON.stringify(key).length + JSON.stringify(value).length + 2;
        if (size + len > maxBytes) continue;
        out[key] = value;
        size += len;
    }
    return out;
}
