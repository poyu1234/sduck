// ------------------------------------------------------------
// Daily price history, kept on the server.
//
// One request from the browser (/api/history) replaces the per-source
// fallback chains it used to run itself — for a Taiwanese stock that was
// twelve monthly reports. Bars are stored for good (marketCache.ts): the
// first request loads the whole range, later ones only the last few days.
//
// Sources, per symbol (Yahoo notation):
//   *.TW   TWSE STOCK_DAY        *.TWO  TPEx tradingStock     (monthly)
//   *.T    Yahoo!ファイナンス     US     Nasdaq.com → Yahoo!ファイナンス (stocks only)
//   ^TWII  TWSE FMTQIK           other indices, FX → FRED     (closes)
//   Yahoo's chart API answers all of them but is usually rate-limited:
//   it is tried first for a full load (one request) and last for an update,
//   except for FRED series, which lag by a day or more.
// ------------------------------------------------------------

import type { Bar, MarketCache } from './marketCache';
import type { Priority } from './hostQueue';
import { parseNasdaqHistory, type NasdaqAssetClass } from '../src/utils/nasdaq';
import { localISODate } from '../src/utils/format';

/** Upstream GET through the middleware's queue; null on any failure. `rateLimited` hosts fail at once. */
export type FetchText = (url: string, options?: { priority?: Priority; store?: boolean }) => Promise<string | null>;

export interface HistoryResult {
    symbol: string;
    source: string;
    /** The upstream failed and these are the last stored bars */
    stale: boolean;
    bars: Bar[];
}

const DAY = 86400000;
/** Stored bars are checked for new ones at most this often. */
export const HISTORY_TTL = 3 * 3600_000;
/** After every source failed, wait this long before trying again. */
const MISS_TTL = 10 * 60_000;
/** Stored bars are shown after this long; a slow source updates them for the next request. */
const PATIENCE_MS = 1500;
/** Pages of one symbol requested at a time. */
const PAGE_WIDTH = 4;
/** An update re-reads this many days before the last bar, to notice restated prices (splits). */
const OVERLAP_DAYS = 10;
/** Closes that differ by more than this between two loads were restated. */
const RESTATED = 0.015;

const FRED_INDEX: Record<string, string> = { '^GSPC': 'SP500', '^IXIC': 'NASDAQCOM', '^N225': 'NIKKEI225' };
const FX_SYMBOLS = new Set(['TWD=X', 'JPY=X', 'JPYTWD=X']);
export const isHistorySymbol = (s: string) => /^\^?[A-Z0-9][A-Z0-9.-]{0,11}(=X)?$/.test(s);

// ---------------- parsers ----------------

const num = (v: unknown): number | undefined => {
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[,$]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : undefined;
};

const makeBar = (date: string | null, close: unknown, open?: unknown, high?: unknown, low?: unknown, volume?: unknown): Bar | null => {
    const c = num(close);
    if (!date || c === undefined) return null;
    const bar: Bar = { date, close: c };
    const o = num(open), h = num(high), l = num(low), v = num(volume);
    // A candle needs all of them; a partial one would draw wrong
    if (o !== undefined && h !== undefined && l !== undefined) Object.assign(bar, { open: o, high: h, low: l });
    if (v !== undefined) bar.volume = v;
    return bar;
};
const isBar = (b: Bar | null): b is Bar => b !== null;

/** "115/07/01" (ROC calendar) → "2026-07-01" */
export function rocToISO(roc: unknown): string | null {
    const m = String(roc).trim().match(/^(\d{2,3})\/(\d{2})\/(\d{2})/);
    return m ? `${Number(m[1]) + 1911}-${m[2]}-${m[3]}` : null;
}

/** Yahoo chart JSON; dates are the exchange's own (gmtoffset). */
export function parseYahooChart(json: unknown): Bar[] {
    const r = (json as { chart?: { result?: { timestamp?: number[]; meta?: { gmtoffset?: number }; indicators?: { quote?: Record<string, (number | null)[]>[] } }[] } } | null)?.chart?.result?.[0];
    const q = r?.indicators?.quote?.[0];
    if (!r?.timestamp || !q?.close) return [];
    const offset = r.meta?.gmtoffset ?? 0;
    const byDate = new Map<string, Bar>();
    r.timestamp.forEach((ts, i) => {
        const bar = makeBar(new Date((ts + offset) * 1000).toISOString().slice(0, 10), q.close[i], q.open?.[i], q.high?.[i], q.low?.[i], q.volume?.[i]);
        if (bar) byDate.set(bar.date, bar);
    });
    return [...byDate.values()];
}

/** TWSE STOCK_DAY: 日期, 成交股數, 成交金額, 開, 高, 低, 收, … ; null = not a usable answer. */
export function parseTwseStockDay(json: unknown): Bar[] | null {
    const j = json as { stat?: string; data?: unknown[][] } | null;
    if (!j || typeof j.stat !== 'string') return null;
    // "很抱歉，沒有符合條件的資料" is a real answer: nothing traded that month
    if (j.stat !== 'OK' || !Array.isArray(j.data)) return [];
    return j.data.map(r => makeBar(rocToISO(r[0]), r[6], r[3], r[4], r[5], r[1])).filter(isBar);
}

/** TWSE FMTQIK: 日期, 成交股數, 成交金額, 成交筆數, 加權指數, 漲跌點數 */
export function parseTwseIndex(json: unknown): Bar[] | null {
    const j = json as { stat?: string; data?: unknown[][] } | null;
    if (!j || typeof j.stat !== 'string') return null;
    if (j.stat !== 'OK' || !Array.isArray(j.data)) return [];
    return j.data.map(r => makeBar(rocToISO(r[0]), r[4], undefined, undefined, undefined, r[1])).filter(isBar);
}

/** TPEx tradingStock: 日期, 成交張數, 成交仟元, 開, 高, 低, 收, … (volume in lots of 1,000) */
export function parseTpexDay(json: unknown): Bar[] | null {
    const tables = (json as { tables?: { data?: unknown[][] }[] } | null)?.tables;
    if (!Array.isArray(tables)) return null;
    return (tables[0]?.data ?? []).map(r => {
        const lots = num(r[1]);
        return makeBar(rocToISO(r[0]), r[6], r[3], r[4], r[5], lots === undefined ? undefined : lots * 1000);
    }).filter(isBar);
}

/** FRED CSV: "date,value", missing days are "." */
export function parseFredCsv(csv: string): Bar[] {
    return csv.split('\n').slice(1).map(line => {
        const [date, value] = line.trim().split(',');
        return /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? makeBar(date, value) : null;
    }).filter(isBar);
}

/** Months from `from` to `to` as [year, "MM"], oldest first. */
export function monthsBetween(from: string, to: string): [number, string][] {
    const out: [number, string][] = [];
    let [y, m] = from.split('-').map(Number);
    const [ty, tm] = to.split('-').map(Number);
    while (y < ty || (y === ty && m <= tm)) {
        out.push([y, String(m).padStart(2, '0')]);
        if (m === 12) { y++; m = 1; } else m++;
    }
    return out;
}

/** True when closes on shared dates disagree: the source restated its history (a split). */
export function isRestated(stored: Bar[], fresh: Bar[]): boolean {
    // The last stored bar may have been an unfinished session
    const byDate = new Map(stored.slice(0, -1).map(b => [b.date, b.close]));
    return fresh.some(b => {
        const old = byDate.get(b.date);
        return old !== undefined && Math.abs(b.close / old - 1) > RESTATED;
    });
}

const parse = (text: string | null): unknown => {
    if (text === null) return null;
    try { return JSON.parse(text); } catch { return null; }
};
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** Answers in order up to the first failure (null), after which no more are requested: a host that starts refusing isn't asked for the other forty pages. */
async function untilFailure<T, R>(items: T[], fetchOne: (item: T) => Promise<R | null>): Promise<R[]> {
    const results: (R | null)[] = [];
    let next = 0;
    let failed = false;
    await Promise.all(Array.from({ length: Math.min(PAGE_WIDTH, items.length) }, async () => {
        while (!failed && next < items.length) {
            const i = next++;
            results[i] = await fetchOne(items[i]);
            if (results[i] === null) failed = true;
        }
    }));
    const out: R[] = [];
    for (let i = 0; i < items.length; i++) {
        const r = results[i];
        if (r === null || r === undefined) break;
        out.push(r);
    }
    return out;
}
const compact = (date: string) => date.replace(/-/g, '');

// ---------------- seeding ----------------

/**
 * Bars out of the old JSON cache's price-history responses (Nasdaq and Yahoo
 * charts), so an upgrade starts with the history already fetched. Per symbol
 * the widest copy is the base and newer ones extend it.
 */
export function seedHistory(cache: MarketCache, responses: { url: string; data: string; timestamp: number }[]): number {
    const copies = new Map<string, { source: string; from: string; at: number; bars: Bar[] }[]>();
    for (const r of responses) {
        const url = new URL(r.url);
        const nasdaq = url.pathname.match(/^\/api\/quote\/([^/]+)\/historical$/);
        const chart = url.pathname.match(/^\/v8\/finance\/chart\/([^/]+)$/);
        const symbol = decodeURIComponent((nasdaq ?? chart)?.[1] ?? '');
        if (!isHistorySymbol(symbol) || (chart && url.searchParams.get('interval') !== '1d')) continue;
        const json = parse(r.data);
        const bars = nasdaq ? parseNasdaqHistory(json) ?? [] : parseYahooChart(json);
        if (bars.length < 5) continue;
        const from = nasdaq ? url.searchParams.get('fromdate') ?? bars[0].date : bars[0].date;
        copies.set(symbol, [...(copies.get(symbol) ?? []), { source: nasdaq ? `nasdaq:${url.searchParams.get('assetclass')}` : 'yahoo', from, at: r.timestamp, bars }]);
    }
    for (const [symbol, list] of copies) {
        if (cache.getSeriesMeta(symbol)) { copies.delete(symbol); continue; }
        list.sort((a, b) => a.from.localeCompare(b.from) || b.at - a.at);
        const base = list[0];
        let bars = base.bars;
        let at = base.at;
        for (const newer of list.slice(1).sort((a, b) => a.at - b.at)) {
            const last = bars[bars.length - 1].date;
            if (newer.bars[newer.bars.length - 1].date <= last || newer.from > last || isRestated(bars, newer.bars)) continue;
            bars = [...bars, ...newer.bars.filter(b => b.date > last)];
            at = newer.at;
        }
        cache.saveBars({ symbol, source: base.source, coveredFrom: base.from, checkedAt: at }, bars, true);
    }
    return copies.size;
}

// ---------------- service ----------------

/** `from` = the bars are complete from this date on (later than asked when some months failed) */
interface Loaded { bars: Bar[]; source: string; from: string }

export function createHistoryService({ cache, fetchText, today = () => localISODate(), now = Date.now, patience = PATIENCE_MS }: {
    cache: MarketCache;
    fetchText: FetchText;
    today?: () => string;
    now?: () => number;
    patience?: number;
}) {
    const inFlight = new Map<string, Promise<HistoryResult>>();
    const missedAt = new Map<string, number>();
    const assetClass = new Map<string, NasdaqAssetClass>();
    const priority: Priority = 1;

    async function fromYahoo(symbol: string, from: string): Promise<Loaded | null> {
        const p1 = Date.parse(`${from}T00:00:00Z`) / 1000;
        const p2 = Date.parse(`${addDays(today(), 1)}T00:00:00Z`) / 1000;
        const bars = parseYahooChart(parse(await fetchText(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=1d`, { priority, store: false })));
        return bars.length > 0 ? { bars, source: 'yahoo', from } : null;
    }

    /** Monthly reports, newest month first so a partial load is still contiguous up to today. */
    async function fromMonths(from: string, source: string, urlOf: (y: number, m: string) => string, parser: (json: unknown) => Bar[] | null): Promise<Loaded | null> {
        const months = monthsBetween(from, today()).reverse();
        const got = await untilFailure(months, async ([y, m]) => parser(parse(await fetchText(urlOf(y, m), { priority }))));
        if (got.length === 0) return null;
        const bars = got.flat();
        // Everything older than a failed month is not contiguous any more: leave it for the next load
        const [y, m] = months[got.length - 1];
        const coveredFrom = got.length === months.length ? from : `${y}-${m}-01`;
        return bars.length > 0 ? { bars: bars.filter(b => b.date >= from), source, from: coveredFrom } : null;
    }

    const fromTwse = (code: string, from: string) =>
        fromMonths(from, 'twse', (y, m) => `https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?stockNo=${code}&date=${y}${m}01&response=json`, parseTwseStockDay);
    const fromTpex = (code: string, from: string) =>
        fromMonths(from, 'tpex', (y, m) => `https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code=${code}&date=${y}/${m}/01&response=json`, parseTpexDay);

    async function fromNasdaq(symbol: string, from: string): Promise<Loaded | null> {
        const known = assetClass.get(symbol);
        for (const cls of known ? [known] : (['stocks', 'etf'] as const)) {
            const text = await fetchText(`https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/historical?assetclass=${cls}&fromdate=${from}&todate=${today()}&limit=9999`, { priority, store: false });
            if (text === null) return null; // transient: don't try the other class
            const bars = parseNasdaqHistory(parse(text));
            if (bars === null) continue;
            assetClass.set(symbol, cls);
            return bars.length > 0 ? { bars, source: `nasdaq:${cls}`, from } : null;
        }
        return null;
    }

    /** Half-month windows: each fits one 20-row page, and past ones stay cached for good. */
    async function fromYahooJapan(path: string, from: string): Promise<Loaded | null> {
        const windows = monthsBetween(from, today()).flatMap(([y, m]) => {
            const last = new Date(Date.UTC(y, Number(m), 0)).getUTCDate();
            return [[`${y}-${m}-01`, `${y}-${m}-15`], [`${y}-${m}-16`, `${y}-${m}-${last}`]];
        }).filter(([start, end]) => end >= from && start <= today()).reverse();
        const fetchWindow = async ([start, end]: string[]) => {
            const rows: Bar[] = [];
            for (let page = 1; page <= 3; page++) {
                const h = parse(await fetchText(`https://finance.yahoo.co.jp/quote/${path}/history?from=${compact(start)}&to=${compact(end)}&timeFrame=d&page=${page}`, { priority })) as { kind?: string; rows?: Bar[]; hasNext?: boolean } | null;
                if (h?.kind !== 'history') return null;
                rows.push(...(h.rows ?? []));
                if (!h.hasNext) break;
            }
            return rows;
        };
        // The newest window alone first: a code the site doesn't have costs one request
        const newest = await fetchWindow(windows[0]);
        if (newest === null) return null;
        const pages = [newest, ...await untilFailure(windows.slice(1), fetchWindow)];
        const bars = pages.flat().filter(b => b.date >= from);
        return bars.length > 0 ? { bars, source: 'yahoo-jp', from: pages.length === windows.length ? from : windows[pages.length - 1][0] } : null;
    }

    async function fredSeries(id: string): Promise<Bar[]> {
        const csv = await fetchText(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`, { priority });
        return csv === null ? [] : parseFredCsv(csv);
    }

    async function fromFred(symbol: string, from: string): Promise<Loaded | null> {
        let bars: Bar[];
        if (symbol === 'JPYTWD=X') {
            // DEXTAUS is TWD per USD, DEXJPUS JPY per USD: JPY→TWD is their ratio
            const [twd, jpy] = await Promise.all([fredSeries('DEXTAUS'), fredSeries('DEXJPUS')]);
            const byDate = new Map(jpy.map(b => [b.date, b.close]));
            bars = twd.filter(b => byDate.has(b.date)).map(b => ({ date: b.date, close: b.close / byDate.get(b.date)! }));
        } else {
            bars = await fredSeries(symbol === 'TWD=X' ? 'DEXTAUS' : symbol === 'JPY=X' ? 'DEXJPUS' : FRED_INDEX[symbol]);
        }
        const kept = bars.filter(b => b.date >= from);
        return kept.length > 0 ? { bars: kept, source: 'fred', from } : null;
    }

    async function native(symbol: string, from: string): Promise<Loaded | null> {
        if (symbol === '^TWII') {
            return fromMonths(from, 'twse', (y, m) => `https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date=${y}${m}01&response=json`, parseTwseIndex);
        }
        if (FRED_INDEX[symbol] || FX_SYMBOLS.has(symbol)) return fromFred(symbol, from);
        if (symbol.startsWith('^') || symbol.includes('=')) return null;
        if (symbol.endsWith('.TWO')) return fromTpex(symbol.slice(0, -4), from);
        if (symbol.endsWith('.TW')) {
            // Nothing on TWSE: the code trades over the counter (the answer's source tells the client)
            const code = symbol.slice(0, -3);
            const otc = cache.getSeriesMeta(symbol)?.source === 'tpex';
            return otc ? fromTpex(code, from) : await fromTwse(code, from) ?? fromTpex(code, from);
        }
        if (symbol.endsWith('.T')) return fromYahooJapan(symbol, from);
        return await fromNasdaq(symbol, from) ?? fromYahooJapan(symbol.replace('-', '.'), from);
    }

    async function load(symbol: string, from: string, update: boolean): Promise<Loaded | null> {
        const lagging = !!FRED_INDEX[symbol] || FX_SYMBOLS.has(symbol);
        const yahooFirst = !update || lagging;
        const sources = yahooFirst ? [fromYahoo, native] : [native, fromYahoo];
        for (const source of sources) {
            const loaded = await source(symbol, from);
            if (loaded) return loaded;
        }
        return null;
    }

    async function refresh(symbol: string, from: string): Promise<HistoryResult> {
        const meta = cache.getSeriesMeta(symbol);
        const respond = (stale: boolean): HistoryResult => ({ symbol, source: cache.getSeriesMeta(symbol)?.source ?? 'none', stale, bars: cache.getBars(symbol, from) });
        const covered = !!meta && meta.coveredFrom <= from;

        if (covered) {
            const stored = cache.getBars(symbol, addDays(today(), -400));
            const last = stored[stored.length - 1]?.date ?? meta.coveredFrom;
            const loaded = await load(symbol, addDays(last, -OVERLAP_DAYS), true);
            if (!loaded) return respond(true);
            if (!isRestated(stored, loaded.bars)) {
                cache.saveBars({ ...meta, source: loaded.source, checkedAt: now() }, loaded.bars);
                return respond(false);
            }
        }
        const start = meta && meta.coveredFrom < from ? meta.coveredFrom : from;
        const loaded = await load(symbol, start, false);
        if (!loaded) return respond(true);
        // Reaching further back can stop short of what is already stored: then add to it instead of replacing it
        if (meta && loaded.from > meta.coveredFrom) {
            const stored = cache.getBars(symbol, meta.coveredFrom);
            const last = stored[stored.length - 1]?.date;
            if (last && last >= loaded.from && !isRestated(stored, loaded.bars)) {
                cache.saveBars({ ...meta, source: loaded.source, checkedAt: now() }, loaded.bars);
                return respond(meta.coveredFrom > from);
            }
        }
        cache.saveBars({ symbol, source: loaded.source, coveredFrom: loaded.from, checkedAt: now() }, loaded.bars, true);
        return respond(false);
    }

    /** Stored bars that reach back far enough are shown rather than waiting for a slow update. */
    const orStored = (symbol: string, from: string, update: Promise<HistoryResult>): Promise<HistoryResult> => {
        const meta = cache.getSeriesMeta(symbol);
        if (!meta || meta.coveredFrom > from) return update;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                const bars = cache.getBars(symbol, from);
                if (bars.length > 0) resolve({ symbol, source: meta.source, stale: true, bars });
            }, patience);
            update.then(resolve, reject).finally(() => clearTimeout(timer));
        });
    };

    /** Daily bars of `symbol` from `from` (YYYY-MM-DD) to today. Never throws; no data = empty bars. */
    return function getHistory(symbol: string, from: string): Promise<HistoryResult> {
        const meta = cache.getSeriesMeta(symbol);
        if (meta && meta.coveredFrom <= from && now() - meta.checkedAt < HISTORY_TTL) {
            return Promise.resolve({ symbol, source: meta.source, stale: false, bars: cache.getBars(symbol, from) });
        }
        const missKey = `${symbol}|${from}`;
        if (now() - (missedAt.get(missKey) ?? -Infinity) < MISS_TTL) {
            // The last try failed or reached only part of the range: what is stored has to do for now
            return Promise.resolve({ symbol, source: meta?.source ?? 'none', stale: true, bars: cache.getBars(symbol, from) });
        }
        // One load per symbol at a time; a request reaching further back waits and then looks again
        const running = inFlight.get(symbol);
        if (running) return orStored(symbol, from, running.then(() => getHistory(symbol, from)));
        const promise = refresh(symbol, from)
            .then(result => {
                if (result.stale || (cache.getSeriesMeta(symbol)?.coveredFrom ?? '9') > from) missedAt.set(missKey, now());
                return result;
            })
            .finally(() => { inFlight.delete(symbol); });
        inFlight.set(symbol, promise);
        return orStored(symbol, from, promise);
    };
}
