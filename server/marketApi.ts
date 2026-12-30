// ------------------------------------------------------------
// The app's API gateway, as a Vite plugin. It serves both `npm run dev`
// and the built app (`npm start` = vite preview), so the production bundle
// has the same data path.
//
//   /api/data/*    → the user's SQLite store (server/dataApi.ts)
//   /api/claude/*  → advisor chat via the local `claude -p` CLI
//   /api/agy/*     → Gemini via the local Antigravity CLI
//   /api/files/text → a statement file as text (server/fileText.ts)
//   /api/history   → daily price bars, stored on this machine (server/history.ts)
//   everything in ROUTES → a market-data upstream
//
// Upstream requests go through curl subprocesses with a priority queue per
// host (hostQueue.ts), a disk cache with stale-while-error (marketCache.ts)
// and TTLs per URL (cacheTtl.ts).
// ------------------------------------------------------------

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { getCacheTTL } from './cacheTtl';
import { cooldownMs, HostQueue, type HostPolicy, type Priority } from './hostQueue';
import { MarketCache } from './marketCache';
import { createHistoryService, isHistorySymbol, seedHistory } from './history';
import { createDataApi } from './dataApi';
import { defaultDbPath } from './db/schema';
import { FileTextError, fileToText } from './fileText';
import { createClaudeAdvisorApi } from './claudeAdvisor';
import { createAgyGeminiApi } from './agyGemini';
import { compactYahooJapan } from './yahooJapan';
import { compactMops, mopsConferenceBody } from './mops';
import { localISODate } from '../src/utils/format';

export interface MarketApiOptions {
    finnhubKey?: string;
    geminiKey?: string;
    /** API_LOG=verbose in .env.local re-enables the per-request 200/cache-hit lines */
    verbose?: boolean;
}

/** Request spacing per host. Serial unless the host is known to take more. */
const HOST_POLICY: Record<string, HostPolicy> = {
    'query1.finance.yahoo.com': { gapMs: 2000 },
    'mis.twse.com.tw': { gapMs: 300 },
    'www.twse.com.tw': { gapMs: 500 },
    'openapi.twse.com.tw': { gapMs: 300 },
    'fred.stlouisfed.org': { gapMs: 300, concurrency: 2 },
    'finnhub.io': { gapMs: 120, concurrency: 3, perMinute: 55 }, // free tier: 60 a minute
    'generativelanguage.googleapis.com': { gapMs: 300 },
    'news.google.com': { gapMs: 500 },
    'www.tpex.org.tw': { gapMs: 500 },
    'api.nasdaq.com': { gapMs: 300, concurrency: 2 },
    'finance.yahoo.co.jp': { gapMs: 400 },
    'api.fiscaldata.treasury.gov': { gapMs: 300 },
    'api.openfigi.com': { gapMs: 400 },
    'api.finmindtrade.com': { gapMs: 400 },
    'mopsov.twse.com.tw': { gapMs: 3000 }, // blocks rapid requests ("FOR SECURITY REASONS")
};
const DEFAULT_POLICY: HostPolicy = { gapMs: 500 };

const CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

/** Hosts that return HTML pages: reduced to the JSON the client needs before
 *  caching (null = page didn't parse → treated as an upstream error). */
const RESPONSE_TRANSFORMS: Record<string, (url: string, body: string) => string | null> = {
    'finance.yahoo.co.jp': compactYahooJapan,
    'mopsov.twse.com.tw': compactMops,
};

interface Entry { data: string; statusCode: number; stale?: boolean; retryAfter?: number }

/** Local prefix → upstream base; `allow` restricts the path below it. */
const ROUTES: { prefix: string; base: string; allow?: RegExp }[] = [
    { prefix: '/api/yahoo/', base: 'https://query1.finance.yahoo.com/', allow: /^v(8|10)\// },
    { prefix: '/api/twse/', base: 'https://mis.twse.com.tw/' },
    { prefix: '/api/twse-www/', base: 'https://www.twse.com.tw/' },
    { prefix: '/api/twse-openapi/', base: 'https://openapi.twse.com.tw/' },
    { prefix: '/api/tpex/', base: 'https://www.tpex.org.tw/' },
    { prefix: '/api/fred/', base: 'https://fred.stlouisfed.org/' },
    { prefix: '/api/gnews/', base: 'https://news.google.com/', allow: /^rss\// },
    { prefix: '/api/nasdaq/', base: 'https://api.nasdaq.com/', allow: /^api\/(quote|calendar)\// },
    { prefix: '/api/yjfinance/', base: 'https://finance.yahoo.co.jp/', allow: /^quote\/[0-9A-Z]{4}\.T(\/history)?(\?|$)/ },
    { prefix: '/api/finmind/', base: 'https://api.finmindtrade.com/api/v4/', allow: /^data\?/ },
    { prefix: '/api/treasury/', base: 'https://api.fiscaldata.treasury.gov/', allow: /^services\/api\/fiscal_service\// },
    { prefix: '/api/finnhub/', base: 'https://finnhub.io/api/v1/' },
];

/** Upstream URL of a local request; null = no such route, 'invalid' = path not allowed. */
export function upstreamUrl(localUrl: string): string | null | 'invalid' {
    const route = ROUTES.find(r => localUrl.startsWith(r.prefix));
    if (!route) return null;
    const rest = localUrl.slice(route.prefix.length);
    return route.allow && !route.allow.test(rest) ? 'invalid' : route.base + rest;
}

/** Quotes first, calendar and news last; everything else in between. */
export function priorityOf(url: string): Priority {
    if (/getStockInfo|finnhub\.io\/api\/v1\/quote\?|yahoo\.co\.jp\/quote\/[0-9A-Z]{4}\.T$|range=1d/.test(url)) return 0;
    if (/\/calendar\/|news|ajax_t100sb02_1/.test(url)) return 2;
    return 1;
}

/**
 * Only the app's own pages may call the API. Any website can make a browser
 * POST to localhost, and /api/data/reset or a paid advisor chat would obey.
 * Requests without these headers (curl, tests) don't come from a web page.
 */
export function isCrossSite(headers: IncomingMessage['headers']): boolean {
    const site = headers['sec-fetch-site'];
    if (typeof site === 'string' && site !== 'same-origin' && site !== 'none') return true;
    if (!headers.origin) return false;
    try { return new URL(headers.origin).host !== headers.host; } catch { return true; }
}

const redact = (url: string) => url.replace(/token=[^&]+/, 'token=***').replace(/key=[^&]+/, 'key=***');
const withParam = (url: string, param: string) => `${url}${url.includes('?') ? '&' : '?'}${param}`;

function json(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
}

const readBody = async (req: IncomingMessage, maxBytes?: number): Promise<string> => (await readBytes(req, maxBytes)).toString('utf-8');

function readBytes(req: IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        req.on('data', (c: Buffer) => {
            size += c.length;
            if (size > maxBytes) { reject(new Error('Body too large')); req.destroy(); return; }
            chunks.push(c);
        });
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', reject);
    });
}

/** Statement files, and photos of a passbook on their way to Gemini */
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** This many 5xx answers in a row and the host is left alone for a while. */
const FAILURE_RUN = 3;

function createUpstream(cache: MarketCache, verbose: boolean) {
    const queues = new Map<string, HostQueue>();
    const queueOf = (host: string) => {
        let q = queues.get(host);
        if (!q) { q = new HostQueue(HOST_POLICY[host] ?? DEFAULT_POLICY); queues.set(host, q); }
        return q;
    };
    // host → consecutive 429s and when the last one came; the host is left alone meanwhile
    const limited = new Map<string, { strikes: number; at: number }>();
    const cooldownLeft = (host: string) => {
        const l = limited.get(host);
        return l ? Math.max(0, l.at + cooldownMs(l.strikes) - Date.now()) : 0;
    };
    // Some hosts (Yahoo!ファイナンス) refuse with 500s instead of a 429: a run of them counts as one
    const failures = new Map<string, number>();
    const strike = (host: string) => {
        // Requests already in flight when the first refusal came aren't new strikes
        if (cooldownLeft(host) === 0) limited.set(host, { strikes: (limited.get(host)?.strikes ?? 0) + 1, at: Date.now() });
        console.warn(`[api] ${host} refuses requests — leaving it alone for ${Math.ceil(cooldownLeft(host) / 1000)}s`);
    };
    // The same URL asked for twice while queued or running is one request
    const inFlight = new Map<string, Promise<Entry>>();

    function curl(url: string, postBody?: string): Promise<Entry> {
        // curl as a subprocess — isolated from the Node.js TLS/HTTP stack.
        // execFile (no shell) so the client-controlled URL can't inject commands.
        // Yahoo and Nasdaq require a browser UA (Nasdaq never answers without
        // one); FRED rejects a browser UA on curl's TLS fingerprint (connection
        // reset), so only spoof where it's needed.
        const uaArgs = url.includes('yahoo.com') || url.includes('api.nasdaq.com') ? ['-H', `User-Agent: ${CHROME_UA}`] : [];
        const mops = url.includes('mopsov.twse.com.tw');
        // LLM generation is slow; give it a much longer deadline
        const maxTime = postBody === undefined ? 15 : mops ? 30 : 90;
        // MOPS takes the form its page posts; everything else here posts JSON
        const postArgs = postBody === undefined ? []
            : ['-X', 'POST', '-H', `Content-Type: ${mops ? 'application/x-www-form-urlencoded' : 'application/json'}`, '--data-binary', '@-'];
        return new Promise(resolve => {
            const child = execFile('curl', ['-s', '--compressed', '-w', '\n%{http_code}', ...uaArgs, ...postArgs, '--max-time', String(maxTime), '--', url], {
                encoding: 'utf-8',
                timeout: (maxTime + 5) * 1000,
                maxBuffer: 64 * 1024 * 1024, // whole-market TWSE/TPEx tables are several MB
            }, (err, stdout) => {
                if (err) {
                    // The message holds the command line, and so the URL with its key
                    console.error(`[api] curl failed (${err.code ?? 'timeout'}) ${redact(url)}`);
                    resolve({ data: JSON.stringify({ error: 'curl failed' }), statusCode: 502 });
                    return;
                }
                const cut = stdout.lastIndexOf('\n');
                const statusCode = parseInt(stdout.slice(cut + 1), 10) || 500;
                const data = stdout.slice(0, Math.max(0, cut));
                if (statusCode !== 200) console.warn(`[api] ${statusCode} ${redact(url)}`);
                else if (verbose) console.log(`[api] 200 (${data.length}b) ${redact(url)}`);
                resolve({ data, statusCode });
            });
            child.stdin?.end(postBody);
        });
    }

    const rateLimited = (host: string): Entry => ({
        data: JSON.stringify({ error: 'rate limited (cooldown)' }), statusCode: 429, retryAfter: Math.max(1, Math.ceil(cooldownLeft(host) / 1000)),
    });

    /** Cached GET (or cacheable POST lookup): fresh copy, else upstream, else the stale copy. */
    function get(url: string, { postBody, priority = priorityOf(url), store = true }: { postBody?: string; priority?: Priority; store?: boolean } = {}): Promise<Entry> {
        const key = postBody ? `${url}::${postBody}` : url;
        const host = new URL(url).host;
        const cached = store ? cache.getResponse(key) : undefined;
        if (cached && Date.now() - cached.timestamp < getCacheTTL(url)) {
            if (verbose) console.log(`[api] cache hit ${redact(url)}`);
            return Promise.resolve({ data: cached.data, statusCode: 200 });
        }
        const staleOr = (entry: Entry): Entry => {
            if (!cached) return entry;
            console.log(`[api] serving stale (${entry.statusCode}) ${redact(url)}`);
            return { data: cached.data, statusCode: 200, stale: true };
        };
        if (cooldownLeft(host) > 0) return Promise.resolve(staleOr(rateLimited(host)));

        const running = inFlight.get(key);
        if (running) return running;
        const promise = queueOf(host).add(async (): Promise<Entry> => {
            // The host may have started refusing while this one waited
            if (cooldownLeft(host) > 0) return staleOr(rateLimited(host));
            let entry = await curl(url, postBody);
            const transform = RESPONSE_TRANSFORMS[host];
            if (transform && entry.statusCode === 200) {
                const compacted = transform(url, entry.data);
                if (compacted === null) console.warn(`[api] could not parse ${redact(url)}`);
                entry = compacted === null ? { data: JSON.stringify({ error: 'unparseable page' }), statusCode: 502 } : { data: compacted, statusCode: 200 };
            }
            if (entry.statusCode === 200) {
                limited.delete(host);
                failures.delete(host);
                if (store) cache.setResponse(key, entry.data);
                return entry;
            }
            if (entry.statusCode === 429) {
                strike(host);
                return staleOr(rateLimited(host));
            }
            if (entry.statusCode >= 500) {
                const n = (failures.get(host) ?? 0) + 1;
                failures.set(host, n);
                if (n >= FAILURE_RUN) { failures.delete(host); strike(host); }
            }
            return staleOr(entry);
        }, priority).finally(() => { inFlight.delete(key); });
        inFlight.set(key, promise);
        return promise;
    }

    /** POST passthrough (LLM calls): queued, never cached. */
    const post = (url: string, body: string) => queueOf(new URL(url).host).add(() => curl(url, body), 0);

    return { get, post };
}

function createHandler({ finnhubKey, geminiKey, verbose = false }: MarketApiOptions) {
    const cacheDir = path.resolve('node_modules/.cache');
    const cache = new MarketCache(process.env.SDUCK_CACHE ? path.resolve(process.env.SDUCK_CACHE) : path.join(cacheDir, 'sduck-market.db'));
    const oldHistory: Parameters<typeof seedHistory>[1] = [];
    const imported = cache.importJson(path.join(cacheDir, 'sduck-api-cache.json'), r => oldHistory.push(r));
    if (imported > 0) console.log(`[api] moved ${imported} cached responses and the history of ${seedHistory(cache, oldHistory)} symbols to sduck-market.db`);
    cache.pruneResponses();

    const upstream = createUpstream(cache, verbose);
    const getHistory = createHistoryService({
        cache,
        fetchText: async (url, options) => {
            const entry = await upstream.get(url, options);
            // A stale report would look like "no new bars"; the service keeps its own copy
            return entry.statusCode === 200 && !entry.stale ? entry.data : null;
        },
    });

    const dbPath = defaultDbPath(process.cwd());
    const dataApi = createDataApi(dbPath);
    // Vite re-creates the handler when it restarts in the same process: only the latest one keeps the schedule
    const running = globalThis as { __sduckBackup?: { stop(): void } };
    running.__sduckBackup?.stop();
    running.__sduckBackup = dataApi.backup;
    dataApi.backup.start();
    const claudeApi = createClaudeAdvisorApi({ projectRoot: process.cwd(), dbPath, today: () => localISODate() });
    const agyApi = createAgyGeminiApi();
    let finnhubKeyWarned = false;

    const send = (res: ServerResponse, entry: Entry, type = 'application/json') => {
        res.writeHead(entry.statusCode, {
            'Content-Type': type,
            ...(entry.stale ? { 'X-Stale': 'true' } : {}),
            ...(entry.retryAfter ? { 'Retry-After': String(entry.retryAfter) } : {}),
        });
        res.end(entry.data);
    };

    /**
     * /api/history?from=YYYY-MM-DD&symbols=A,B,…: one line of JSON per symbol,
     * written as each is ready, with the bars as columns. One request covers a
     * whole portfolio, so history never fills the browser's few connections.
     */
    async function history(url: URL, res: ServerResponse) {
        const from = url.searchParams.get('from') ?? '';
        const symbols = [...new Set((url.searchParams.get('symbols') ?? '').split(',').filter(Boolean))];
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || symbols.length === 0 || symbols.length > 200 || !symbols.every(isHistorySymbol)) {
            return json(res, 400, { error: 'Invalid query' });
        }
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
        await Promise.all(symbols.map(async symbol => {
            const r = await getHistory(symbol, from).catch(error => {
                console.error(`[api] history failed for ${symbol}:`, error);
                return { symbol, source: 'none', stale: true, bars: [] };
            });
            const column = (pick: (b: typeof r.bars[number]) => number | undefined) =>
                (r.bars.some(b => pick(b) !== undefined) ? r.bars.map(b => pick(b) ?? null) : undefined);
            res.write(`${JSON.stringify({
                symbol, source: r.source, stale: r.stale || undefined, d: r.bars.map(b => b.date), c: r.bars.map(b => b.close),
                o: column(b => b.open), h: column(b => b.high), l: column(b => b.low), v: column(b => b.volume),
            })}\n`);
        }));
        res.end();
    }

    async function route(req: IncomingMessage, res: ServerResponse, url: string): Promise<boolean> {
        if (await dataApi(req, res) || await claudeApi(req, res) || await agyApi(req, res)) return true;

        if (url.startsWith('/api/history?')) {
            await history(new URL(url, 'http://localhost'), res);
            return true;
        }
        if (url === '/api/files/text' && req.method === 'POST') {
            // A statement file → its rows as text, read here and kept nowhere
            const password = decodeURIComponent(String(req.headers['x-file-password'] ?? ''));
            try {
                json(res, 200, { text: await fileToText(await readBytes(req, MAX_FILE_BYTES), password || undefined) });
            } catch (error) {
                if (!(error instanceof FileTextError)) throw error;
                json(res, 422, { error: error.message, code: error.code });
            }
            return true;
        }
        if (url.startsWith('/api/gemini/')) {
            if (!geminiKey) json(res, 503, { error: 'GEMINI_API_KEY not configured in .env.local' });
            else send(res, await upstream.post(withParam(`https://generativelanguage.googleapis.com/${url.slice('/api/gemini/'.length)}`, `key=${geminiKey}`), await readBody(req, MAX_FILE_BYTES)));
            return true;
        }
        if (url.startsWith('/api/mops/conferences?')) {
            // 法人說明會 for one market and month: ?market=sii|otc&year=<ROC year>&month=1..12
            const q = new URL(url, 'http://localhost').searchParams;
            const market = q.get('market');
            const year = Number(q.get('year'));
            const month = Number(q.get('month'));
            if ((market !== 'sii' && market !== 'otc') || !Number.isInteger(year) || year < 100 || year > 200 || !Number.isInteger(month) || month < 1 || month > 12) {
                json(res, 400, { error: 'Invalid query' });
            } else {
                send(res, await upstream.get('https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1', { postBody: mopsConferenceBody(market, year, month) }));
            }
            return true;
        }
        if (url === '/api/openfigi/v3/mapping') {
            send(res, await upstream.get('https://api.openfigi.com/v3/mapping', { postBody: await readBody(req) }));
            return true;
        }

        let target = upstreamUrl(url);
        if (target === null) return false;
        if (target === 'invalid') {
            json(res, 400, { error: 'Invalid path' });
            return true;
        }
        if (url.startsWith('/api/finnhub/')) {
            if (!finnhubKey) {
                if (!finnhubKeyWarned) console.warn('[api] FINNHUB_API_KEY not set in .env.local — US quotes fall back to Yahoo');
                finnhubKeyWarned = true;
                json(res, 503, { error: 'FINNHUB_API_KEY not configured' });
                return true;
            }
            target = withParam(target, `token=${finnhubKey}`);
        }
        send(res, await upstream.get(target), url.startsWith('/api/gnews/') ? 'text/xml; charset=utf-8' : 'application/json');
        return true;
    }

    return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const url = req.url ?? '';
        if (!url.startsWith('/api/')) return next();
        if (isCrossSite(req.headers)) return json(res, 403, { error: 'cross-site request refused' });
        try {
            if (!await route(req, res, url)) next();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (res.headersSent) res.end();
            else json(res, 502, { error: message });
        }
    };
}

export function marketApiPlugin(options: MarketApiOptions): Plugin {
    return {
        name: 'market-api-middleware',
        configureServer(server) { server.middlewares.use(createHandler(options)); },
        configurePreviewServer(server) { server.middlewares.use(createHandler(options)); },
    };
}
