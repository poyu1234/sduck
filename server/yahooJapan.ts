// ------------------------------------------------------------
// Yahoo!ファイナンス (finance.yahoo.co.jp) — the JP quote and history
// source while Yahoo's global API (query1.finance.yahoo.com) is banned.
// It is a separate service and answers plain curl requests.
//
// Its pages are Next.js server components: the data ships as RSC
// "flight" chunks (self.__next_f.push([1,"…"])). The middleware turns a
// ~200 KB page into a small JSON object before caching (see
// RESPONSE_TRANSFORMS in vite.config.ts), so the disk cache stays small.
//
//   /quote/1321.T          → { kind: 'quote', name, price, previousClose }
//   /quote/1321.T/history  → { kind: 'history', rows, splits, hasNext }
//   /quote/AAPL/history    → the same, for US stocks (when Nasdaq refuses)
// ------------------------------------------------------------

export interface YJQuote {
    kind: 'quote';
    code: string;
    name: string | null;
    price: number | null;
    previousClose: number | null;
    /** 決算発表日: the next scheduled one, or the latest when results are already out */
    earnings?: { date: string; announced: boolean } | null;
    /** 参考指標 of the quote page; forecasts (予想) where the page gives them */
    fundamentals?: YJFundamentals;
}

export interface YJFundamentals {
    per?: number;           // PER（予想）
    eps?: number;           // EPS（予想）
    pbr?: number;           // PBR（実績）
    bps?: number;           // BPS（実績）
    dividendYield?: number; // 配当利回り, percent
    dps?: number;           // 1株配当
    industry?: string;      // 東証 33 業種
}

/** "per":{"name":"PER",…,"value":"11.50",…} → 11.5; "---" (ETFs, no forecast) → undefined */
export function parseReferenceIndex(flight: string): YJFundamentals {
    const value = (key: string) => {
        const m = flight.match(new RegExp(`"${key}":\\{"name":"[^"]*"(?:,"subText":"[^"]*")?,"value":"([^"]*)"`));
        const n = num(m?.[1]);
        return n !== null && n > 0 ? n : undefined;
    };
    const industry = flight.match(/"industry":\{"industryName":"([^"]+)"/)?.[1];
    const out: YJFundamentals = {
        per: value('per'), eps: value('eps'), pbr: value('pbr'), bps: value('bps'),
        dividendYield: value('shareDividendYield'), dps: value('dps'),
        ...(industry ? { industry } : {}),
    };
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as YJFundamentals;
}

export interface YJHistory {
    kind: 'history';
    /** Daily bars, newest first as the page lists them; prices are split-adjusted. */
    rows: { date: string; close: number; open?: number; high?: number; low?: number; volume?: number }[];
    /** "分割：1株→100株" → ratio 100 (new shares per old share), on the ex-date */
    splits: { date: string; ratio: number }[];
    hasNext: boolean;
}

/** Concatenated RSC payload of a page. */
export function flightText(html: string): string {
    let out = '';
    for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
        try { out += JSON.parse(m[1]); } catch { /* skip a malformed chunk */ }
    }
    return out;
}

const num = (s: unknown): number | null => {
    if (typeof s !== 'string') return null;
    const n = parseFloat(s.replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
};

/** The JSON array that starts at `text[start]` ("["), bracket-matched (strings respected). */
function sliceArray(text: string, start: number): string | null {
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i++) {
        const c = text[i];
        if (inString) {
            if (c === '\\') i++;
            else if (c === '"') inString = false;
        } else if (c === '"') inString = true;
        else if (c === '[') depth++;
        else if (c === ']' && --depth === 0) return text.slice(start, i + 1);
    }
    return null;
}

/** "分割：1株→100株" / "併合：10株→1株" → shares after per share before. */
export function parseSplitText(text: string): number | null {
    const m = text.match(/([\d.]+)\s*株\s*→\s*([\d.]+)\s*株/);
    if (!m) return null;
    const before = parseFloat(m[1]);
    const after = parseFloat(m[2]);
    return before > 0 && after > 0 ? after / before : null;
}

/**
 * "pressReleaseSchedule":{"pressReleaseScheduleMessage":"直近の決算発表日は2026年11月5日でした。",
 * "pressReleaseDate":"","planDivision":"resultsAnnounced",…} — the date is in the message
 * when pressReleaseDate is empty.
 */
export function parseEarningsSchedule(flight: string): { date: string; announced: boolean } | null {
    const block = flight.match(/"pressReleaseSchedule":\{([^}]*)\}/);
    if (!block) return null;
    const field = (name: string) => block[1].match(new RegExp(`"${name}":"([^"]*)"`))?.[1] ?? '';
    const source = `${field('pressReleaseDate')} ${field('pressReleaseScheduleMessage')}`;
    const m = source.match(/(\d{4})[年/-](\d{1,2})[月/-](\d{1,2})/);
    if (!m) return null;
    return {
        date: `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`,
        announced: field('planDivision') === 'resultsAnnounced' || /でした/.test(field('pressReleaseScheduleMessage')),
    };
}

export function parseQuotePage(html: string, code: string): YJQuote | null {
    const flight = flightText(html);
    // The page's own security block: "name":"…","code":"1321",…,"price":{"value":"657"}
    const own = flight.match(new RegExp(`"name":"([^"]*)","code":"${code}"[^]*?"price":\\{"value":"([^"]*)"`));
    const prev = flight.match(/"previousPrice":\{"name":"[^"]*","value":"([^"]*)"/);
    const price = num(own?.[2]);
    if (price === null) return null;
    const earnings = parseEarningsSchedule(flight);
    const fundamentals = parseReferenceIndex(flight);
    return {
        kind: 'quote', code, name: own?.[1] ?? null, price, previousClose: num(prev?.[1]),
        ...(earnings ? { earnings } : {}),
        ...(Object.keys(fundamentals).length > 0 ? { fundamentals } : {}),
    };
}

/**
 * Open / high / low / volume in the same (split-adjusted) terms as `close`.
 * Before a split the page gives the raw close beside the adjusted one; the
 * other prices follow either, so each is scaled only when it is far from the
 * adjusted close.
 */
function adjustedBar(open: number | null, high: number | null, low: number | null, rawClose: number | null, volume: number | null, close: number) {
    const factor = rawClose && rawClose > 0 ? close / rawClose : 1;
    const fit = (p: number | null) => {
        if (p === null || p <= 0) return undefined;
        return Math.abs(Math.log(p / close)) <= Math.abs(Math.log((p * factor) / close)) ? p : p * factor;
    };
    const bar = { open: fit(open), high: fit(high), low: fit(low), volume: volume !== null && volume > 0 ? Math.round(volume / factor) : undefined };
    return Object.fromEntries(Object.entries(bar).filter(([, x]) => x !== undefined));
}

export function parseHistoryPage(html: string): YJHistory | null {
    const flight = flightText(html);
    const at = flight.indexOf('"histories":[');
    if (at < 0) return null;
    const raw = sliceArray(flight, at + '"histories":'.length);
    if (!raw) return null;
    let entries: { date?: string; values?: { value?: string }[]; splitText?: string }[];
    try { entries = JSON.parse(raw); } catch { return null; }

    const rows: YJHistory['rows'] = [];
    const splits: YJHistory['splits'] = [];
    for (const e of entries) {
        if (!e.date) continue;
        if (e.splitText) {
            const ratio = parseSplitText(e.splitText);
            if (ratio) splits.push({ date: e.date, ratio });
            continue;
        }
        // values: open, high, low, close, volume, adjusted close
        const v = (i: number) => num(e.values?.[i]?.value);
        const close = v(5) ?? v(3);
        if (close !== null && close > 0) rows.push({ date: e.date, close, ...adjustedBar(v(0), v(1), v(2), v(3), v(4), close) });
    }
    const pager = flight.match(/"pager":\{"hasNext":(true|false)/);
    return { kind: 'history', rows, splits, hasNext: pager?.[1] === 'true' };
}

/**
 * US stocks have history pages too (not ETFs: those are 404), with another
 * layout: "historyTable":{"items":[{"date":"2026/11/9","openPrice":"345.00",…}]}.
 */
export function parseUSHistoryPage(html: string): YJHistory | null {
    const flight = flightText(html);
    const marker = '"historyTable":{"items":[';
    const at = flight.indexOf(marker);
    if (at < 0) return null;
    const raw = sliceArray(flight, at + marker.length - 1);
    if (!raw) return null;
    let items: Record<string, string | undefined>[];
    try { items = JSON.parse(raw); } catch { return null; }
    const rows: YJHistory['rows'] = [];
    for (const i of items) {
        const d = i.date?.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
        const close = num(i.adjustedClose) ?? num(i.closePrice);
        if (!d || close === null || close <= 0) continue;
        rows.push({ date: `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`, close, ...adjustedBar(num(i.openPrice), num(i.highPrice), num(i.lowPrice), num(i.closePrice), num(i.volume), close) });
    }
    // The paging block after the table; earlier ones belong to other widgets
    const paging = flight.slice(at + raw.length).match(/"paging":\{"hasNext":(true|false)/);
    return { kind: 'history', rows, splits: [], hasNext: paging?.[1] === 'true' };
}

/** Middleware transform: page HTML → compact JSON string, or null if unparseable. */
export function compactYahooJapan(url: string, html: string): string | null {
    const us = /\/quote\/[A-Z][A-Z.]*\/history/.test(url) ? parseUSHistoryPage(html) : null;
    if (us) return JSON.stringify(us);
    const m = url.match(/\/quote\/([0-9A-Z]{4})\.T(\/history)?/);
    if (!m) return null;
    const parsed = m[2] ? parseHistoryPage(html) : parseQuotePage(html, m[1]);
    return parsed ? JSON.stringify(parsed) : null;
}
