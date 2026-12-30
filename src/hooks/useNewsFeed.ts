import { useEffect, useMemo, useState } from 'react';
import type { Holding } from '../types';
import { fetchHoldingNews, fetchMarketNews } from '../services/api';
import { mergeNews, type NewsArticle } from '../utils/news';
import { runPool } from '../utils/pool';
import { persistFresh, persistSet } from '../services/persistCache';

// Per source, for half an hour (the middleware's news TTL), shared across mounts and reloads
const NEWS_TTL = 30 * 60000;
const keyOf = (id: string) => `news:${id}`;
const cache = {
    has: (key: string) => persistFresh(key, NEWS_TTL) !== undefined,
    get: (key: string) => persistFresh<NewsArticle[]>(key, NEWS_TTL),
    set: (key: string, value: NewsArticle[]) => persistSet(key, value),
};

export const NEWS_HOLDINGS = 10;

/** Allowlisted news for the largest holdings, or the market feed. */
export function useNewsFeed(scope: 'holdings' | 'market', holdings: Holding[], enabled = true) {
    const top = useMemo(() => [...holdings].filter(h => h.quantity > 0).sort((a, b) => b.weight - a.weight).slice(0, NEWS_HOLDINGS), [holdings]);
    const ids = useMemo(() => (scope === 'market' ? ['market'] : top.map(h => `${h.market}:${h.ticker}`)), [scope, top]);
    const signature = ids.join(',');
    const [progress, setProgress] = useState<{ signature: string; done: number; total: number }>({ signature: '', done: 0, total: 0 });

    useEffect(() => {
        if (!enabled) return;
        const todo = ids.filter(id => !cache.has(keyOf(id)));
        if (todo.length === 0) return;
        let cancelled = false;
        let done = 0;
        Promise.resolve().then(() => { if (!cancelled) setProgress({ signature, done: 0, total: todo.length }); });
        runPool(todo, 3, async id => {
            const [market, ticker] = id.split(':') as [Holding['market'], string];
            const items = await (id === 'market' ? fetchMarketNews() : fetchHoldingNews(market, ticker)).catch(() => null);
            if (items) cache.set(keyOf(id), items);
            done++;
            if (!cancelled) setProgress({ signature, done, total: todo.length });
        });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- signature covers the ids
    }, [signature, enabled]);

    const articles = mergeNews(ids.map(id => cache.get(keyOf(id)) ?? []), Date.now(), scope === 'market' ? 3 : 7);
    const current = progress.signature === signature ? progress : { done: 0, total: 0 };
    return { articles, loading: current.total > 0 && current.done < current.total, progress: current, top };
}
