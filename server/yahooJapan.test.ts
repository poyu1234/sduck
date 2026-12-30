import { describe, it, expect } from 'vitest';
import { compactYahooJapan, flightText, parseHistoryPage, parseQuotePage, parseSplitText, parseUSHistoryPage } from './yahooJapan';

/** A page the way Next.js streams it: the payload split over escaped push() chunks. */
const page = (payload: string) => {
    const half = Math.floor(payload.length / 2);
    return [payload.slice(0, half), payload.slice(half)]
        .map(chunk => `<script>self.__next_f.push([1,${JSON.stringify(chunk)}])</script>`)
        .join('\n');
};

describe('Yahoo!ファイナンス parsing', () => {
    it('reassembles the flight payload', () => {
        expect(flightText(page('abc"def\\ghi'))).toBe('abc"def\\ghi');
    });

    it('reads price, previous close and name of the page\'s own security', () => {
        const html = page(
            '[{"name":"日経平均","code":"998407","price":{"value":"50,000"}}]' +
            '{"name":"(NEXT FUNDS)日経225連動型上場投信","code":"1321","codeWithMarketExtension":"1321.T","label":"東証","price":{"value":"657"},"priceChange":{"value":"-0.7"}}' +
            '{"previousPrice":{"name":"前日終値","value":"657.7","updateDate":"10/30"}}'
        );
        expect(parseQuotePage(html, '1321')).toEqual({
            kind: 'quote', code: '1321', name: '(NEXT FUNDS)日経225連動型上場投信', price: 657, previousClose: 657.7,
        });
        expect(parseQuotePage(page('nothing here'), '1321')).toBeNull();
    });

    it('reads adjusted closes and split events from the history table', () => {
        const histories = [
            { date: '2026-10-06', values: [{ value: '730' }, { value: '736' }, { value: '728' }, { value: '735.1' }, { value: '21,474,850' }, { value: '735.1' }] },
            { date: '2026-10-05', splitText: '分割：1株→100株' },
            { date: '2026-10-05', values: [{ value: '723.3' }, { value: '729.3' }, { value: '721.5' }, { value: '72,790' }, { value: '32,025' }, { value: '727.9' }] },
        ];
        const html = page(`{"yearLowPrice":"527","histories":${JSON.stringify(histories)},"pager":{"hasNext":true,"totalSize":40}}`);
        expect(parseHistoryPage(html)).toEqual({
            kind: 'history',
            rows: [
                { date: '2026-10-06', close: 735.1, open: 730, high: 736, low: 728, volume: 21474850 },
                // before the split: volume restated in new shares, prices already were
                { date: '2026-10-05', close: 727.9, open: 723.3, high: 729.3, low: 721.5, volume: 3202500 },
            ],
            splits: [{ date: '2026-10-05', ratio: 100 }],
            hasNext: true,
        });
    });

    it('parses split and reverse-split ratios', () => {
        expect(parseSplitText('分割：1株→100株')).toBe(100);
        expect(parseSplitText('分割：1株→1.5株')).toBe(1.5);
        expect(parseSplitText('併合：10株→1株')).toBe(0.1);
        expect(parseSplitText('その他')).toBeNull();
    });

    it('picks the parser from the URL and refuses unparseable pages', () => {
        expect(compactYahooJapan('https://finance.yahoo.co.jp/quote/1321.T', page('x'))).toBeNull();
        expect(compactYahooJapan('https://finance.yahoo.co.jp/news', page('x'))).toBeNull();
    });
});

describe('US history page', () => {
    it('reads the table, its dates and whether there is a next page', () => {
        const flight = '{"paging":{"hasNext":false},"historyTable":{"items":[{"date":"2026/11/9","openPrice":"345.00","highPrice":"352.33","lowPrice":"344.78","closePrice":"350.69","volume":"48,753,052","adjustedClose":"350.69"}],"paging":{"hasNext":true,"page":1}}}';
        const html = `<script>self.__next_f.push([1,${JSON.stringify(flight)}])</script>`;
        expect(parseUSHistoryPage(html)).toEqual({
            kind: 'history', splits: [], hasNext: true,
            rows: [{ date: '2026-11-09', close: 350.69, open: 345, high: 352.33, low: 344.78, volume: 48753052 }],
        });
        expect(parseUSHistoryPage('<html></html>')).toBeNull();
    });
});
