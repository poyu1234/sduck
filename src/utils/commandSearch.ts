import type { ElementType } from 'react';

export interface Command {
    id: string;
    label: string;
    /** Shown beside the label and searched too */
    detail?: string;
    /** Searched but not shown */
    keywords?: string;
    group: string;
    icon?: ElementType;
    /** Only offered once something is typed (holdings, minor actions) */
    onlyWhenSearching?: boolean;
    run: () => void;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '');

/** 0 = no match; a start beats an inner match, the label beats the rest. */
function score(c: Command, q: string): number {
    const label = norm(c.label);
    if (label === q) return 6;
    if (label.startsWith(q)) return 5;
    if (label.includes(q)) return 4;
    if (norm(c.detail ?? '').includes(q)) return 3;
    if (norm(c.keywords ?? '').includes(q)) return 2;
    return 0;
}

/**
 * Commands matching `query`, grouped: the group with the best match first,
 * at most `limit` per group. Every word has to match somewhere. An empty
 * query lists everything that isn't `onlyWhenSearching`, in the given order.
 */
export function rankCommands(commands: Command[], query: string, limit = 8): Command[] {
    const words = query.trim().split(/\s+/).map(norm).filter(Boolean);
    if (words.length === 0) return commands.filter(c => !c.onlyWhenSearching);
    const groups = new Map<string, { c: Command; s: number }[]>();
    for (const c of commands) {
        const scores = words.map(w => score(c, w));
        if (scores.some(s => s === 0)) continue;
        const s = Math.max(...scores);
        groups.set(c.group, [...(groups.get(c.group) ?? []), { c, s }]);
    }
    return [...groups.values()]
        .map(rows => rows.sort((a, b) => b.s - a.s))
        .sort((a, b) => b[0].s - a[0].s)
        .flatMap(rows => rows.slice(0, limit).map(r => r.c));
}
