// ------------------------------------------------------------
// Daily bars from the gateway (/api/history, server/history.ts).
//
// Every chart and analysis asks for its own symbols; requests made within
// the same moment are sent as one, and each caller gets its answer as soon
// as that symbol's line arrives. The gateway keeps the bars on disk, so a
// reload costs milliseconds and nothing is persisted here.
// ------------------------------------------------------------

import type { PricePoint, Series } from '../utils/riskMetrics';

export interface BarsResult { series: Series; source: string; stale: boolean }

const FRESH_MS = 3600_000;
/** The gateway may still be updating what it answered with: look again soon. */
const STALE_MS = 60_000;
/** A symbol no source could answer isn't asked for again right away. */
const MISS_MS = 5 * 60_000;
const BATCH_MS = 12;
/** Room for a URL; a personal portfolio fits in one request. */
const MAX_SYMBOLS = 60;

interface Known extends BarsResult { from: string; at: number }
interface Waiting { from: string; promise: Promise<Known>; settle: (r: Known) => void }

const known = new Map<string, Known>();
const running = new Map<string, Waiting>();
let queued: string[] = [];

interface Line {
    symbol: string; source: string; stale?: boolean; d: string[]; c: number[];
    o?: (number | null)[]; h?: (number | null)[]; l?: (number | null)[]; v?: (number | null)[];
}

/** One NDJSON line (columns) → points; a point has OHLC only when all of it is known. */
export function decodeLine(line: Line): Series {
    return line.d.map((date, i) => {
        const p: PricePoint = { date, close: line.c[i] };
        const o = line.o?.[i], h = line.h?.[i], l = line.l?.[i], v = line.v?.[i];
        if (o != null && h != null && l != null) { p.open = o; p.high = h; p.low = l; }
        if (v != null) p.volume = v;
        return p;
    });
}

async function readLines(response: Response, onLine: (line: Line) => void): Promise<void> {
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
        const { value, done } = await reader.read();
        rest += value ?? '';
        const lines = rest.split('\n');
        rest = done ? '' : lines.pop()!;
        for (const l of lines) if (l.trim()) onLine(JSON.parse(l) as Line);
        if (done) return;
    }
}

function finish(symbol: string, result: Known) {
    const w = running.get(symbol);
    if (!w) return;
    running.delete(symbol);
    known.set(symbol, result);
    w.settle(result);
}

async function send(from: string, symbols: string[]) {
    try {
        // Commas stay readable; ^ and = need encoding
        const response = await fetch(`/api/history?from=${from}&symbols=${symbols.map(encodeURIComponent).join(',')}`);
        if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
        await readLines(response, line => finish(line.symbol, {
            series: decodeLine(line), source: line.source, stale: !!line.stale, from, at: Date.now(),
        }));
    } catch (error) {
        console.warn('[history]', error);
    } finally {
        for (const s of symbols) finish(s, { series: [], source: 'none', stale: true, from, at: Date.now() });
    }
}

function flush() {
    const byStart = new Map<string, string[]>();
    for (const symbol of queued) {
        const from = running.get(symbol)!.from;
        byStart.set(from, [...(byStart.get(from) ?? []), symbol]);
    }
    queued = [];
    for (const [from, symbols] of byStart) {
        for (let i = 0; i < symbols.length; i += MAX_SYMBOLS) void send(from, symbols.slice(i, i + MAX_SYMBOLS));
    }
}

const cut = (r: Known, from: string): BarsResult =>
    ({ source: r.source, stale: r.stale, series: r.from < from ? r.series.filter(p => p.date >= from) : r.series });

/** Bars since `from` (YYYY-MM-DD), oldest first; null when no source has them. */
export async function fetchBars(symbol: string, from: string): Promise<BarsResult | null> {
    const have = known.get(symbol);
    if (have && have.from <= from && Date.now() - have.at < (have.series.length === 0 ? MISS_MS : have.stale ? STALE_MS : FRESH_MS)) {
        return have.series.length > 0 ? cut(have, from) : null;
    }
    const inFlight = running.get(symbol);
    if (inFlight) {
        if (inFlight.from > from && queued.includes(symbol)) inFlight.from = from; // not sent yet: widen it
        const r = await inFlight.promise;
        // Sent already with a later start: ask again for the longer range
        return r.from <= from ? (r.series.length > 0 ? cut(r, from) : null) : fetchBars(symbol, from);
    }
    let settle!: (r: Known) => void;
    const promise = new Promise<Known>(resolve => { settle = resolve; });
    running.set(symbol, { from, promise, settle });
    if (queued.push(symbol) === 1) setTimeout(flush, BATCH_MS);
    const r = await promise;
    return r.series.length > 0 ? cut(r, from) : null;
}
