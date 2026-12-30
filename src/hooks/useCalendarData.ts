import { useEffect, useMemo, useState } from 'react';
import type { Holding } from '../types';
import type { DividendEvent } from '../utils/dividends';
import { twDeadlines, type MarketEvent } from '../utils/events';
import { localISODate } from '../utils/format';
import { runPool } from '../utils/pool';
import { persistFresh, persistSet } from '../services/persistCache';
import {
    fetchJPEarnings, fetchMacroEvents, fetchTWConferences, fetchUSDividends, fetchUSEarnings, fetchUSSplitCalendar, fetchUpcomingTWDividends,
} from '../services/api';

// Loaders for the calendar and the dividend outlook. Results are kept per
// source, parameters and day in the persistent cache (services/persistCache.ts),
// so every page and the drawer share them and neither remounts nor reloads
// refetch; the middleware caches too.

const inFlight = new Map<string, Promise<unknown>>();
const today = () => localISODate();
/** Announcements change during the day: refresh a few times, not on every visit */
const RESULT_TTL = 6 * 3600_000;
const keyOf = (key: string) => `cal:${key}|${today()}`;

/** Load once per key and day; failures aren't kept, so a later mount retries. */
function load<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const k = keyOf(key);
    const hit = persistFresh<T>(k, RESULT_TTL);
    if (hit !== undefined) return Promise.resolve(hit);
    const existing = inFlight.get(k);
    if (existing) return existing as Promise<T>;
    const p = fn().then(v => { persistSet(k, v); return v; }).finally(() => inFlight.delete(k));
    inFlight.set(k, p);
    return p;
}
const peek = <T,>(key: string): T | undefined => persistFresh<T>(keyOf(key), RESULT_TTL);

const heldTickers = (holdings: Holding[], market: Holding['market']) =>
    [...new Set(holdings.filter(h => h.market === market && h.quantity > 0).map(h => h.ticker))].sort();

export interface DividendOutlookData {
    /** announced ex-dividend events of held securities (future and recent) */
    announced: DividendEvent[];
    /** full published history per US symbol (Nasdaq), for stability */
    usHistory: Record<string, DividendEvent[]>;
    loading: boolean;
}

/** Announced TW / US dividends for what is held (no JP source). */
export function useDividendOutlook(holdings: Holding[], enabled = true): DividendOutlookData {
    const tw = useMemo(() => heldTickers(holdings, 'TW'), [holdings]);
    const us = useMemo(() => heldTickers(holdings, 'US'), [holdings]);
    const signature = `${tw.join(',')}|${us.join(',')}`;
    const [, setTick] = useState(0);
    const [loadingFor, setLoadingFor] = useState<string | null>(null);

    useEffect(() => {
        if (!enabled) return;
        let cancelled = false;
        const done = () => { if (!cancelled) { setTick(t => t + 1); setLoadingFor(null); } };
        const pending = (tw.length > 0 && !peek('div:tw')) || us.some(t => !peek(`div:us:${t}`));
        if (!pending) return;
        Promise.resolve().then(() => { if (!cancelled) setLoadingFor(signature); });
        Promise.all([
            tw.length > 0 ? load('div:tw', fetchUpcomingTWDividends).catch(() => []) : Promise.resolve([]),
            runPool(us, 3, async t => { await load(`div:us:${t}`, () => fetchUSDividends(t)).catch(() => []); }),
        ]).then(done, done);
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- signature covers the held tickers
    }, [signature, enabled]);

    const twSet = new Set(tw);
    const twEvents = (peek<DividendEvent[]>('div:tw') ?? []).filter(e => twSet.has(e.ticker));
    const usHistory: Record<string, DividendEvent[]> = {};
    for (const t of us) usHistory[t] = peek<DividendEvent[]>(`div:us:${t}`) ?? [];
    const since = localISODate(new Date(Date.now() - 30 * 86400000));
    const usUpcoming = Object.values(usHistory).flat().filter(e => (e.payDate ?? e.exDate) >= since);
    return { announced: [...twEvents, ...usUpcoming], usHistory, loading: loadingFor === signature };
}

const pad = (n: number) => String(n).padStart(2, '0');
const daysIn = (from: string, to: string) => {
    const out: string[] = [];
    for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
    return out;
};
const monthsIn = (from: string, to: string) => {
    const out: { year: number; month: number }[] = [];
    let y = +from.slice(0, 4), m = +from.slice(5, 7);
    while (`${y}-${pad(m)}` <= to.slice(0, 7)) {
        out.push({ year: y, month: m });
        if (++m > 12) { m = 1; y++; }
    }
    return out;
};

export interface MarketEventsData {
    events: MarketEvent[];
    loading: boolean;
    /** sources still loading, for the progress line */
    progress: { done: number; total: number };
}

/**
 * Earnings (US, JP), 法說會 (TW), split announcements (US), macro releases
 * and TW deadlines between two dates. Macro is one request per day, so only
 * pass the range on screen.
 */
export function useMarketEvents(holdings: Holding[], from: string, to: string, { enabled = true, macro = true }: { enabled?: boolean; macro?: boolean } = {}): MarketEventsData {
    const tw = useMemo(() => heldTickers(holdings, 'TW'), [holdings]);
    const us = useMemo(() => heldTickers(holdings, 'US'), [holdings]);
    const jp = useMemo(() => heldTickers(holdings, 'JP'), [holdings]);
    const signature = `${tw.join(',')}|${us.join(',')}|${jp.join(',')}|${from}|${to}|${macro}`;
    const [, setTick] = useState(0);
    const [progress, setProgress] = useState<{ signature: string; done: number; total: number }>({ signature: '', done: 0, total: 0 });

    const jobs = useMemo(() => {
        const list: { key: string; run: () => Promise<MarketEvent[]> }[] = [];
        const twSet = new Set(tw);
        for (const { year, month } of monthsIn(from, to)) {
            if (tw.length > 0) list.push({ key: `conf:${year}-${month}:${tw.join(',')}`, run: () => fetchTWConferences(year, month, twSet) });
        }
        const monthFrom = `${from.slice(0, 7)}-01`;
        const monthTo = new Date(Date.UTC(+to.slice(0, 4), +to.slice(5, 7), 0)).toISOString().slice(0, 10);
        for (const t of us) list.push({ key: `earn:us:${t}:${monthFrom}:${monthTo}`, run: () => fetchUSEarnings(t, monthFrom, monthTo) });
        for (const t of jp) list.push({ key: `earn:jp:${t}`, run: () => fetchJPEarnings(t) });
        if (us.length > 0) list.push({ key: `split:us:${us.join(',')}`, run: () => fetchUSSplitCalendar(new Set(us)) });
        if (macro) for (const d of daysIn(from, to)) list.push({ key: `macro:${d}`, run: () => fetchMacroEvents(d) });
        return list;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- signature covers every input
    }, [signature]);

    useEffect(() => {
        if (!enabled) return;
        let cancelled = false;
        const todo = jobs.filter(j => peek(j.key) === undefined);
        if (todo.length === 0) return;
        let done = 0;
        Promise.resolve().then(() => { if (!cancelled) setProgress({ signature, done: 0, total: todo.length }); });
        // Different hosts run in parallel in the middleware; a few at a time keeps the browser's connections free
        runPool(todo, 4, async j => {
            await load(j.key, j.run).catch(() => []);
            done++;
            if (!cancelled) {
                setProgress({ signature, done, total: todo.length });
                if (done % 4 === 0) setTick(t => t + 1);
            }
        }).then(() => { if (!cancelled) setTick(t => t + 1); });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- signature covers every input
    }, [signature, enabled]);

    const events: MarketEvent[] = [];
    for (const j of jobs) events.push(...(peek<MarketEvent[]>(j.key) ?? []));
    const inRange = events.filter(e => e.date >= from && e.date <= to);
    if (tw.length > 0) inRange.push(...twDeadlines(from, to));
    const current = progress.signature === signature ? progress : { done: 0, total: 0 };
    return { events: inRange, loading: current.total > 0 && current.done < current.total, progress: current };
}
