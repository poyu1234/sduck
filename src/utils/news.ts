// News for the 新聞 page: only widely recognized, editorially independent
// news organizations (a strict allowlist by domain / source name), deduped
// and tagged by topic. Pure parsing, so it is testable without the network.

export interface NewsSource {
    key: string;
    name: string;
    /** host suffixes (Google News <source url>) */
    domains: string[];
    /** source labels as Finnhub / Google News write them */
    names: string[];
    lang: 'en' | 'zh' | 'ja';
}

export const NEWS_SOURCES: NewsSource[] = [
    { key: 'reuters', name: 'Reuters', domains: ['reuters.com'], names: ['Reuters', 'ロイター'], lang: 'en' },
    { key: 'ap', name: 'AP', domains: ['apnews.com'], names: ['AP', 'Associated Press', 'AP News'], lang: 'en' },
    { key: 'bloomberg', name: 'Bloomberg', domains: ['bloomberg.com', 'bloomberg.co.jp'], names: ['Bloomberg', 'Bloomberg.com', 'ブルームバーグ', 'Bloomberg.co.jp'], lang: 'en' },
    { key: 'wsj', name: 'Wall Street Journal', domains: ['wsj.com'], names: ['The Wall Street Journal', 'WSJ', 'Wall Street Journal'], lang: 'en' },
    { key: 'ft', name: 'Financial Times', domains: ['ft.com'], names: ['Financial Times', 'FT'], lang: 'en' },
    { key: 'economist', name: 'The Economist', domains: ['economist.com'], names: ['The Economist'], lang: 'en' },
    { key: 'nikkeiasia', name: 'Nikkei Asia', domains: ['asia.nikkei.com'], names: ['Nikkei Asia'], lang: 'en' },
    { key: 'cnbc', name: 'CNBC', domains: ['cnbc.com'], names: ['CNBC'], lang: 'en' },
    { key: 'bbc', name: 'BBC', domains: ['bbc.com', 'bbc.co.uk'], names: ['BBC', 'BBC News'], lang: 'en' },
    { key: 'cna', name: '中央社', domains: ['cna.com.tw'], names: ['中央社', '中央社 CNA', 'Focus Taiwan'], lang: 'zh' },
    { key: 'udn-money', name: '經濟日報', domains: ['money.udn.com'], names: ['經濟日報'], lang: 'zh' },
    { key: 'ctee', name: '工商時報', domains: ['ctee.com.tw'], names: ['工商時報'], lang: 'zh' },
    { key: 'pts', name: '公視新聞', domains: ['news.pts.org.tw'], names: ['公視新聞網', '公視新聞', 'PNN 公視新聞議題中心'], lang: 'zh' },
    { key: 'nikkei', name: '日本経済新聞', domains: ['nikkei.com'], names: ['日本経済新聞', '日本経済新聞社', '日経'], lang: 'ja' },
    { key: 'nhk', name: 'NHK', domains: ['nhk.or.jp'], names: ['NHK', 'NHKニュース'], lang: 'ja' },
    { key: 'kyodo', name: '共同通信', domains: ['kyodonews.jp', 'kyodonews.net'], names: ['共同通信', 'Kyodo News'], lang: 'ja' },
];

const hostOf = (url: string) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };

/** The allowlisted source behind a URL or label, or null (Nikkei Asia is checked before nikkei.com). */
export function sourceOf({ url, name }: { url?: string; name?: string }): NewsSource | null {
    const host = url ? hostOf(url) : '';
    if (host && !host.endsWith('news.google.com') && !host.endsWith('finnhub.io')) {
        const byDomain = NEWS_SOURCES.find(s => s.domains.some(d => host === d || host.endsWith(`.${d}`)));
        if (byDomain) return byDomain;
    }
    const label = name?.trim().toLowerCase();
    if (!label) return null;
    return NEWS_SOURCES.find(s => s.names.some(n => n.toLowerCase() === label)) ?? null;
}

/** Allowlisted sites per Google News edition, for the query's `site:` filter. */
const SITES: Record<NewsSource['lang'], string[]> = {
    en: ['reuters.com', 'apnews.com', 'bloomberg.com', 'wsj.com', 'ft.com', 'economist.com', 'asia.nikkei.com', 'cnbc.com', 'bbc.com'],
    zh: ['cna.com.tw', 'money.udn.com', 'ctee.com.tw', 'news.pts.org.tw'],
    ja: ['nikkei.com', 'nhk.or.jp', 'jp.reuters.com', 'bloomberg.co.jp', 'kyodonews.jp'],
};

/** `site:` filter for a Google News query, so results come from the allowlist only. */
export const siteFilter = (lang: NewsSource['lang']) => `(${SITES[lang].map(d => `site:${d}`).join(' OR ')})`;

/** "Toyota Motor Corporation" / "トヨタ自動車(株)" → a name worth searching for. */
export function searchName(name: string | undefined): string | undefined {
    if (!name) return undefined;
    let n = name.replace(/[(（]株[)）]|株式会社/g, '').trim();
    for (let i = 0; i < 3; i++) n = n.replace(/,?\s+(Inc\.?|Incorporated|Corporation|Corp\.?|Co\.?|Ltd\.?|Limited|plc|PLC|N\.V\.|S\.A\.|Holdings?|Group|Class [A-C]|Common Stock|Ordinary Shares|American Depositary Shares?)$/i, '').trim();
    return n.length >= 2 ? n : undefined;
}

/**
 * Does a headline name the holding? Google's search also returns articles
 * that only mention it in passing (or not at all), so its results must
 * carry the ticker, the company name, or the name's first word.
 */
export function mentions(title: string, ticker: string, name?: string): boolean {
    const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // The ticker as written (case-sensitive), not as an exchange suffix like "8151.MU"
    if (new RegExp(`(^|[^A-Za-z0-9.])${escape(ticker)}([^A-Za-z0-9]|$)`).test(title)) return true;
    const t = title.toLowerCase();
    const terms = [name, name?.split(/[\s,]+/)[0]].filter((x): x is string => !!x && x.length >= 2);
    return terms.some(term => {
        const w = term.toLowerCase();
        // latin words need word boundaries ("Meta" must not match "metal"); CJK doesn't have them
        return /^[a-z0-9][a-z0-9.&'-]*$/.test(w) ? new RegExp(`(^|[^a-z0-9])${escape(w)}([^a-z0-9]|$)`).test(t) : t.includes(w);
    });
}

/** Quote and screener pages that Google lists as news ("XYZ.MU | Stock Price & Latest News"). */
export const isNonArticle = (title: string) =>
    /\|\s*Stock Price & Latest News$|Stock Analysis: Prediction, Earnings, Dividend$|^[A-Z0-9_.]+$|Stock Price Today|Stock Price, Quote|Stock Quote|Quote & (News|History)|:[A-Z]{2,5} profile$/i.test(title);

export type NewsCategory = 'earnings' | 'conference' | 'dividend' | 'analyst' | 'macro' | 'other';
export const NEWS_CATEGORY_LABEL: Record<NewsCategory, string> = {
    earnings: '財報', conference: '法說會', dividend: '股利', analyst: '分析師', macro: '總經', other: '其他',
};

const CATEGORY_PATTERNS: [NewsCategory, RegExp][] = [
    ['conference', /法說|法人說明會|investor (day|conference)|earnings call|決算説明会/i],
    ['dividend', /股利|配息|除息|殖利率|dividend|配当|増配|減配|株主還元/i],
    ['analyst', /目標價|評等|調升|調降|upgrade|downgrade|price target|analysts? (say|see|expect)|目標株価|格付け|レーティング/i],
    ['earnings', /財報|營收|EPS|獲利|季報|毛利率|earnings|revenue|quarterly (results|profit)|profit|guidance|決算|業績|純利益|売上高|営業利益/i],
    ['macro', /\bFed\b|聯準會|央行|利率|通膨|CPI|GDP|非農|就業數據|inflation|rate (cut|hike)|treasury yields|日銀|金利|物価|雇用統計|関税|tariff/i],
];

export function classifyNews(title: string): NewsCategory {
    return CATEGORY_PATTERNS.find(([, re]) => re.test(title))?.[0] ?? 'other';
}

export interface NewsArticle {
    id: string;
    title: string;
    source: string; // allowlisted name
    sourceKey: string;
    published: number; // ms epoch
    link: string;
    category: NewsCategory;
    /** holdings the article was found for */
    tickers: string[];
}

const decode = (s: string) => s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
    .trim();

/** Google appends " - <source>" to titles; drop it. */
const stripSourceSuffix = (title: string, source: string) =>
    source && title.endsWith(` - ${source}`) ? title.slice(0, -(source.length + 3)).trim() : title;

/** Dedupe key: the headline before any " | section" tail, without spaces and punctuation. */
const idOf = (title: string) => title.split(/\s*[|｜]\s*/)[0].toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '').slice(0, 80);

/** Google News RSS → allowlisted articles. */
export function parseGoogleNewsRss(xml: string, tickers: string[] = []): NewsArticle[] {
    const out: NewsArticle[] = [];
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
        const body = m[1];
        const tag = (name: string) => body.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1];
        const sourceMatch = body.match(/<source url="([^"]*)"[^>]*>([\s\S]*?)<\/source>/);
        const sourceName = sourceMatch ? decode(sourceMatch[2]) : '';
        const source = sourceOf({ url: sourceMatch?.[1], name: sourceName });
        const rawTitle = tag('title');
        const published = Date.parse(tag('pubDate') ?? '');
        if (!source || !rawTitle || !Number.isFinite(published)) continue;
        const title = stripSourceSuffix(decode(rawTitle), sourceName);
        if (isNonArticle(title)) continue;
        out.push({ id: idOf(title), title, source: source.name, sourceKey: source.key, published, link: decode(tag('link') ?? ''), category: classifyNews(title), tickers });
    }
    return out;
}

/** Finnhub company-news / news → allowlisted articles (Finnhub links are redirects, so the label decides). */
export function parseFinnhubNews(json: unknown, tickers: string[] = []): NewsArticle[] {
    if (!Array.isArray(json)) return [];
    const out: NewsArticle[] = [];
    for (const r of json as Record<string, unknown>[]) {
        const title = typeof r.headline === 'string' ? r.headline.trim() : '';
        const source = sourceOf({ url: typeof r.url === 'string' ? r.url : undefined, name: typeof r.source === 'string' ? r.source : undefined });
        const published = typeof r.datetime === 'number' ? r.datetime * 1000 : NaN;
        if (!title || !source || !Number.isFinite(published) || isNonArticle(title)) continue;
        out.push({ id: idOf(title), title, source: source.name, sourceKey: source.key, published, link: String(r.url ?? ''), category: classifyNews(title), tickers });
    }
    return out;
}

/** One article per normalized title (tickers merged), newest first, within `days`. */
export function mergeNews(lists: NewsArticle[][], now: number, days = 7): NewsArticle[] {
    const byId = new Map<string, NewsArticle>();
    const cutoff = now - days * 86400000;
    for (const a of lists.flat()) {
        if (a.published < cutoff || a.published > now + 3600000) continue;
        const existing = byId.get(a.id);
        if (existing) existing.tickers = [...new Set([...existing.tickers, ...a.tickers])];
        else byId.set(a.id, { ...a, tickers: [...a.tickers] });
    }
    return [...byId.values()].sort((a, b) => b.published - a.published);
}

// ---------------- AI summary cache (setting `news_summary`) ----------------

export type NewsScope = 'holdings' | 'market';

export interface NewsSummary {
    date: string; // YYYY-MM-DD it was written for
    text: string;
    sources: { n: number; title: string; source: string; link: string }[];
    generatedAt: number;
}

export function isNewsSummaryMap(v: unknown): boolean {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    return Object.entries(v as Record<string, unknown>).every(([scope, s]) => {
        if (scope !== 'holdings' && scope !== 'market') return false;
        const x = s as Record<string, unknown>;
        return !!x && typeof x.date === 'string' && typeof x.text === 'string' && typeof x.generatedAt === 'number'
            && Array.isArray(x.sources) && x.sources.length <= 60
            && x.sources.every((r: Record<string, unknown>) => typeof r?.n === 'number' && typeof r.title === 'string' && typeof r.link === 'string' && typeof r.source === 'string');
    });
}
