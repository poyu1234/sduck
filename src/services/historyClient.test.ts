import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeLine, fetchBars } from './historyClient';

const line = (symbol: string, d: string[], c: number[]) => `${JSON.stringify({ symbol, source: 'test', d, c })}\n`;

/** Answers /api/history with the given lines per symbol and records the URLs. */
function stub(answers: Record<string, string>) {
    const urls: URL[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const u = new URL(url, 'http://localhost');
        urls.push(u);
        return new Response(u.searchParams.get('symbols')!.split(',').map(s => answers[s] ?? '').join(''));
    }));
    return urls;
}

afterEach(() => vi.unstubAllGlobals());

describe('history client', () => {
    it('sends requests made together as one and reuses the answer for shorter ranges', async () => {
        const urls = stub({ AAA: line('AAA', ['2026-01-02', '2026-06-01'], [1, 2]), BBB: line('BBB', ['2026-06-01'], [5]) });
        const [a, b] = await Promise.all([fetchBars('AAA', '2026-01-01'), fetchBars('BBB', '2026-01-01')]);
        expect(urls).toHaveLength(1);
        expect(a!.series.map(p => p.close)).toEqual([1, 2]);
        expect(b!.series).toEqual([{ date: '2026-06-01', close: 5 }]);
        expect((await fetchBars('AAA', '2026-03-01'))!.series).toEqual([{ date: '2026-06-01', close: 2 }]);
        expect(urls).toHaveLength(1);
    });

    it('widens a queued request instead of asking twice', async () => {
        const urls = stub({ CCC: line('CCC', ['2024-01-02', '2026-01-02'], [1, 2]) });
        const [short, long] = await Promise.all([fetchBars('CCC', '2026-01-01'), fetchBars('CCC', '2024-01-01')]);
        expect(urls.map(u => u.searchParams.get('from'))).toEqual(['2024-01-01']);
        expect([short!.series.length, long!.series.length]).toEqual([1, 2]);
    });

    it('returns null for a symbol without data and does not ask again at once', async () => {
        const urls = stub({});
        expect(await fetchBars('NONE', '2026-01-01')).toBeNull();
        expect(await fetchBars('NONE', '2026-01-01')).toBeNull();
        expect(urls).toHaveLength(1);
    });

    it('keeps OHLC only when the whole candle is known', () => {
        const series = decodeLine({ symbol: 'X', source: 't', d: ['2026-01-02', '2026-01-05'], c: [10, 11], o: [9, null], h: [12, 12], l: [8, 10], v: [100, null] });
        expect(series).toEqual([{ date: '2026-01-02', close: 10, open: 9, high: 12, low: 8, volume: 100 }, { date: '2026-01-05', close: 11 }]);
    });
});
