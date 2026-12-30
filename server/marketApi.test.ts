import { describe, expect, it } from 'vitest';
import { isCrossSite, priorityOf, upstreamUrl } from './marketApi';

describe('market API routes', () => {
    it('maps local paths to upstreams and refuses paths outside the allowlist', () => {
        expect(upstreamUrl('/api/twse-www/rwd/zh/x?a=1')).toBe('https://www.twse.com.tw/rwd/zh/x?a=1');
        expect(upstreamUrl('/api/twse/stock/api')).toBe('https://mis.twse.com.tw/stock/api');
        expect(upstreamUrl('/api/finmind/data?dataset=x')).toBe('https://api.finmindtrade.com/api/v4/data?dataset=x');
        expect(upstreamUrl('/api/yahoo/v7/finance')).toBe('invalid');
        expect(upstreamUrl('/api/yjfinance/quote/7203.T/history?from=1')).toContain('finance.yahoo.co.jp/quote/7203.T/history');
        expect(upstreamUrl('/api/yjfinance/news')).toBe('invalid');
        expect(upstreamUrl('/api/unknown/x')).toBeNull();
    });

    it('puts quotes ahead of fundamentals ahead of calendars and news', () => {
        const p = (path: string) => priorityOf(upstreamUrl(path) as string);
        expect(p('/api/finnhub/quote?symbol=A')).toBe(0);
        expect(p('/api/twse/stock/api/getStockInfo.jsp?ex_ch=x')).toBe(0);
        expect(p('/api/yjfinance/quote/7203.T')).toBe(0);
        expect(p('/api/yjfinance/quote/7203.T/history?from=1')).toBe(1);
        expect(p('/api/finnhub/stock/metric?symbol=A')).toBe(1);
        expect(p('/api/finnhub/calendar/earnings?symbol=A')).toBe(2);
        expect(p('/api/gnews/rss/search?q=x')).toBe(2);
    });

    it('refuses requests made by other websites', () => {
        const host = 'localhost:5173';
        expect(isCrossSite({ host, origin: 'https://evil.example' })).toBe(true);
        expect(isCrossSite({ host, origin: 'null' })).toBe(true);
        expect(isCrossSite({ host, 'sec-fetch-site': 'cross-site' })).toBe(true);
        expect(isCrossSite({ host, 'sec-fetch-site': 'same-site', origin: 'http://localhost:3000' })).toBe(true);
        expect(isCrossSite({ host, 'sec-fetch-site': 'same-origin', origin: 'http://localhost:5173' })).toBe(false);
        expect(isCrossSite({ host })).toBe(false);
    });
});
