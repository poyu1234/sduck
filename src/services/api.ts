
// ------------------------------------------------------------
// Market data for the browser. Everything goes through the local gateway
// (server/marketApi.ts), which owns throttling, 429 cooldowns, the disk
// cache and stale fallbacks (X-Stale) — so nothing here retries.
//
//   FX       open.er-api.com (direct, CORS-enabled) → Yahoo
//   Prices   TW → TWSE realtime (one call, listed + OTC), US → Finnhub,
//            JP → Yahoo!ファイナンス; Yahoo for what those can't answer
//   History  /api/history: bars stored on this machine (server/history.ts)
//   Others   fundamentals, dividends, news, calendar: see each function
// ------------------------------------------------------------

import type { Market } from '../types';
import { pickFinnhubMatch, symbolSearchQueries, type SymbolMatch } from '../utils/ticker';
import { filterPersistableCache, MAX_PERSISTED_BYTES, PERSISTED_PREFIXES } from './cachePersist';
import { persistFresh, persistSet } from './persistCache';
import { apiFetch } from './http';
import { fetchBars } from './historyClient';
import { readCollection } from './dataStore';
import { adjustSeriesForSplits } from '../utils/splits';
import type { Series } from '../utils/riskMetrics';
import { parseTwseQuotes } from '../utils/twseQuote';
import { finmindEps, finmindIndustry, finnhubFundamentals, hasMetrics, jpFundamentals, twFundamentals, type Fundamentals } from '../utils/fundamentals';
import { localISODate } from '../utils/format';
import { isRecentForFx, rateOnDate } from '../utils/fx';
import type { NasdaqAssetClass } from '../utils/nasdaq';
import { parseNasdaqDividends, parseTpexExRightPreview, parseTpexExRights, parseTwseExRightDetail, parseTwseExRightPreview, parseTwseExRights, type DividendEvent } from '../utils/dividends';
import { mentions, parseFinnhubNews, parseGoogleNewsRss, searchName, siteFilter, type NewsArticle } from '../utils/news';
import { conferenceEvents, parseFinnhubEarnings, parseMacroEvents, parseNasdaqSplits, type MarketEvent } from '../utils/events';
import { extractCusipFromCode, isValidBondIdentifier, parseOpenFigiBondTerms, parseTreasuryAuctionTerms, type BondTermsDraft } from '../utils/bonds';

export interface StockData {
    price: number;
    currency: string;
    regularMarketTime: number;
    /** true when the value came from an expired cache because the upstream failed */
    stale?: boolean;
    source?: 'yahoo' | 'yahoo-jp' | 'twse' | 'finnhub';
    /** Previous session's close, for the day-change column */
    prevClose?: number;
}

export interface StockFundamentals {
    beta?: number;
    peTrailing?: number;
    peForward?: number;
    roe?: number;
    epsGrowth?: number;
    dividendYield?: number;
    dividendRate?: number;
    trailingEps?: number;
    forwardEps?: number;
    bookValue?: number;
    sector?: string;
    industry?: string;
    earningsHistory?: { date: string; eps: number }[];
}

// ============================================================
// Symbol Mapping
// ============================================================

// ------------------------------------------------------------
// Small persisted registries learned from quote responses:
//   - which TW tickers trade OTC (Yahoo needs .TWO for those)
//   - display names (TWSE "n", TPEx listing, Yahoo meta)
// ------------------------------------------------------------

const TW_EXCHANGE_KEY = 'sduck_tw_exchange';
const NAMES_KEY = 'sduck_names';
const US_CLASS_KEY = 'sduck_us_assetclass';

function loadRegistry<T>(key: string): Record<string, T> {
    try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
}

const twExchange = loadRegistry<'tse' | 'otc'>(TW_EXCHANGE_KEY);
const stockNames = loadRegistry<string>(NAMES_KEY);
// Nasdaq files a US symbol under one asset class ("stocks" or "etf") and answers
// "Symbol not exists" for the other; the answer also tells ETFs from stocks.
const usAssetClass = loadRegistry<NasdaqAssetClass>(US_CLASS_KEY);

let registrySavePending: ReturnType<typeof setTimeout> | null = null;
function scheduleRegistrySave(): void {
    if (registrySavePending) return;
    registrySavePending = setTimeout(() => {
        registrySavePending = null;
        try {
            localStorage.setItem(TW_EXCHANGE_KEY, JSON.stringify(twExchange));
            localStorage.setItem(NAMES_KEY, JSON.stringify(stockNames));
            localStorage.setItem(US_CLASS_KEY, JSON.stringify(usAssetClass));
        } catch { /* quota — registries are rebuildable */ }
    }, 1000);
}

function recordTWExchange(ticker: string, ex: unknown): void {
    if ((ex === 'tse' || ex === 'otc') && twExchange[ticker] !== ex) {
        twExchange[ticker] = ex;
        scheduleRegistrySave();
    }
}

function recordStockName(market: Market, ticker: string, name: unknown): void {
    const n = typeof name === 'string' ? name.trim() : '';
    const key = `${market}:${ticker}`;
    if (n && stockNames[key] !== n) {
        stockNames[key] = n;
        scheduleRegistrySave();
    }
}

function recordUSAssetClass(symbol: string, assetClass: NasdaqAssetClass): void {
    if (usAssetClass[symbol] !== assetClass) {
        usAssetClass[symbol] = assetClass;
        scheduleRegistrySave();
    }
}

/** Whether Nasdaq lists a US symbol as a stock or an ETF, once learned. */
export const getUSAssetClass = (symbol: string): NasdaqAssetClass | undefined => usAssetClass[symbol];

/** Display name learned from any quote/listing response, if seen yet. */
export const getStockName = (market: Market, ticker: string): string | undefined =>
    stockNames[`${market}:${ticker}`];

export function toYahooSymbol(ticker: string, market: 'TW' | 'US' | 'JP'): string {
    switch (market) {
        case 'TW': return twExchange[ticker] === 'otc' ? `${ticker}.TWO` : `${ticker}.TW`;
        case 'JP': return `${ticker}.T`;
        case 'US': return ticker;
        default:   return ticker;
    }
}

/** Inverse of toYahooSymbol for holdings; null for indices and FX pairs. */
function fromYahooSymbol(symbol: string): { ticker: string; market: Market } | null {
    if (symbol.startsWith('^') || symbol.includes('=')) return null;
    if (symbol.endsWith('.TWO')) return { ticker: symbol.slice(0, -4), market: 'TW' };
    if (symbol.endsWith('.TW')) return { ticker: symbol.slice(0, -3), market: 'TW' };
    if (symbol.endsWith('.T')) return { ticker: symbol.slice(0, -2), market: 'JP' };
    return { ticker: symbol, market: 'US' };
}

// ============================================================
// Persistent Cache Layer (localStorage backed)
// ============================================================

const CACHE_STORAGE_KEY = 'sduck_api_cache';

interface CacheEntry<T> {
    data: T;
    timestamp: number;
}

const CACHE_TTL = {
    PRICE:        5 * 60 * 1000,   // 5 minutes
    FX_RATE:     15 * 60 * 1000,   // 15 minutes
    FUNDAMENTALS: 24 * 60 * 60 * 1000, // ratios move with the price, the rest once a quarter
    HISTORICAL:  6 * 60 * 60 * 1000,   // daily closes: a new point once a day
    DIVIDENDS:    6 * 60 * 60 * 1000,   // ex-dividend tables: a few looks a day
    NEGATIVE:    10 * 60 * 1000,   // a source that just failed isn't asked again for a while
    FX_HISTORY:  30 * 24 * 60 * 60 * 1000, // a past date's rate never changes
};

// Load cache from localStorage on init. Older versions persisted everything
// (daily series, whole-market tables) and could crowd the user's own data
// out of localStorage; such a store is filtered and rewritten right away.
function loadCacheFromStorage(): Map<string, CacheEntry<any>> {
    try {
        const raw = localStorage.getItem(CACHE_STORAGE_KEY);
        if (raw) {
            const all = Object.entries(JSON.parse(raw) as Record<string, CacheEntry<any>>);
            const kept = filterPersistableCache(all);
            if (Object.keys(kept).length !== all.length || raw.length > MAX_PERSISTED_BYTES) {
                localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(kept));
            }
            return new Map(Object.entries(kept));
        }
    } catch (e) {
        console.warn('Failed to load API cache from localStorage:', e);
    }
    return new Map();
}

function saveCacheToStorage(): void {
    try {
        localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(filterPersistableCache(cache.entries())));
    } catch (e) {
        // Quota: the in-memory cache keeps working, only persistence is lost
        console.warn('Failed to save API cache:', e);
    }
}

const cache: Map<string, CacheEntry<any>> = loadCacheFromStorage();

/** Small per-symbol entries live in localStorage; bulky ones (daily series,
 *  whole-market tables) in IndexedDB (services/persistCache.ts), so a reload
 *  doesn't refetch them. */
const isBulky = (key: string) => !PERSISTED_PREFIXES.some(prefix => key.startsWith(prefix));
const BULKY = 'api:';

function getCached<T>(key: string, ttl: number): T | null {
    if (isBulky(key)) return persistFresh<T>(BULKY + key, ttl) ?? null;
    const entry = cache.get(key);
    if (entry && (Date.now() - entry.timestamp) < ttl) {
        return entry.data as T;
    }
    if (entry) {
        cache.delete(key); // expired
    }
    return null;
}

function setCache<T>(key: string, data: T): void {
    if (isBulky(key)) { persistSet(BULKY + key, data); return; }
    cache.set(key, { data, timestamp: Date.now() });
    // Debounce save to avoid thrashing localStorage
    scheduleCacheSave();
}

let savePending: ReturnType<typeof setTimeout> | null = null;
function scheduleCacheSave(): void {
    if (savePending) return;
    savePending = setTimeout(() => {
        saveCacheToStorage();
        savePending = null;
    }, 1000);
}

/**
 * Mark all entries expired without deleting the data. A refresh then bypasses
 * the client TTL while the gateway's server-side cache can still serve
 * the last-good values if upstreams fail.
 */
export function expireCache(): void {
    cache.forEach((entry) => { entry.timestamp = 0; });
    scheduleCacheSave();
}

// In-flight dedup: if the same URL is already being fetched, reuse the promise
const inFlight = new Map<string, Promise<any>>();

interface YahooResponse {
    data: any;
    /** true when the gateway served an expired cache entry (X-Stale header) */
    stale: boolean;
}

/** Yahoo chart / quoteSummary JSON; the same URL in flight is fetched once. Throws on failure. */
function fetchYahoo(path: string): Promise<YahooResponse> {
    const url = `/api/yahoo${path}`;
    const existing = inFlight.get(url);
    if (existing) return existing;
    const promise = (async () => {
        const response = await apiFetch(url);
        if (response.status === 429) throw new Error('RATE_LIMITED');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const json = await response.json();
        if (!json.chart && !json.quoteSummary) throw new Error('Unexpected response structure');
        return { data: json, stale: response.headers.get('X-Stale') === 'true' };
    })().finally(() => { inFlight.delete(url); });
    inFlight.set(url, promise);
    return promise;
}

// ============================================================
// Price Fetching
// ============================================================

// ============================================================
// Price sources
//   TW → TWSE realtime (primary), Yahoo fallback
//   US → Finnhub (primary, needs FINNHUB_API_KEY), Yahoo fallback
//   JP → Yahoo!ファイナンス (finance.yahoo.co.jp), Yahoo fallback
// ============================================================

async function fetchYahooPrice(ticker: string, market: 'TW' | 'US' | 'JP'): Promise<StockData | null> {
    try {
        const symbol = toYahooSymbol(ticker, market);
        const { data, stale } = await fetchYahoo(`/v8/finance/chart/${symbol}?interval=1d&range=1d`);

        const meta = data?.chart?.result?.[0]?.meta;
        if (!meta?.regularMarketPrice) return null;
        recordStockName(market, ticker, meta.shortName ?? meta.longName);
        if (market === 'TW' && symbol.endsWith('.TWO')) recordTWExchange(ticker, 'otc');

        const prev = Number(meta.chartPreviousClose ?? meta.previousClose);
        return {
            price: meta.regularMarketPrice,
            currency: meta.currency,
            regularMarketTime: meta.regularMarketTime,
            stale,
            source: 'yahoo',
            prevClose: Number.isFinite(prev) && prev > 0 ? prev : undefined,
        };
    } catch (error: any) {
        console.warn(`[API] Yahoo price failed for ${ticker}: ${error.message}`);
        return null;
    }
}

// ------------------------------------------------------------
// Primary price sources (through the local API gateway, server/marketApi.ts)
// ------------------------------------------------------------

/** JP quote from Yahoo!ファイナンス — the middleware reduces the page to
 *  { price, previousClose, name } (server/yahooJapan.ts). */
async function fetchYahooJapanPrice(ticker: string): Promise<StockData | null> {
    try {
        const response = await apiFetch(`/api/yjfinance/quote/${encodeURIComponent(ticker)}.T`);
        if (!response.ok) return null;
        const q = await response.json() as { kind?: string; price?: number | null; previousClose?: number | null; name?: string | null };
        if (q.kind !== 'quote' || !q.price) return null;
        recordStockName('JP', ticker, q.name ?? undefined);
        return {
            price: q.price,
            currency: 'JPY',
            regularMarketTime: Math.floor(Date.now() / 1000),
            stale: response.headers.get('X-Stale') === 'true',
            source: 'yahoo-jp',
            prevClose: q.previousClose ?? undefined,
        };
    } catch (error) {
        console.warn(`[API] Yahoo Japan price failed for ${ticker}:`, error);
        return null;
    }
}

/**
 * TWSE realtime quotes — one request covers any number of tickers.
 * Each ticker is queried as both listed (tse) and OTC (otc); whichever
 * exists comes back in msgArray. Returns a map keyed by ticker.
 */
async function fetchTWSEBatchPrices(tickers: string[]): Promise<Record<string, StockData>> {
    if (tickers.length === 0) return {};

    const exCh = tickers.flatMap(t => [`tse_${t}.tw`, `otc_${t}.tw`]).join('|');
    const url = `/api/twse/stock/api/getStockInfo.jsp?ex_ch=${encodeURIComponent(exCh)}&json=1&delay=0`;

    try {
        const response = await apiFetch(url, { timeoutMs: 10000 });
        if (!response.ok) return {};

        const out: Record<string, StockData> = {};
        // Last trade (nested `trade.z` since 2026-11, `z` before), else bid / ask, else yesterday's close (utils/twseQuote.ts)
        for (const q of parseTwseQuotes(await response.json())) {
            out[q.code] = {
                price: q.price, currency: 'TWD', regularMarketTime: Math.floor(Date.now() / 1000), source: 'twse',
                prevClose: q.prevClose,
            };
            recordTWExchange(q.code, q.exchange);
            recordStockName('TW', q.code, q.name);
        }
        return out;
    } catch {
        return {};
    }
}

/** Finnhub quote (US only on the free tier). Requires FINNHUB_API_KEY in .env.local. */
async function fetchFinnhubPrice(ticker: string): Promise<StockData | null> {
    if (finnhubUnavailable) return null;

    try {
        const response = await apiFetch(`/api/finnhub/quote?symbol=${encodeURIComponent(ticker)}`, { timeoutMs: 10000 });
        if (response.status === 503) {
            // No API key configured — don't ask again this session
            finnhubUnavailable = true;
            return null;
        }
        if (!response.ok) return null;

        const json = await response.json();
        if (typeof json?.c !== 'number' || json.c <= 0) return null;

        return {
            price: json.c, currency: 'USD', regularMarketTime: json.t || Math.floor(Date.now() / 1000), source: 'finnhub',
            prevClose: typeof json.pc === 'number' && json.pc > 0 ? json.pc : undefined,
        };
    } catch {
        return null;
    }
}

let finnhubUnavailable = false;

// ============================================================
// Batch Price Fetching
// ============================================================

export interface BatchPriceResult {
    prices: Record<string, number>;
    errors: string[];
    fromCache: string[];
    /** tickers whose price is an old cached value served because all live sources failed */
    stale: string[];
    /** previous close per ticker, where the source provides it */
    prevClose: Record<string, number>;
}

export const fetchBatchPrices = async (
    tickers: { ticker: string; market: 'TW' | 'US' | 'JP' }[]
): Promise<BatchPriceResult> => {
    const result: BatchPriceResult = { prices: {}, errors: [], fromCache: [], stale: [], prevClose: {} };

    // Deduplicate
    const unique = new Map<string, 'TW' | 'US' | 'JP'>();
    tickers.forEach(t => unique.set(t.ticker, t.market));

    const toFetch: { ticker: string; market: 'TW' | 'US' | 'JP' }[] = [];

    unique.forEach((market, ticker) => {
        const cacheKey = `price:${ticker}:${market}`;
        const cached = getCached<StockData>(cacheKey, CACHE_TTL.PRICE);
        if (cached) {
            result.prices[ticker] = cached.price;
            if (cached.prevClose) result.prevClose[ticker] = cached.prevClose;
            result.fromCache.push(ticker);
        } else {
            toFetch.push({ ticker, market });
        }
    });

    if (toFetch.length === 0) return result;

    const record = (ticker: string, market: 'TW' | 'US' | 'JP', data: StockData) => {
        result.prices[ticker] = data.price;
        if (data.prevClose) result.prevClose[ticker] = data.prevClose;
        if (data.stale) result.stale.push(ticker);
        else setCache(`price:${ticker}:${market}`, data);
    };

    // Markets are asked at the same time; what the primary source can't answer
    // falls through to Yahoo (the gateway serializes it).
    const orYahoo = async (ticker: string, market: Market, data: StockData | null | undefined) => {
        const quote = data ?? await fetchYahooPrice(ticker, market);
        if (quote) record(ticker, market, quote);
        else result.errors.push(ticker);
    };
    const of = (market: Market) => toFetch.filter(t => t.market === market).map(t => t.ticker);
    const tw = of('TW');
    const groups: Promise<unknown>[] = [
        ...(tw.length > 0 ? [fetchTWSEBatchPrices(tw).then(twse => Promise.all(tw.map(t => orYahoo(t, 'TW', twse[t]))))] : []),
        ...of('US').map(async t => orYahoo(t, 'US', await fetchFinnhubPrice(t))),
        ...of('JP').map(async t => orYahoo(t, 'JP', await fetchYahooJapanPrice(t))),
    ];
    await Promise.all(groups);

    return result;
};

// ============================================================
// Exchange Rate
// ============================================================

/**
 * FX rates. Primary source is open.er-api.com (free, CORS-enabled, one call
 * returns every USD rate) — independent of Yahoo's rate limiting.
 * Falls back to Yahoo charts if er-api is unreachable.
 *
 * Supported symbols: 'TWD=X' (USD→TWD), 'JPY=X' (USD→JPY), 'JPYTWD=X' (JPY→TWD).
 */
export const fetchExchangeRate = async (symbol: string = 'TWD=X'): Promise<number | null> => {
    const cacheKey = `fx:${symbol}`;
    const cached = getCached<number>(cacheKey, CACHE_TTL.FX_RATE);
    if (cached) return cached;

    const erRates = await fetchERApiRates();
    if (erRates) {
        // One call covers all supported symbols — cache them all
        setCache('fx:TWD=X', erRates.usdTwd);
        setCache('fx:JPY=X', erRates.usdJpy);
        setCache('fx:JPYTWD=X', erRates.usdTwd / erRates.usdJpy);

        if (symbol === 'TWD=X') return erRates.usdTwd;
        if (symbol === 'JPY=X') return erRates.usdJpy;
        if (symbol === 'JPYTWD=X') return erRates.usdTwd / erRates.usdJpy;
    }

    // Fallback: Yahoo
    try {
        if (symbol === 'JPYTWD=X') {
            return await fetchJPYToTWDCrossRateViaYahoo();
        }

        const { data } = await fetchYahoo(`/v8/finance/chart/${symbol}?interval=1d&range=1d`);
        const price = data?.chart?.result?.[0]?.meta?.regularMarketPrice;

        if (price) {
            setCache(cacheKey, price);
            return price;
        }
        return null;
    } catch (error) {
        console.error(`[API] FX rate failed (${symbol}):`, error);
        return null;
    }
};

const ER_API_URL = 'https://open.er-api.com/v6/latest/USD';

async function fetchERApiRates(): Promise<{ usdTwd: number; usdJpy: number } | null> {
    const existing = inFlight.get(ER_API_URL);
    if (existing) return existing;

    const doFetch = async () => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        try {
            const response = await fetch(ER_API_URL, { signal: controller.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const json = await response.json();
            const usdTwd = json?.rates?.TWD;
            const usdJpy = json?.rates?.JPY;
            if (json?.result === 'success' && usdTwd > 0 && usdJpy > 0) {
                return { usdTwd, usdJpy };
            }
            throw new Error('Missing TWD/JPY rates in response');
        } catch (error: any) {
            console.warn(`[API] er-api FX failed, falling back to Yahoo: ${error.message}`);
            return null;
        } finally {
            clearTimeout(timeoutId);
        }
    };

    const promise = doFetch().finally(() => { inFlight.delete(ER_API_URL); });
    inFlight.set(ER_API_URL, promise);
    return promise;
}

async function fetchJPYToTWDCrossRateViaYahoo(): Promise<number | null> {
    try {
        // Sequential to avoid burst
        const usdTwd = await fetchExchangeRate('TWD=X');
        const usdJpy = await fetchExchangeRate('JPY=X');

        if (usdTwd && usdJpy && usdJpy > 0) {
            const jpyToTwd = usdTwd / usdJpy;
            setCache('fx:JPYTWD=X', jpyToTwd);
            return jpyToTwd;
        }
        return null;
    } catch (error) {
        console.error('[API] JPY→TWD cross rate failed:', error);
        return null;
    }
}

// ============================================================
// Historical Exchange Rate
// ============================================================

export const fetchHistoricalExchangeRate = async (date: string, symbol: string = 'TWD=X'): Promise<number | null> => {
    const cacheKey = `fx_hist:${symbol}:${date}`;
    const cached = getCached<number>(cacheKey, CACHE_TTL.FX_HISTORY);
    if (cached) return cached;

    // A holiday or weekend takes the last rate before it (utils/fx.ts)
    const from = localISODate(new Date(Date.parse(`${date}T00:00:00`) - 10 * 86400000));
    const rate = rateOnDate((await fetchBars(symbol, from))?.series ?? [], date);
    if (rate) {
        setCache(cacheKey, rate);
        return rate;
    }
    // Yahoo is often rate-limited and FRED lags a week or more, so a recent
    // trade may have no dated quote yet: today's rate is the closest there is.
    // Not cached, so a later lookup can still find the dated one.
    if (isRecentForFx(date, localISODate())) {
        const current = await fetchExchangeRate(symbol);
        if (current) console.warn(`[API] no dated FX for ${symbol} ${date}, using today's rate`);
        return current;
    }
    return null;
};

// ============================================================
// Historical Series
// ============================================================

function rangeStartDate(range: string): Date {
    const d = new Date();
    switch (range) {
        case '1mo': d.setMonth(d.getMonth() - 1); break;
        case '3mo': d.setMonth(d.getMonth() - 3); break;
        case '6mo': d.setMonth(d.getMonth() - 6); break;
        case 'ytd': return new Date(d.getFullYear(), 0, 1);
        case '2y': d.setFullYear(d.getFullYear() - 2); break;
        case '5y': d.setFullYear(d.getFullYear() - 5); break;
        default: d.setFullYear(d.getFullYear() - 1); // '1y'
    }
    return d;
}

/** Daily bars of a Yahoo-style symbol since a date, oldest first; [] when no source has it. */
export async function fetchSeriesSince(symbol: string, from: string): Promise<Series> {
    const result = await fetchBars(symbol, from);
    if (!result) return [];
    const held = fromYahooSymbol(symbol);
    if (held?.market === 'TW' && result.series.length > 0) {
        if (result.source === 'tpex') recordTWExchange(held.ticker, 'otc');
        // TWSE and TPEx publish prices as traded: restate them for the splits the user recorded
        return adjustSeriesForSplits(result.series, readCollection('splits').filter(s => s.market === 'TW' && s.ticker === held.ticker));
    }
    if (held?.market === 'US' && result.source.startsWith('nasdaq:')) recordUSAssetClass(held.ticker, result.source.slice(7) as NasdaqAssetClass);
    return result.series;
}

export const fetchHistoricalSeries = (symbol: string, range: string = '1y'): Promise<Series> =>
    fetchSeriesSince(symbol, localISODate(rangeStartDate(range)));

// ------------------------------------------------------------
// Yahoo!ファイナンス history: queried in half-month windows so each fits on
// one 20-row page and past windows stay cached for good (server TTL). The
// same pages list stock splits ("分割：1株→100株"), which feed split
// detection. Closes are split-adjusted.
// ------------------------------------------------------------

export interface StockSplitEvent { date: string; ratio: number }

const yjWindows = new Map<string, Promise<{ rows: Series; splits: StockSplitEvent[] }>>();
const ymd = (d: Date) => localISODate(d).replace(/-/g, '');

function fetchYahooJapanWindow(code: string, from: Date, to: Date): Promise<{ rows: Series; splits: StockSplitEvent[] }> {
    const key = `${code}|${ymd(from)}|${ymd(to)}`;
    const existing = yjWindows.get(key);
    if (existing) return existing;
    const promise = (async () => {
        const rows: Series = [];
        const splits: StockSplitEvent[] = [];
        for (let page = 1; page <= 3; page++) {
            const response = await apiFetch(`/api/yjfinance/quote/${encodeURIComponent(code)}.T/history?from=${ymd(from)}&to=${ymd(to)}&timeFrame=d&page=${page}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const h = await response.json() as { kind?: string; rows?: Series; splits?: StockSplitEvent[]; hasNext?: boolean };
            if (h.kind !== 'history') throw new Error('unexpected response');
            rows.push(...(h.rows ?? []));
            splits.push(...(h.splits ?? []));
            if (!h.hasNext) break;
        }
        return { rows, splits };
    })().catch(error => {
        yjWindows.delete(key); // let a later call retry
        console.warn(`[API] Yahoo Japan history failed (${code} ${key}):`, error);
        return { rows: [] as Series, splits: [] as StockSplitEvent[] };
    });
    yjWindows.set(key, promise);
    return promise;
}

/** Daily closes (oldest first) and splits of a JP code from `since` to today. */
export async function fetchYahooJapanHistory(code: string, since: Date): Promise<{ series: Series; splits: StockSplitEvent[] }> {
    const windows: [Date, Date][] = [];
    const now = new Date();
    for (let y = since.getFullYear(), m = since.getMonth(); new Date(y, m, 1) <= now; m === 11 ? (y++, m = 0) : m++) {
        const lastDay = new Date(y, m + 1, 0).getDate();
        windows.push([new Date(y, m, 1), new Date(y, m, 15)], [new Date(y, m, 16), new Date(y, m, lastDay)]);
    }
    const results = await Promise.all(windows
        .filter(([, to]) => to >= since)
        .map(([from, to]) => fetchYahooJapanWindow(code, from < since ? since : from, to)));
    const start = localISODate(since);
    const byDate = new Map<string, number>();
    for (const r of results) for (const p of r.rows) if (p.date >= start) byDate.set(p.date, p.close);
    const series = [...byDate].map(([date, close]) => ({ date, close })).sort((a, b) => a.date.localeCompare(b.date));
    const splits = [...new Map(results.flatMap(r => r.splits).map(s => [s.date, s])).values()].sort((a, b) => a.date.localeCompare(b.date));
    if (series.length > 0) console.log(`[API] Yahoo Japan served ${series.length} points for ${code}`);
    return { series, splits };
}


// ------------------------------------------------------------
// Ex-dividend events (feed the "record this dividend?" inbox)
// ------------------------------------------------------------

async function fetchJsonOrNull(url: string): Promise<unknown> {
    try {
        const response = await apiFetch(url);
        return response.ok ? await response.json() : null;
    } catch {
        return null;
    }
}

/** Whole-market TW ex-dividend results between two dates: TWSE (listed) + TPEx (OTC). */
export async function fetchTWExDividends(from: Date, to: Date): Promise<DividendEvent[]> {
    const ymd = (d: Date) => localISODate(d).replace(/-/g, '');
    const slash = (d: Date) => localISODate(d).replace(/-/g, '/');
    const cacheKey = `twdiv:${ymd(from)}:${ymd(to)}`;
    const cached = getCached<DividendEvent[]>(cacheKey, CACHE_TTL.DIVIDENDS);
    if (cached) return cached;
    const [twse, tpex] = await Promise.all([
        fetchJsonOrNull(`/api/twse-www/rwd/zh/exRight/TWT49U?startDate=${ymd(from)}&endDate=${ymd(to)}&response=json`),
        fetchJsonOrNull(`/api/tpex/www/zh-tw/bulletin/exDailyQ?startDate=${slash(from)}&endDate=${slash(to)}&response=json`),
    ]);
    const events = [...parseTwseExRights(twse), ...parseTpexExRights(tpex)];
    // Both tables answered (an empty one is a real answer): worth keeping
    if (twse !== null && tpex !== null) setCache(cacheKey, events);
    return events;
}

/** Announced TW ex-dividend dates still to come (TWSE TWT48U + TPEx preview), whole market. */
export async function fetchUpcomingTWDividends(): Promise<DividendEvent[]> {
    const [twse, tpex] = await Promise.all([
        fetchJsonOrNull('/api/twse-www/rwd/zh/exRight/TWT48U?response=json'),
        fetchJsonOrNull('/api/tpex/openapi/v1/tpex_exright_prepost'),
    ]);
    return [...parseTwseExRightPreview(twse), ...parseTpexExRightPreview(tpex)];
}

/** Cash per share of a TWSE 權息 event (the summary table doesn't split stock and cash). */
export async function fetchTWExDividendCash(code: string, exDate: string): Promise<number | null> {
    const json = await fetchJsonOrNull(`/api/twse-www/rwd/zh/exRight/TWT49UDetail?STK_NO=${encodeURIComponent(code)}&T1=${exDate.replace(/-/g, '')}&response=json`);
    return parseTwseExRightDetail(json);
}

/** A US stock/ETF's dividend history from Nasdaq.com (same asset-class probing as history). */
export async function fetchUSDividends(symbol: string): Promise<DividendEvent[]> {
    const cacheKey = `usdiv:${symbol}`;
    const cached = getCached<DividendEvent[]>(cacheKey, CACHE_TTL.DIVIDENDS);
    if (cached) return cached;
    const known = usAssetClass[symbol];
    for (const assetClass of known ? [known] : (['stocks', 'etf'] as NasdaqAssetClass[])) {
        const json = await fetchJsonOrNull(`/api/nasdaq/api/quote/${encodeURIComponent(symbol)}/dividends?assetclass=${assetClass}`);
        if (json === null) return [];
        const events = parseNasdaqDividends(json, symbol);
        if (events === null) continue;
        recordUSAssetClass(symbol, assetClass);
        setCache(cacheKey, events);
        return events;
    }
    return [];
}

// ============================================================
// Stock Fundamentals
// ============================================================

// Yahoo's earnings.financialsChart quarterly entries carry labels like "1Q2024",
// which `new Date()` cannot parse. Convert to the quarter-end ISO date so the
// PE Band chart can align EPS with the price series.
const quarterLabelToDate = (label: string): string => {
    const m = label.match(/^([1-4])Q(\d{4})$/);
    if (m) {
        const ends = { '1': '03-31', '2': '06-30', '3': '09-30', '4': '12-31' } as const;
        return `${m[2]}-${ends[m[1] as '1' | '2' | '3' | '4']}`;
    }
    return label;
};

async function fetchYahooFundamentals(ticker: string, market: Market): Promise<StockFundamentals | null> {
    try {
        const symbol = toYahooSymbol(ticker, market);
        const modules = 'summaryDetail,defaultKeyStatistics,financialData,earnings,assetProfile';
        const { data } = await fetchYahoo(`/v10/finance/quoteSummary/${symbol}?modules=${modules}`);

        if (data.quoteSummary?.error) {
            throw new Error(JSON.stringify(data.quoteSummary.error));
        }

        const result = data.quoteSummary?.result?.[0];
        // Throw so an empty 200 response still falls through to the TWSE/Finnhub fallback
        if (!result) throw new Error('quoteSummary returned no result');

        const summary = result.summaryDetail || {};
        const keyStats = result.defaultKeyStatistics || {};
        const financial = result.financialData || {};
        const earnings = result.earnings?.financialsChart?.quarterly || [];
        const profile = result.assetProfile || {};

        const getRaw = (obj: any) => obj?.raw ?? obj ?? null;

        const fundamentals: StockFundamentals = {
            beta: getRaw(keyStats.beta),
            peTrailing: getRaw(summary.trailingPE),
            peForward: getRaw(summary.forwardPE),
            roe: getRaw(financial.returnOnEquity),
            epsGrowth: getRaw(keyStats.earningsQuarterlyGrowth),
            dividendYield: getRaw(summary.dividendYield),
            dividendRate: getRaw(summary.dividendRate),
            trailingEps: getRaw(keyStats.trailingEps),
            forwardEps: getRaw(keyStats.forwardEps),
            bookValue: getRaw(keyStats.bookValue),
            sector: profile.sector || null,
            industry: profile.industry || null,
            earningsHistory: earnings.map((e: any) => ({
                date: quarterLabelToDate(String(e.date ?? '')),
                eps: getRaw(e.actual) || getRaw(e.estimate)
            }))
        };

        return fundamentals;
    } catch {
        return null;
    }
}

const jsonOrNull = async (url: string): Promise<unknown> => {
    try {
        const response = await apiFetch(url, { timeoutMs: 20000 });
        if (response.status === 503 && url.startsWith('/api/finnhub/')) finnhubUnavailable = true;
        return response.ok ? await response.json() : null;
    } catch {
        return null;
    }
};

/** US: Finnhub ratios + quarterly EPS series, and the industry from the company profile. */
async function fetchUSFundamentals(ticker: string): Promise<Fundamentals | null> {
    if (finnhubUnavailable) return null;
    const symbol = encodeURIComponent(ticker);
    const etf = usAssetClass[ticker] === 'etf';
    const [metric, profile] = await Promise.all([
        jsonOrNull(`/api/finnhub/stock/metric?symbol=${symbol}&metric=all`),
        etf ? Promise.resolve(null) : jsonOrNull(`/api/finnhub/stock/profile2?symbol=${symbol}`),
    ]);
    const f = finnhubFundamentals(metric, profile);
    // Funds have an empty company profile and no earnings
    const fund = etf || (!!profile && typeof profile === 'object' && Object.keys(profile).length === 0 && !hasMetrics(f));
    return fund ? { ...(f ?? {}), industry: 'ETF' } : f;
}

/** TW: official P/E, yield and P/B (whole-market tables) + FinMind quarterly EPS and industry. */
async function fetchTWFundamentals(ticker: string, currentPrice?: number): Promise<Fundamentals | null> {
    const etf = /^00/.test(ticker);
    const since = `${new Date().getFullYear() - 6}-01-01`;
    const [listed, otc, statements, info] = await Promise.all([
        twExchange[ticker] === 'otc' ? Promise.resolve(null) : fetchMarketTable('/api/twse-openapi/v1/exchangeReport/BWIBBU_ALL', 'twse:bwibbu', ratioTable('Code', 'PEratio', 'DividendYield', 'PBratio')),
        twExchange[ticker] === 'tse' ? Promise.resolve(null) : fetchMarketTable('/api/tpex/openapi/v1/tpex_mainboard_peratio_analysis', 'tpex:peratio', ratioTable('SecuritiesCompanyCode', 'PriceEarningRatio', 'YieldRatio', 'PriceBookRatio')),
        // ETFs publish no statements: don't spend FinMind's hourly quota on them
        etf ? Promise.resolve(null) : jsonOrNull(`/api/finmind/data?dataset=TaiwanStockFinancialStatements&data_id=${encodeURIComponent(ticker)}&start_date=${since}`),
        etf ? Promise.resolve(null) : jsonOrNull(`/api/finmind/data?dataset=TaiwanStockInfo&data_id=${encodeURIComponent(ticker)}`),
    ]);
    return twFundamentals({
        ratios: listed?.[ticker] ?? otc?.[ticker],
        price: currentPrice,
        eps: finmindEps(statements),
        industry: etf ? 'ETF' : finmindIndustry(info, ticker),
    });
}

/** JP: 参考指標 of the Yahoo!ファイナンス quote page (the same page the price comes from). */
async function fetchJPFundamentals(ticker: string): Promise<Fundamentals | null> {
    const quote = await jsonOrNull(`/api/yjfinance/quote/${encodeURIComponent(ticker)}.T`) as { fundamentals?: Parameters<typeof jpFundamentals>[0] } | null;
    return jpFundamentals(quote?.fundamentals);
}

const detailsInFlight = new Map<string, Promise<(StockFundamentals & { error?: string }) | null>>();

/**
 * Fundamentals of one holding. The per-market sources above come first
 * because they answer; Yahoo's quoteSummary (crumb-protected and usually
 * rate-limited) only fills in when they have nothing. A miss is remembered
 * for a few minutes so remounts don't hammer the sources.
 */
export const fetchStockDetails = (
    ticker: string,
    market: 'TW' | 'US' | 'JP',
    currentPrice?: number
): Promise<StockFundamentals & { error?: string } | null> => {
    const cacheKey = `details:${ticker}:${market}`;
    const cached = getCached<StockFundamentals>(cacheKey, CACHE_TTL.FUNDAMENTALS);
    if (cached) return Promise.resolve(cached);
    if (getCached<boolean>(`details_miss:${ticker}:${market}`, CACHE_TTL.NEGATIVE)) return Promise.resolve(null);

    const existing = detailsInFlight.get(cacheKey);
    if (existing) return existing;
    const promise = (async () => {
        let found: Fundamentals | null = null;
        try {
            found = market === 'US' ? await fetchUSFundamentals(ticker)
                : market === 'TW' ? await fetchTWFundamentals(ticker, currentPrice)
                : await fetchJPFundamentals(ticker);
        } catch (error) {
            console.warn(`[API] fundamentals failed for ${ticker}:`, error);
        }
        // Funds have no company fundamentals; anything else without metrics may still be on Yahoo
        if (!hasMetrics(found) && found?.industry !== 'ETF') {
            const yahoo = await fetchYahooFundamentals(ticker, market);
            if (yahoo) found = { ...yahoo, ...Object.fromEntries(Object.entries(found ?? {}).filter(([, v]) => v !== undefined)) };
        }
        if (!found) {
            setCache(`details_miss:${ticker}:${market}`, true);
            return null;
        }
        const clean = Object.fromEntries(Object.entries(found).filter(([, v]) => v !== undefined)) as StockFundamentals;
        setCache(cacheKey, clean);
        return clean;
    })().finally(() => detailsInFlight.delete(cacheKey));
    detailsInFlight.set(cacheKey, promise);
    return promise;
};

// ============================================================
// Symbol lookup (company name → ticker)
// ============================================================

/** Fetch a whole-market JSON table once, with cache + in-flight dedup. */
type TableRow = Record<string, unknown>;

async function fetchMarketTable<T>(url: string, cacheKey: string, build: (rows: TableRow[]) => T | null): Promise<T | null> {
    const cached = getCached<T>(cacheKey, CACHE_TTL.FUNDAMENTALS);
    if (cached) return cached;

    const existing = inFlight.get(url) as Promise<T | null> | undefined;
    const promise = existing ?? (async () => {
        try {
            const response = await apiFetch(url, { timeoutMs: 20000 });
            if (!response.ok) return null;
            const rows = await response.json();
            if (!Array.isArray(rows)) return null;
            const table = build(rows);
            if (table) setCache(cacheKey, table);
            return table;
        } catch {
            return null;
        }
    })().finally(() => { inFlight.delete(url); });
    if (!existing) inFlight.set(url, promise);
    return await promise;
}

const codeNameMap = (codeField: string, nameField: string) => (rows: TableRow[]): Record<string, string> | null => {
    const map: Record<string, string> = {};
    for (const row of rows) {
        if (row?.[codeField] && row?.[nameField]) map[String(row[codeField])] = String(row[nameField]);
    }
    return Object.keys(map).length > 0 ? map : null;
};

/**
 * Code → Name for every TW security: TWSE daily quotes (listed, ETFs
 * included) merged with TPEx daily close quotes (OTC, incl. most bond ETFs).
 * Also teaches the exchange registry which side each code trades on.
 * Emerging-board (興櫃) codes are in neither, so misses are still expected.
 */
export async function fetchTWListing(): Promise<Record<string, string> | null> {
    const [listed, otc] = await Promise.all([
        fetchMarketTable('/api/twse-openapi/v1/exchangeReport/STOCK_DAY_ALL', 'twse:listing', codeNameMap('Code', 'Name')),
        fetchMarketTable('/api/tpex/openapi/v1/tpex_mainboard_daily_close_quotes', 'tpex:listing', codeNameMap('SecuritiesCompanyCode', 'CompanyName')),
    ]);
    if (!listed && !otc) return null;
    Object.keys(listed ?? {}).forEach(code => recordTWExchange(code, 'tse'));
    Object.keys(otc ?? {}).forEach(code => recordTWExchange(code, 'otc'));
    return { ...(otc ?? {}), ...(listed ?? {}) };
}

export interface SymbolSearchHit {
    symbol: string;
    displaySymbol: string;
    description: string;
    type: string;
}

/**
 * Finnhub symbol search. `null` means the lookup itself was unavailable
 * (no key / 503 / network) — callers must not treat that as "no such
 * ticker"; an empty array does mean the query matched nothing.
 */
export async function fetchSymbolSearch(query: string): Promise<SymbolSearchHit[] | null> {
    if (finnhubUnavailable || !query.trim()) return null;

    const cacheKey = `symsearch:${query.toLowerCase()}`;
    const cached = getCached<SymbolSearchHit[]>(cacheKey, CACHE_TTL.FUNDAMENTALS);
    if (cached) return cached;

    try {
        const response = await apiFetch(`/api/finnhub/search?q=${encodeURIComponent(query)}`, { timeoutMs: 15000 });
        if (response.status === 503) { finnhubUnavailable = true; return null; }
        if (!response.ok) return null;

        const rows = (await response.json())?.result;
        if (!Array.isArray(rows)) return null;

        const hits: SymbolSearchHit[] = rows.map((r: any) => ({
            symbol: String(r?.symbol ?? ''),
            displaySymbol: String(r?.displaySymbol ?? ''),
            description: String(r?.description ?? ''),
            type: String(r?.type ?? ''),
        }));
        setCache(cacheKey, hits);
        return hits;
    } catch {
        return null;
    }
}

/**
 * Resolve a US/JP company name (or unverified symbol) to a ticker, retrying
 * with progressively simplified queries. Returns `undefined` when the lookup
 * service itself is unavailable — distinct from `null`, "no such security".
 */
export async function lookupSymbol(market: Market, query: string): Promise<SymbolMatch | null | undefined> {
    for (const q of symbolSearchQueries(query)) {
        const hits = await fetchSymbolSearch(q);
        if (!hits) return undefined;

        // An exact symbol hit confirms what we were given — it must win over
        // "best match", or verifying BRK.B would hand back BRK.A.
        const exact = hits.find(h => h.symbol.toUpperCase() === q.toUpperCase() || h.displaySymbol.toUpperCase() === q.toUpperCase());
        if (exact) return { symbol: exact.symbol.toUpperCase(), description: exact.description };

        const match = pickFinnhubMatch(hits, market);
        if (match) return match;
    }
    return null;
}

// ------------------------------------------------------------
// Fundamentals fallbacks (through the local API gateway)
// ------------------------------------------------------------

/**
 * TWSE BWIBBU_ALL: official daily P/E, dividend yield (%), and P/B for every
 * listed stock. Combined with the current price this yields EPS, dividend
 * per share, and book value per share. One request covers the whole market.
 */
type Ratios = { pe: number | null; yieldPct: number | null; pb: number | null };

const positiveNum = (v: unknown) => {
    const n = parseFloat(String(v));
    return Number.isFinite(n) && n > 0 ? n : null;
};

const ratioTable = (codeField: string, peField: string, yieldField: string, pbField: string) => (rows: TableRow[]): Record<string, Ratios> | null => {
    const map: Record<string, Ratios> = {};
    for (const row of rows) {
        if (row?.[codeField]) {
            map[String(row[codeField])] = { pe: positiveNum(row[peField]), yieldPct: positiveNum(row[yieldField]), pb: positiveNum(row[pbField]) };
        }
    }
    return Object.keys(map).length > 0 ? map : null;
};

// ------------------------------------------------------------
// Stock news (for the AI short report)
// US → Finnhub company-news; TW/JP (and Finnhub failure) →
// Google News RSS search via the /api/gnews/ middleware route.
// ------------------------------------------------------------

export interface NewsItem {
    title: string;
    source: string;
    date: string; // YYYY-MM-DD
    link: string;
}

const NEWS_TTL = 30 * 60 * 1000;
const NEWS_LIMIT = 8;

const toIsoDate = (d: Date) => d.toISOString().split('T')[0];

async function fetchFinnhubNews(ticker: string, days: number): Promise<NewsItem[] | null> {
    if (finnhubUnavailable) return null;
    const to = new Date();
    const from = new Date(to.getTime() - days * 86400 * 1000);
    try {
        const response = await apiFetch(
            `/api/finnhub/company-news?symbol=${encodeURIComponent(ticker)}&from=${toIsoDate(from)}&to=${toIsoDate(to)}`,
            { timeoutMs: 15000 }
        );
        if (response.status === 503) { finnhubUnavailable = true; return null; }
        if (!response.ok) return null;
        const rows = await response.json();
        if (!Array.isArray(rows)) return null;
        return rows
            .filter((r: any) => r?.headline && r?.datetime)
            .slice(0, NEWS_LIMIT)
            .map((r: any) => ({
                title: String(r.headline),
                source: String(r.source ?? ''),
                date: toIsoDate(new Date(r.datetime * 1000)),
                link: String(r.url ?? ''),
            }));
    } catch {
        return null;
    }
}

async function fetchGoogleNews(ticker: string, market: 'TW' | 'US' | 'JP', days: number): Promise<NewsItem[] | null> {
    const localized = {
        TW: { q: `${ticker} 股票`, hl: 'zh-TW', gl: 'TW', ceid: 'TW:zh-Hant' },
        JP: { q: `${ticker} 株価`, hl: 'ja', gl: 'JP', ceid: 'JP:ja' },
        US: { q: `${ticker} stock`, hl: 'en-US', gl: 'US', ceid: 'US:en' },
    }[market];
    const url = `/api/gnews/rss/search?q=${encodeURIComponent(localized.q)}&hl=${localized.hl}&gl=${localized.gl}&ceid=${localized.ceid}`;

    try {
        const response = await apiFetch(url, { timeoutMs: 15000 });
        if (!response.ok) return null;
        const xml = new DOMParser().parseFromString(await response.text(), 'text/xml');
        const cutoff = Date.now() - days * 86400 * 1000;
        const items: NewsItem[] = [];
        for (const item of Array.from(xml.querySelectorAll('item'))) {
            const title = item.querySelector('title')?.textContent?.trim();
            if (!title) continue;
            const pub = new Date(item.querySelector('pubDate')?.textContent ?? '');
            if (!Number.isFinite(pub.getTime()) || pub.getTime() < cutoff) continue;
            items.push({
                title,
                source: item.querySelector('source')?.textContent?.trim() ?? '',
                date: toIsoDate(pub),
                link: item.querySelector('link')?.textContent?.trim() ?? '',
            });
            if (items.length >= NEWS_LIMIT) break;
        }
        return items;
    } catch {
        return null;
    }
}

/** Recent news headlines for one ticker; empty array when nothing is available. */
export const fetchStockNews = async (ticker: string, market: 'TW' | 'US' | 'JP', days = 7): Promise<NewsItem[]> => {
    const cacheKey = `news:${market}:${ticker}`;
    const cached = getCached<NewsItem[]>(cacheKey, NEWS_TTL);
    if (cached) return cached;

    let items: NewsItem[] | null = null;
    if (market === 'US') items = await fetchFinnhubNews(ticker, days);
    if (!items || items.length === 0) items = await fetchGoogleNews(ticker, market, days);

    const result = items ?? [];
    if (result.length > 0) setCache(cacheKey, result);
    return result;
};

// ============================================================
// Bond Terms Lookup (US Treasury Fiscal Data API + OpenFIGI)
// ============================================================

const BOND_TERMS_TTL = 30 * 24 * 60 * 60 * 1000;

async function fetchTreasuryTermsByCusip(cusip: string): Promise<BondTermsDraft | null> {
    try {
        const url = `/api/treasury/services/api/fiscal_service/v1/accounting/od/auctions_query?filter=cusip:eq:${encodeURIComponent(cusip)}&sort=-issue_date&page[size]=5`;
        const response = await apiFetch(url, { timeoutMs: 12000 });
        if (!response.ok) return null;
        return parseTreasuryAuctionTerms(await response.json());
    } catch {
        return null;
    }
}

async function fetchOpenFigiTerms(code: string, cusip: string | null): Promise<BondTermsDraft | null> {
    try {
        const jobs = code.length === 12
            ? [
                { idType: 'ID_ISIN', idValue: code },
                ...(cusip ? [{ idType: 'ID_CUSIP', idValue: cusip }] : []),
            ]
            : [{ idType: 'ID_CUSIP', idValue: code }];
        const response = await apiFetch('/api/openfigi/v3/mapping', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(jobs),
            timeoutMs: 12000,
        });
        if (!response.ok) return null;
        return parseOpenFigiBondTerms(await response.json());
    } catch {
        return null;
    }
}

/** Look up bond terms (name, couponRate, frequency, maturity, dayCount) for an ISIN or CUSIP. */
export const fetchBondTerms = async (rawCode: string): Promise<BondTermsDraft | null> => {
    const code = rawCode.trim().toUpperCase();
    if (!isValidBondIdentifier(code)) return null;
    const cacheKey = `bond_terms:${code}`;
    const cached = getCached<BondTermsDraft>(cacheKey, BOND_TERMS_TTL);
    if (cached) return cached;

    const existing = inFlight.get(cacheKey);
    if (existing) return existing;

    const promise = (async (): Promise<BondTermsDraft | null> => {
        const cusip = extractCusipFromCode(code);
        // US Treasury CUSIPs start with 912 (91279x Bills, 91281x Bonds, 91282x Notes)
        if (cusip && cusip.startsWith('912')) {
            const treasury = await fetchTreasuryTermsByCusip(cusip);
            if (treasury) {
                setCache(cacheKey, treasury);
                return treasury;
            }
        }
        const figi = await fetchOpenFigiTerms(code, cusip);
        if (figi) {
            setCache(cacheKey, figi);
            return figi;
        }
        if (cusip && !cusip.startsWith('912')) {
            const treasury = await fetchTreasuryTermsByCusip(cusip);
            if (treasury) {
                setCache(cacheKey, treasury);
                return treasury;
            }
        }
        return null;
    })();

    inFlight.set(cacheKey, promise);
    try {
        return await promise;
    } finally {
        inFlight.delete(cacheKey);
    }
};


// ------------------------------------------------------------
// Calendar events: earnings, 法說會, split announcements, macro releases.
// Parsing lives in utils/events.ts; the middleware caches each source
// (server/cacheTtl.ts), so the calendar can ask again on every month change.
// ------------------------------------------------------------

/** US earnings dates between two days (Finnhub, free tier: US only). */
export async function fetchUSEarnings(symbol: string, from: string, to: string): Promise<MarketEvent[]> {
    return parseFinnhubEarnings(await fetchJsonOrNull(`/api/finnhub/calendar/earnings?from=${from}&to=${to}&symbol=${encodeURIComponent(symbol)}`));
}

/** A JP company's 決算発表日 from its Yahoo!ファイナンス quote page (already fetched for prices). */
export async function fetchJPEarnings(code: string): Promise<MarketEvent[]> {
    const json = await fetchJsonOrNull(`/api/yjfinance/quote/${encodeURIComponent(code)}.T`) as { name?: string | null; earnings?: { date: string; announced: boolean } | null } | null;
    const e = json?.earnings;
    if (!e) return [];
    return [{
        id: `earnings:JP:${code}:${e.date}`, date: e.date, kind: 'earnings', market: 'JP', ticker: code,
        title: `${code} 決算発表`, detail: [json?.name, e.announced ? '已公布' : '預定'].filter(Boolean).join('・'), past: e.announced,
    }];
}

/** TW 法說會 of the held codes in one month (both markets). */
export async function fetchTWConferences(year: number, month: number, held: ReadonlySet<string>): Promise<MarketEvent[]> {
    if (held.size === 0) return [];
    const roc = year - 1911;
    const [sii, otc] = await Promise.all((['sii', 'otc'] as const).map(m => fetchJsonOrNull(`/api/mops/conferences?market=${m}&year=${roc}&month=${month}`)));
    return [...conferenceEvents(sii, held), ...conferenceEvents(otc, held)];
}

/** Market-moving macro releases of one day (Nasdaq economic calendar, Taipei time). */
export async function fetchMacroEvents(date: string): Promise<MarketEvent[]> {
    return parseMacroEvents(await fetchJsonOrNull(`/api/nasdaq/api/calendar/economicevents?date=${date}`), date);
}

/** Announced US splits of held symbols (Nasdaq splits calendar, upcoming). */
export async function fetchUSSplitCalendar(held: ReadonlySet<string>): Promise<MarketEvent[]> {
    if (held.size === 0) return [];
    return parseNasdaqSplits(await fetchJsonOrNull(`/api/nasdaq/api/calendar/splits`), held);
}

// ------------------------------------------------------------
// News page: allowlisted sources only (utils/news.ts). Google News queries
// carry a site: filter so the allowlist doesn't empty them; Finnhub adds
// Reuters / CNBC / Bloomberg items for US symbols and the market feed.
// ------------------------------------------------------------

const GNEWS_EDITION = {
    zh: 'hl=zh-TW&gl=TW&ceid=TW:zh-Hant',
    ja: 'hl=ja&gl=JP&ceid=JP:ja',
    en: 'hl=en-US&gl=US&ceid=US:en',
} as const;

async function googleNews(query: string, lang: keyof typeof GNEWS_EDITION, tickers: string[] = []): Promise<NewsArticle[]> {
    try {
        const response = await apiFetch(`/api/gnews/rss/search?q=${encodeURIComponent(`${query} ${siteFilter(lang)}`)}&${GNEWS_EDITION[lang]}`);
        return response.ok ? parseGoogleNewsRss(await response.text(), tickers) : [];
    } catch {
        return [];
    }
}

/** A week of allowlisted news about one holding. */
export async function fetchHoldingNews(market: Market, ticker: string): Promise<NewsArticle[]> {
    const name = searchName(getStockName(market, ticker));
    const tickers = [ticker];
    const about = (list: NewsArticle[]) => list.filter(a => mentions(a.title, ticker, name));
    if (market === 'TW') return about(await googleNews(`${name ?? ticker} when:7d`, 'zh', tickers));
    if (market === 'JP') return about(await googleNews(`${name ?? ticker} when:7d`, 'ja', tickers));
    const to = new Date();
    const from = new Date(to.getTime() - 7 * 86400000);
    const [finnhub, google] = await Promise.all([
        fetchJsonOrNull(`/api/finnhub/company-news?symbol=${encodeURIComponent(ticker)}&from=${localISODate(from)}&to=${localISODate(to)}`).then(j => parseFinnhubNews(j, tickers)),
        googleNews(`${name ? `"${name}"` : `${ticker} stock`} when:7d`, 'en', tickers).then(about),
    ]);
    // Finnhub tags its items by symbol, so they stay even when the headline doesn't name it
    return [...finnhub, ...google];
}

/** Two days of allowlisted market news: 台股, 日経平均, Wall Street, and Finnhub's general feed. */
export async function fetchMarketNews(): Promise<NewsArticle[]> {
    const lists = await Promise.all([
        googleNews('台股 when:2d', 'zh'),
        googleNews('日経平均 when:2d', 'ja'),
        googleNews('(stocks OR "Wall Street" OR Fed) when:2d', 'en'),
        fetchJsonOrNull('/api/finnhub/news?category=general').then(j => parseFinnhubNews(j)),
    ]);
    return lists.flat();
}
