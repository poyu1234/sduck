// ------------------------------------------------------------
// fetch() for the local gateway's market-data routes.
//
// A browser opens about six connections to one server. Market requests can
// wait seconds in the gateway's per-host queues, and enough of them used to
// hold every connection, so saving a trade waited behind them. Background
// requests now share a few slots and quotes have their own; /api/data
// requests go through plain fetch and always find a free connection.
// ------------------------------------------------------------

import { createLimiter } from '../utils/pool';

const background = createLimiter(3);
const quotes = createLimiter(2);

const isQuote = (url: string) =>
    url.startsWith('/api/twse/') || url.startsWith('/api/finnhub/quote') || /^\/api\/yjfinance\/quote\/[^/]+$/.test(url) || /range=1d(&|$)/.test(url);

/** The time limit starts when the request is sent, not while it waits for a slot. */
export function apiFetch(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
    const { timeoutMs, ...rest } = init;
    return (isQuote(url) ? quotes : background)(() =>
        fetch(url, timeoutMs ? { ...rest, signal: AbortSignal.timeout(timeoutMs) } : rest));
}
