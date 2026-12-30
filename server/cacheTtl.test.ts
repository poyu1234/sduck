import { describe, it, expect } from 'vitest';
import { getCacheTTL, IMMUTABLE_TTL } from './cacheTtl';

const NOW = Date.UTC(2026, 9, 27, 12); // 2026-10-27
const HOUR = 3600 * 1000;

describe('getCacheTTL', () => {
    it('keeps realtime quotes short', () => {
        expect(getCacheTTL('https://query1.finance.yahoo.com/v8/finance/chart/AAPL?interval=1d&range=1d', NOW)).toBe(5 * 60 * 1000);
    });

    it('treats a Yahoo window that ended days ago as immutable', () => {
        const p2 = Math.floor(NOW / 1000) - 10 * 86400;
        expect(getCacheTTL(`https://q/v8/finance/chart/TWD=X?period1=1&period2=${p2}&interval=1d`, NOW)).toBe(IMMUTABLE_TTL);
    });

    it('keeps a Yahoo window that includes today at 1h', () => {
        const p2 = Math.floor(NOW / 1000) + 86400;
        expect(getCacheTTL(`https://q/v8/finance/chart/TWD=X?period1=1&period2=${p2}&interval=1d`, NOW)).toBe(HOUR);
    });

    it('treats past-month TWSE reports as immutable and the current month as 3h', () => {
        expect(getCacheTTL('https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?stockNo=2330&date=20260901&response=json', NOW)).toBe(IMMUTABLE_TTL);
        expect(getCacheTTL('https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?stockNo=2330&date=20261001&response=json', NOW)).toBe(3 * HOUR);
        expect(getCacheTTL('https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date=20251201&response=json', NOW)).toBe(IMMUTABLE_TTL);
    });

    it('recognizes TPEx monthly history dates with slashes', () => {
        expect(getCacheTTL('https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code=6488&date=2026/09/01&response=json', NOW)).toBe(IMMUTABLE_TTL);
        expect(getCacheTTL('https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code=6488&date=2026%2F10%2F01&response=json', NOW)).toBe(3 * HOUR);
    });

    it('keeps fundamentals and ratio tables for hours', () => {
        expect(getCacheTTL('https://q/v10/finance/quoteSummary/AAPL?modules=x', NOW)).toBe(4 * HOUR);
        expect(getCacheTTL('https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL', NOW)).toBe(12 * HOUR);
        expect(getCacheTTL('https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis', NOW)).toBe(12 * HOUR);
    });

    it('treats finished Yahoo!ファイナンス history windows as immutable', () => {
        expect(getCacheTTL('https://finance.yahoo.co.jp/quote/1321.T/history?from=20260901&to=20260915&timeFrame=d', NOW)).toBe(IMMUTABLE_TTL);
        expect(getCacheTTL('https://finance.yahoo.co.jp/quote/1321.T/history?from=20261016&to=20261031&timeFrame=d', NOW)).toBe(3 * HOUR);
        expect(getCacheTTL('https://finance.yahoo.co.jp/quote/1321.T', NOW)).toBe(5 * 60 * 1000);
    });

    it('caches ex-dividend tables for hours', () => {
        expect(getCacheTTL('https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate=20260901&endDate=20261104&response=json', NOW)).toBe(3 * HOUR);
        expect(getCacheTTL('https://www.tpex.org.tw/www/zh-tw/bulletin/exDailyQ?startDate=2026/09/01&endDate=2026/11/04&response=json', NOW)).toBe(3 * HOUR);
    });

    it('caches Nasdaq daily history like other daily-close sources', () => {
        expect(getCacheTTL('https://api.nasdaq.com/api/quote/AAPL/historical?assetclass=stocks&fromdate=2025-10-27&todate=2026-10-27&limit=9999', NOW)).toBe(3 * HOUR);
    });

    it('keeps calendar sources by how often they change', () => {
        expect(getCacheTTL('https://api.nasdaq.com/api/calendar/economicevents?date=2026-10-20', NOW)).toBe(IMMUTABLE_TTL);
        expect(getCacheTTL('https://api.nasdaq.com/api/calendar/economicevents?date=2026-10-27', NOW)).toBe(3 * HOUR);
        expect(getCacheTTL('https://finnhub.io/api/v1/calendar/earnings?from=2026-10-01&to=2026-10-31&symbol=AAA&token=x', NOW)).toBe(12 * HOUR);
        expect(getCacheTTL('https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1', NOW)).toBe(12 * HOUR);
        expect(getCacheTTL('https://www.twse.com.tw/rwd/zh/exRight/TWT48U?response=json', NOW)).toBe(6 * HOUR);
    });
});
