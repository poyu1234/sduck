// ------------------------------------------------------------
// Server-side cache TTLs for the market-API middleware, keyed on
// the upstream URL. Pure so it can be unit-tested; vite.config.ts
// imports it.
// ------------------------------------------------------------

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Past daily data never changes; keep it a month (stale-while-error keeps it longer). */
export const IMMUTABLE_TTL = 30 * DAY;

/** Yahoo chart window that ended more than two days ago. */
function isPastYahooWindow(url: string, now: number): boolean {
    const m = url.match(/[?&]period2=(\d+)/);
    return !!m && Number(m[1]) * 1000 < now - 2 * DAY;
}

/** TWSE / TPEx monthly report for a month before the current one
 *  (TWSE: date=20260901, TPEx: date=2026/09/01). */
function isPastMonthReport(url: string, now: Date): boolean {
    const m = decodeURIComponent(url).match(/[?&]date=(\d{4})\/?(\d{2})\/?\d{2}/);
    if (!m) return false;
    const reportMonth = Number(m[1]) * 12 + Number(m[2]) - 1;
    const currentMonth = now.getFullYear() * 12 + now.getMonth();
    return reportMonth < currentMonth;
}

export function getCacheTTL(url: string, now: number = Date.now()): number {
    if (url.includes('quoteSummary')) return 4 * HOUR;
    if (url.includes('range=1d') && url.includes('interval=1d')) return 5 * MINUTE;
    if (url.includes('period1=')) return isPastYahooWindow(url, now) ? IMMUTABLE_TTL : HOUR;
    if (url.includes('range=')) return HOUR;
    // Daily-close history (FRED CSV, TWSE monthly reports) changes once a day
    if (url.includes('STOCK_DAY') || url.includes('FMTQIK') || url.includes('afterTrading/tradingStock')) {
        return isPastMonthReport(url, new Date(now)) ? IMMUTABLE_TTL : 3 * HOUR;
    }
    // Macro releases of a day two or more days back don't change any more
    const econ = url.match(/calendar\/economicevents\?date=(\d{4})-(\d{2})-(\d{2})/);
    if (econ) return Date.UTC(+econ[1], +econ[2] - 1, +econ[3]) < now - 2 * DAY ? IMMUTABLE_TTL : 3 * HOUR;
    if (url.includes('fredgraph.csv') || url.includes('api.nasdaq.com')) return 3 * HOUR;
    // Yahoo!ファイナンス history window (to=YYYYMMDD) that ended two days ago never changes
    if (url.includes('finance.yahoo.co.jp') && url.includes('/history')) {
        const m = url.match(/[?&]to=(\d{4})(\d{2})(\d{2})/);
        return m && Date.UTC(+m[1], +m[2] - 1, +m[3]) < now - 2 * DAY ? IMMUTABLE_TTL : 3 * HOUR;
    }
    if (url.includes('BWIBBU') || url.includes('tpex_mainboard')) return 12 * HOUR; // daily PE/yield/PB tables
    if (url.includes('exRight/TWT49U') || url.includes('exDailyQ')) return 3 * HOUR; // ex-dividend results, once a day
    if (url.includes('exRight/TWT48U') || url.includes('tpex_exright_prepost')) return 6 * HOUR; // ex-dividend previews
    if (url.includes('finnhub.io/api/v1/calendar/earnings')) return 12 * HOUR;
    // Fundamentals move once a quarter: a day is plenty, and FinMind allows ~300 requests an hour
    if (url.includes('api.finmindtrade.com')) return DAY;
    if (url.includes('finnhub.io/api/v1/stock/metric') || url.includes('finnhub.io/api/v1/stock/profile2')) return 12 * HOUR;
    if (url.includes('mops/web/ajax_t100sb02_1')) return 12 * HOUR; // 法說會 schedule
    if (url.includes('finnhub.io/api/v1/news') || url.includes('finnhub.io/api/v1/company-news')) return 30 * MINUTE;
    if (url.includes('api.fiscaldata.treasury.gov') || url.includes('api.openfigi.com')) return IMMUTABLE_TTL; // bond terms by ISIN/CUSIP never change
    if (url.includes('news.google.com')) return 30 * MINUTE; // news RSS
    return 5 * MINUTE;
}
