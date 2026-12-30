import { describe, expect, it } from 'vitest';
import { createHistoryService, HISTORY_TTL, isHistorySymbol, isRestated, monthsBetween, parseTpexDay, parseTwseStockDay, parseYahooChart, seedHistory } from './history';
import { MarketCache } from './marketCache';

const twse = (rows: [string, number][]) => JSON.stringify({ stat: 'OK', data: rows.map(([d, c]) => [d, '1,000', '1', String(c), String(c + 1), String(c - 1), String(c), '', '']) });
const nasdaq = (rows: [string, number][]) => JSON.stringify({ data: { tradesTable: { rows: rows.map(([date, c]) => ({ date, close: `$${c}`, open: `$${c}`, high: `$${c}`, low: `$${c}`, volume: '5' })) } } });

function setup(answer: (url: string) => string | null, today = '2026-03-10') {
    const cache = new MarketCache(':memory:');
    const calls: string[] = [];
    const clock = { now: 1_000_000_000, today };
    const get = createHistoryService({
        cache, today: () => clock.today, now: () => clock.now,
        fetchText: async url => { calls.push(url); return answer(url); },
    });
    return { get, calls, clock, cache };
}

describe('history parsers', () => {
    it('reads OHLCV from TWSE and TPEx rows', () => {
        expect(parseTwseStockDay({ stat: 'OK', data: [['115/12/01', '40,249,937', '9', '2,270.00', '2,335.00', '2,265.00', '2,280.00']] }))
            .toEqual([{ date: '2026-12-01', open: 2270, high: 2335, low: 2265, close: 2280, volume: 40249937 }]);
        expect(parseTwseStockDay({ stat: '很抱歉，沒有符合條件的資料!' })).toEqual([]);
        expect(parseTwseStockDay(null)).toBeNull();
        expect(parseTpexDay({ tables: [{ data: [['115/12/01', '8,977', '1', '618', '620', '584', '600']] }] }))
            .toEqual([{ date: '2026-12-01', open: 618, high: 620, low: 584, close: 600, volume: 8977000 }]);
    });

    it('dates Yahoo bars in the exchange\'s own time zone and skips empty days', () => {
        const ts = Date.parse('2026-01-05T16:00:00Z') / 1000; // midnight on the 6th in Taipei
        const json = { chart: { result: [{ timestamp: [ts, ts + 86400], meta: { gmtoffset: 28800 }, indicators: { quote: [{ close: [10, null], open: [9, null], high: [11, null], low: [8, null], volume: [3, null] }] } }] } };
        expect(parseYahooChart(json)).toEqual([{ date: '2026-01-06', close: 10, open: 9, high: 11, low: 8, volume: 3 }]);
        expect(parseYahooChart({})).toEqual([]);
    });

    it('lists months across a year end and accepts only real symbols', () => {
        expect(monthsBetween('2025-11-20', '2026-01-02')).toEqual([[2025, '11'], [2025, '12'], [2026, '01']]);
        expect(['2330.TW', '^GSPC', 'BRK.B', 'JPYTWD=X', '7203.T'].every(isHistorySymbol)).toBe(true);
        expect(['../x', 'a b', '', 'X?y=1'].some(isHistorySymbol)).toBe(false);
    });

    it('notices restated closes but ignores the unfinished last bar', () => {
        const stored = [{ date: '1', close: 100 }, { date: '2', close: 100 }];
        expect(isRestated(stored, [{ date: '2', close: 90 }])).toBe(false);
        expect(isRestated(stored, [{ date: '1', close: 25 }])).toBe(true);
    });
});

describe('history service', () => {
    it('loads once, serves from the store, then only asks for recent days', async () => {
        const { get, calls, clock } = setup(url => {
            if (url.includes('yahoo.com')) return null;
            if (url.includes('date=20260201')) return twse([['115/02/02', 100], ['115/02/03', 101]]);
            if (url.includes('date=20260301')) return twse([['115/03/02', 102], ['115/03/10', 103]]);
            return null;
        });
        const first = await get('2330.TW', '2026-02-01');
        expect(first.bars.map(b => b.close)).toEqual([100, 101, 102, 103]);
        expect(first.stale).toBe(false);
        const loaded = calls.length;
        await get('2330.TW', '2026-02-10');
        expect(calls.length).toBe(loaded); // a shorter range is a slice

        clock.now += HISTORY_TTL + 1;
        await get('2330.TW', '2026-02-01');
        const later = calls.slice(loaded);
        expect(later.some(u => u.includes('20260301'))).toBe(true);
        expect(later.some(u => u.includes('yahoo') || u.includes('20260101'))).toBe(false);
    });

    it('reloads everything when the source restated its prices', async () => {
        let split = false;
        const { get, clock } = setup(url => {
            if (!url.includes('nasdaq')) return null;
            const k = split ? 0.25 : 1;
            const all: [string, number][] = [['01/05/2026', 400 * k], ['03/05/2026', 440 * k], ['03/09/2026', 444 * k]];
            const from = url.match(/fromdate=([\d-]+)/)![1];
            return nasdaq(all.filter(([d]) => `${d.slice(6)}-${d.slice(0, 2)}-${d.slice(3, 5)}` >= from));
        });
        expect((await get('AAA', '2026-01-01')).bars[0].close).toBe(400);
        split = true;
        clock.now += HISTORY_TTL + 1;
        expect((await get('AAA', '2026-01-01')).bars.map(b => b.close)).toEqual([100, 110, 111]);
    });

    it('keeps the stored bars and says so when every source fails, without hammering them', async () => {
        let up = true;
        const { get, calls, clock } = setup(url => (up && url.includes('nasdaq') ? nasdaq([['03/09/2026', 10]]) : null));
        await get('AAA', '2026-01-01');
        up = false;
        clock.now += HISTORY_TTL + 1;
        expect(await get('AAA', '2026-01-01')).toMatchObject({ stale: true, bars: [{ close: 10 }] });
        const n = calls.length;
        await get('AAA', '2026-01-01');
        expect(calls.length).toBe(n);
    });

    it('remembers how far a partly failed load reached, and completes it later', async () => {
        let broken = true;
        const { get, clock } = setup(url => {
            if (url.includes('yahoo.com')) return null;
            if (url.includes('date=20260301')) return twse([['115/03/02', 102]]);
            if (url.includes('date=20260201')) return broken ? null : twse([['115/02/02', 100]]);
            return twse([['115/01/05', 90]]);
        });
        expect((await get('2330.TW', '2026-01-01')).bars.map(b => b.close)).toEqual([102]);
        broken = false;
        clock.now += 11 * 60_000;
        expect((await get('2330.TW', '2026-01-01')).bars.map(b => b.close)).toEqual([90, 100, 102]);
    });

    it('stops at the first failed page, and never loses stored bars while reaching further back', async () => {
        const { get, calls, clock } = setup(url => {
            if (url.includes('yahoo.com')) return null;
            if (url.includes('date=20260301')) return twse([['115/03/02', 102]]);
            if (url.includes('date=20260201')) return clock.now > 1_000_000_000 ? null : twse([['115/02/02', 100]]);
            return null;
        });
        await get('2330.TW', '2026-02-01');
        const before = calls.length;
        clock.now += HISTORY_TTL + 1;
        const longer = await get('2330.TW', '2024-01-01');
        expect(longer.bars.map(b => b.close)).toEqual([100, 102]);
        // 27 months wanted, one batch asked
        expect(calls.slice(before).filter(u => u.includes('STOCK_DAY')).length).toBeLessThanOrEqual(5);
    });

    it('shows the stored bars when an update is slow, and has the new ones next time', async () => {
        const cache = new MarketCache(':memory:');
        let release = () => {};
        const slow = new Promise<void>(resolve => { release = resolve; });
        let t = 1_000_000_000, first = true;
        const get = createHistoryService({
            cache, today: () => '2026-03-10', now: () => t, patience: 5,
            fetchText: async url => {
                if (!url.includes('nasdaq')) return null;
                if (first) return nasdaq([['03/06/2026', 10]]);
                await slow;
                return nasdaq([['03/06/2026', 10], ['03/09/2026', 11]]);
            },
        });
        await get('AAA', '2026-01-01');
        first = false;
        t += HISTORY_TTL + 1;
        expect(await get('AAA', '2026-01-01')).toMatchObject({ stale: true, bars: [{ close: 10 }] });
        release();
        await new Promise(resolve => setTimeout(resolve, 5));
        expect((await get('AAA', '2026-01-01')).bars.map(b => b.close)).toEqual([10, 11]);
    });

    it('finds an over-the-counter code asked for as .TW', async () => {
        const { get } = setup(url => (url.includes('tpex') && url.includes('2026/03') ? JSON.stringify({ tables: [{ data: [['115/03/02', '5', '1', '50', '52', '49', '51']] }] })
            : url.includes('tpex') ? JSON.stringify({ tables: [{ data: [] }] })
                : url.includes('twse') ? JSON.stringify({ stat: '沒有符合條件的資料' }) : null));
        expect(await get('6488.TW', '2026-01-01')).toMatchObject({ source: 'tpex', bars: [{ close: 51 }] });
    });

    it('shares one load between concurrent requests', async () => {
        const { get, calls } = setup(url => (url.includes('nasdaq') ? nasdaq([['03/09/2026', 10]]) : null));
        await Promise.all([get('AAA', '2026-01-01'), get('AAA', '2026-01-01'), get('AAA', '2026-02-01')]);
        expect(calls.filter(u => u.includes('nasdaq'))).toHaveLength(1);
    });

    it('derives JPY→TWD from the two FRED series', async () => {
        const { get } = setup(url => (url.includes('DEXTAUS') ? 'd,v\n2026-03-05,30\n2026-03-06,.' : url.includes('DEXJPUS') ? 'd,v\n2026-03-05,150' : null));
        expect((await get('JPYTWD=X', '2026-01-01')).bars).toEqual([{ date: '2026-03-05', close: 0.2 }]);
    });
});

describe('seedHistory', () => {
    it('starts from the widest old copy and extends it with newer ones', () => {
        const { cache } = setup(() => null);
        const url = (from: string) => `https://api.nasdaq.com/api/quote/AAPL/historical?assetclass=stocks&fromdate=${from}&todate=x&limit=9999`;
        const days = (from: number, to: number): [string, number][] => Array.from({ length: to - from + 1 }, (_, i) => [`03/${String(from + i).padStart(2, '0')}/2026`, 100 + from + i]);
        const n = seedHistory(cache, [
            { url: url('2026-03-04'), data: nasdaq(days(4, 12)), timestamp: 20 },
            { url: url('2025-03-01'), data: nasdaq(days(1, 9)), timestamp: 10 },
            { url: 'https://query1.finance.yahoo.com/v8/finance/chart/AAPL?interval=1d&range=1d', data: '{}', timestamp: 30 },
        ]);
        expect(n).toBe(1);
        expect(cache.getSeriesMeta('AAPL')).toMatchObject({ source: 'nasdaq:stocks', coveredFrom: '2025-03-01', checkedAt: 20 });
        expect(cache.getBars('AAPL')).toHaveLength(12);
        expect(cache.getBars('AAPL')[11]).toMatchObject({ date: '2026-03-12', close: 112 });
    });
});
