import { describe, it, expect } from 'vitest';
import { classifyNews, isNewsSummaryMap, isNonArticle, mentions, mergeNews, parseFinnhubNews, parseGoogleNewsRss, searchName, siteFilter, sourceOf } from './news';

const rss = (items: { title: string; url: string; source: string; date: string }[]) => `<rss><channel>${items.map(i => `<item><title>${i.title}</title><link>https://news.google.com/rss/articles/x</link><pubDate>${i.date}</pubDate><source url="${i.url}">${i.source}</source></item>`).join('')}</channel></rss>`;

describe('news allowlist', () => {
    it('recognizes sources by domain or label, nothing else', () => {
        expect(sourceOf({ url: 'https://money.udn.com' })?.name).toBe('經濟日報');
        expect(sourceOf({ url: 'https://udn.com' })).toBeNull(); // the general portal isn't the business paper
        expect(sourceOf({ url: 'https://asia.nikkei.com' })?.key).toBe('nikkeiasia');
        expect(sourceOf({ url: 'https://www.nikkei.com' })?.key).toBe('nikkei');
        expect(sourceOf({ url: 'https://finnhub.io/api/news?id=1', name: 'Reuters' })?.key).toBe('reuters');
        expect(sourceOf({ name: 'SeekingAlpha' })).toBeNull();
        expect(sourceOf({ name: 'Yahoo' })).toBeNull();
        expect(siteFilter('zh')).toBe('(site:cna.com.tw OR site:money.udn.com OR site:ctee.com.tw OR site:news.pts.org.tw)');
    });

    it('parses Google News RSS, drops other sources and the title suffix', () => {
        const xml = rss([
            { title: '甲公司第三季營收創新高 - 經濟日報', url: 'https://money.udn.com', source: '經濟日報', date: 'Tue, 10 Nov 2026 02:00:00 GMT' },
            { title: '某檔飆股 &amp; 題材 - 部落格', url: 'https://example.blog', source: '部落格', date: 'Tue, 10 Nov 2026 02:00:00 GMT' },
        ]);
        const a = parseGoogleNewsRss(xml, ['1111']);
        expect(a).toHaveLength(1);
        expect(a[0]).toMatchObject({ title: '甲公司第三季營收創新高', source: '經濟日報', category: 'earnings', tickers: ['1111'] });
    });

    it('reads Finnhub items by their label', () => {
        const a = parseFinnhubNews([
            { headline: 'AAA raises dividend', source: 'Reuters', datetime: 1_793_000_000, url: 'https://finnhub.io/api/news?id=1' },
            { headline: 'AAA stock soars', source: 'Benzinga', datetime: 1_793_000_000, url: 'https://finnhub.io/api/news?id=2' },
        ], ['AAA']);
        expect(a.map(x => [x.source, x.category])).toEqual([['Reuters', 'dividend']]);
    });

    it('classifies by keywords in three languages', () => {
        expect(classifyNews('甲公司法說會釋出展望')).toBe('conference');
        expect(classifyNews('Analysts raise price target on AAA')).toBe('analyst');
        expect(classifyNews('トヨタ、純利益が過去最高')).toBe('earnings');
        expect(classifyNews('Fed signals rate cut')).toBe('macro');
        expect(classifyNews('新廠動土')).toBe('other');
    });

    it('merges duplicates across sources and keeps the window', () => {
        const now = Date.parse('2026-11-10T12:00:00Z');
        const base = { source: 'x', sourceKey: 'x', link: '', category: 'other' as const };
        const merged = mergeNews([
            [{ ...base, id: 'a', title: 'A', published: now - 3600000, tickers: ['AAA'] }],
            [{ ...base, id: 'a', title: 'A', published: now - 3600000, tickers: ['BBB'] }, { ...base, id: 'old', title: 'Old', published: now - 9 * 86400000, tickers: [] }],
        ], now, 7);
        expect(merged).toHaveLength(1);
        expect(merged[0].tickers).toEqual(['AAA', 'BBB']);
    });

    it('cleans company names for searching', () => {
        expect(searchName('Toyota Motor Corporation')).toBe('Toyota Motor');
        expect(searchName('トヨタ自動車(株)')).toBe('トヨタ自動車');
        expect(searchName('Alphabet Inc. Class A')).toBe('Alphabet');
        expect(searchName(undefined)).toBeUndefined();
    });

    it('validates the stored digest', () => {
        expect(isNewsSummaryMap({ market: { date: '2026-11-10', text: 'x', generatedAt: 1, sources: [{ n: 1, title: 't', source: 's', link: 'l' }] } })).toBe(true);
        expect(isNewsSummaryMap({ other: {} })).toBe(false);
        expect(isNewsSummaryMap([])).toBe(false);
    });
});

describe('mentions', () => {
    it('matches ticker or name, with word boundaries for latin text', () => {
        expect(mentions('Alphabet beats estimates', 'GOOG', 'Alphabet')).toBe(true);
        expect(mentions('European Indexes Rise Sharply as Oil Slides', 'GOOG', undefined)).toBe(false);
        expect(mentions('Investors want much more', 'MU', 'Micron Technology')).toBe(false);
        expect(mentions('Micron jumps on AI demand', 'MU', 'Micron Technology')).toBe(true);
        expect(mentions('台積電法說會釋出展望', '2330', '台積電')).toBe(true);
        expect(mentions('0050 規模創新高', '0050', '元大台灣50')).toBe(true);
    });
});

describe('non-articles and exchange suffixes', () => {
    it('drops quote pages and doesn\'t read ".MU" as Micron', () => {
        expect(isNonArticle('Toyo Corp (8151.MU) | Stock Price & Latest News')).toBe(true);
        expect(isNonArticle('SATS.MU Stock Analysis: Prediction, Earnings, Dividend')).toBe(true);
        expect(isNonArticle('ABF.MU')).toBe(true);
        expect(isNonArticle('Tesla Inc. (TSLA) Stock Price Today - The Wall Street Journal')).toBe(true);
        expect(isNonArticle('Tesla Inc, TSLA:BUE profile')).toBe(true);
        expect(isNonArticle('MSFT,AAPL,AMZN - Stock Price, Quote')).toBe(true);
        expect(isNonArticle('Micron jumps on AI demand')).toBe(false);
        expect(mentions('Toyo Corp (8151.MU) earnings', 'MU', 'Micron Technology')).toBe(false);
        expect(mentions('Cramer: Bloom Energy and MU', 'MU')).toBe(true);
        expect(mentions('mu is a greek letter', 'MU')).toBe(false);
    });
});
