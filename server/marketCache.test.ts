import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MarketCache } from './marketCache';

const DAY = 86400000;

describe('MarketCache', () => {
    it('round-trips responses and overwrites by key', () => {
        const c = new MarketCache(':memory:');
        expect(c.getResponse('a')).toBeUndefined();
        c.setResponse('a', '{"名稱":"台積電"}', 1000);
        c.setResponse('a', '{"名稱":"聯發科"}', 2000);
        expect(c.getResponse('a', 2000)).toEqual({ data: '{"名稱":"聯發科"}', timestamp: 2000 });
    });

    it('prunes what nobody used for two months, not what is merely old', () => {
        const c = new MarketCache(':memory:');
        const now = 100 * DAY;
        c.setResponse('unused', 'x', now - 70 * DAY);
        c.setResponse('used', 'y', now - 70 * DAY);
        c.getResponse('used', now - DAY);
        expect(c.pruneResponses(now)).toBe(1);
        expect(c.getResponse('used', now)?.data).toBe('y');
    });

    it('stores bars per symbol, with optional OHLCV, and replaces on demand', () => {
        const c = new MarketCache(':memory:');
        const meta = { symbol: 'X', source: 'test', coveredFrom: '2026-01-01', checkedAt: 5 };
        c.saveBars(meta, [{ date: '2026-01-05', close: 10, open: 9, high: 11, low: 8, volume: 100 }, { date: '2026-01-02', close: 9 }]);
        expect(c.getBars('X')).toEqual([{ date: '2026-01-02', close: 9 }, { date: '2026-01-05', close: 10, open: 9, high: 11, low: 8, volume: 100 }]);
        expect(c.getBars('X', '2026-01-03')).toHaveLength(1);
        expect(c.getSeriesMeta('X')).toEqual(meta);
        c.saveBars(meta, [{ date: '2026-01-06', close: 5 }], true);
        expect(c.getBars('X')).toEqual([{ date: '2026-01-06', close: 5 }]);
        expect(c.getBars('Y')).toEqual([]);
    });

    it('imports the old JSON cache once, without price history or failures', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sduck-cache-'));
        const file = path.join(dir, 'old.json');
        const now = 100 * DAY;
        fs.writeFileSync(file, JSON.stringify({
            'https://a/news': { data: 'keep', statusCode: 200, timestamp: now - DAY },
            'https://api.nasdaq.com/api/quote/KO/historical?x': { data: 'skip', statusCode: 200, timestamp: now },
            'https://a/failed': { data: 'skip', statusCode: 500, timestamp: now },
            'https://a/ancient': { data: 'skip', statusCode: 200, timestamp: 0 },
        }));
        const c = new MarketCache(':memory:');
        expect(c.importJson(file, undefined, now)).toBe(1);
        expect(c.getResponse('https://a/news', now)?.data).toBe('keep');
        expect(c.importJson(file, undefined, now)).toBe(0);
        expect(c.importJson(path.join(dir, 'missing.json'), undefined, now)).toBe(0);
        fs.rmSync(dir, { recursive: true });
    });
});
