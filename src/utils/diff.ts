/**
 * Row-level changes between two versions of an id-keyed list, so a state
 * update can be sent as upserts/deletes instead of overwriting the whole
 * table (which would clobber rows another writer — the MCP server, another
 * tab — added in the meantime). Unchanged rows are compared by reference
 * first, then by value.
 */
export function diffById<T extends { id: string }>(prev: readonly T[], next: readonly T[]): { upsert: T[]; delete: string[] } {
    const before = new Map(prev.map(item => [item.id, item]));
    const upsert: T[] = [];
    const seen = new Set<string>();
    for (const item of next) {
        seen.add(item.id);
        const old = before.get(item.id);
        if (old === item) continue;
        if (old && JSON.stringify(old) === JSON.stringify(item)) continue;
        upsert.push(item);
    }
    const deleted = prev.filter(item => !seen.has(item.id)).map(item => item.id);
    return { upsert, delete: deleted };
}
