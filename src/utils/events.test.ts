import { describe, it, expect } from 'vitest';
import { conferenceEvents, easternToTaipei, parseFinnhubEarnings, parseMacroEvents, parseNasdaqSplits, twDeadlines } from './events';
import { buildCalendarItems, filterItems, byDate } from './calendarItems';
import { parseTpexExRightPreview, parseTwseExRightPreview } from './dividends';
import { parseMopsConferences } from '../../server/mops';
import { parseEarningsSchedule } from '../../server/yahooJapan';

describe('earnings, conferences and splits', () => {
    it('reads Finnhub earnings', () => {
        const ev = parseFinnhubEarnings({ earningsCalendar: [
            { symbol: 'AAA', date: '2026-11-17', hour: 'amc', quarter: 3, year: 2027, epsEstimate: 2.5, epsActual: null },
            { symbol: 'AAA', date: 'bad' },
        ] });
        expect(ev).toEqual([expect.objectContaining({ date: '2026-11-17', ticker: 'AAA', kind: 'earnings', detail: 'FY2027 Q3・美東盤後・EPS 預估 2.50', past: false })]);
        expect(parseFinnhubEarnings({ error: 'x' })).toEqual([]);
    });

    it('keeps only held TW codes from MOPS rows', () => {
        const ev = conferenceEvents([{ code: '1111', name: '甲公司', date: '2026-11-16', time: '14:00', place: '線上', summary: '第三季' }, { code: '2222', date: '2026-11-17' }], new Set(['1111']));
        expect(ev).toEqual([expect.objectContaining({ ticker: '1111', time: '14:00', title: '1111 甲公司 法說會', detail: '線上・第三季' })]);
    });

    it('reads Nasdaq split announcements for held symbols', () => {
        const ev = parseNasdaqSplits({ data: { rows: [{ symbol: 'AAA', name: 'A Corp', ratio: '8:1', executionDate: '11/20/2026' }, { symbol: 'ZZZ', ratio: '2:1', executionDate: '11/21/2026' }] } }, new Set(['AAA']));
        expect(ev).toEqual([expect.objectContaining({ date: '2026-11-20', title: 'AAA 股票分割 8:1' })]);
    });
});

describe('macro releases', () => {
    it('converts US Eastern times to Taipei, across DST', () => {
        expect(easternToTaipei('2026-12-09', '14:00')).toEqual({ date: '2026-12-10', time: '03:00' }); // EST
        expect(easternToTaipei('2026-07-29', '14:00')).toEqual({ date: '2026-07-30', time: '02:00' }); // EDT
        expect(easternToTaipei('2026-10-29', '22:00')).toEqual({ date: '2026-10-30', time: '10:00' });
    });

    it('keeps the listed families, one item per day, with values', () => {
        const ev = parseMacroEvents({ data: { rows: [
            { country: 'United States', eventName: 'Fed Interest Rate Decision', gmt: '14:00', actual: '3.75%', consensus: '3.75%', previous: '4.00%' },
            { country: 'United States', eventName: 'FOMC Statement', gmt: '14:00', actual: '' },
            { country: 'United States', eventName: 'FOMC Press Conference', gmt: '14:30', actual: '' },
            { country: 'United States', eventName: 'FOMC Member Daly Speaks', gmt: '13:10' },
            { country: 'United States', eventName: 'GDP Price Index', gmt: '08:30' },
            { country: 'Brazil', eventName: 'CPI', gmt: '07:00' },
            { country: 'Japan', eventName: 'BoJ Interest Rate Decision', gmt: '24H', actual: '&nbsp;', previous: '0.75%' },
        ] } }, '2026-12-09');
        expect(ev.map(e => [e.title, e.date, e.time])).toEqual([
            ['Fed 利率決議', '2026-12-10', '03:00'],
            ['FOMC 聲明與記者會', '2026-12-10', '03:00'],
            ['BoJ 利率決議', '2026-12-09', undefined],
        ]);
        expect(ev[0].detail).toBe('Fed Interest Rate Decision（實際 3.75%、預期 3.75%、前值 4.00%）');
        expect(ev[1].detail).toBe('FOMC Statement；FOMC Press Conference');
        expect(ev[0].past).toBe(true);
        expect(ev[2]).toMatchObject({ detail: 'BoJ Interest Rate Decision（前值 0.75%）', past: false });
    });

    it('lists TW deadlines in a range', () => {
        expect(twDeadlines('2026-11-01', '2026-12-31').map(d => [d.date, d.title])).toEqual([
            ['2026-11-10', '台股月營收公布期限'], ['2026-11-14', '台股第三季財報期限'], ['2026-12-10', '台股月營收公布期限'],
        ]);
    });
});

describe('TW ex-dividend previews', () => {
    it('parses TWSE TWT48U and the TPEx preview', () => {
        const twse = parseTwseExRightPreview({ data: [
            ['115年11月06日', '1111', '甲', '息', '0', '0', '0', '0.12000000'],
            ['115年11月13日', '2222', '乙', '息', '0', '0', '0', '<p style= text-align:center;>待公告實際配息</p>'],
            ['115年11月20日', '3333', '丙', '權', '0.1', '0', '0', '0'],
        ] });
        expect(twse).toEqual([
            { market: 'TW', ticker: '1111', exDate: '2026-11-06', cashPerShare: 0.12 },
            { market: 'TW', ticker: '2222', exDate: '2026-11-13', cashPerShare: null },
        ]);
        expect(parseTpexExRightPreview([{ ExRrightsExDividendDate: '1151103', SecuritiesCompanyCode: '4444', ExRrightsExDividend: '除息', CashDividend: '0.06300000' }]))
            .toEqual([{ market: 'TW', ticker: '4444', exDate: '2026-11-03', cashPerShare: 0.063 }]);
    });
});

describe('server parsers', () => {
    it('reduces the MOPS table to rows, de-duplicating hidden copies', () => {
        const row = `<tr class='even' data-type='body' >
<td style='text-align:left !important;'>1111</td><td>甲公司</td>
<td align='center'>115/11/16</td><td align='center'>14:00</td>
<td>線上法說會</td><td>第三季<br>營運說明</td><td>x</td></tr>`;
        const html = `<table><th>召開法人說明會日期</th>${row}${row.replace("class='even' data-type='body' ", "class='even' data-type='body' data-page='none;'")}</table>`;
        expect(parseMopsConferences(html)).toEqual([{ code: '1111', name: '甲公司', date: '2026-11-16', time: '14:00', place: '線上法說會', summary: '第三季 營運說明' }]);
        expect(parseMopsConferences('<html>查無資料</html>')).toEqual([]);
        expect(parseMopsConferences('<html>FOR SECURITY REASONS</html>')).toBeNull();
    });

    it('reads the Yahoo!ファイナンス earnings schedule', () => {
        expect(parseEarningsSchedule('"pressReleaseSchedule":{"pressReleaseScheduleMessage":"直近の決算発表日は2026年11月5日でした。","pressReleaseDate":"","planDivision":"resultsAnnounced"}'))
            .toEqual({ date: '2026-11-05', announced: true });
        expect(parseEarningsSchedule('"pressReleaseSchedule":{"pressReleaseScheduleMessage":"次回の決算発表日は未定です","pressReleaseDate":"2027/2/6","planDivision":"scheduled"}'))
            .toEqual({ date: '2027-02-06', announced: false });
        expect(parseEarningsSchedule('nothing')).toBeNull();
    });
});

describe('unified calendar', () => {
    it('merges every source, de-duplicates splits and filters by chip', () => {
        const items = buildCalendarItems({
            notes: [{ id: 'n1', date: '2026-11-03', content: '\n觀察：盤勢震盪\n第二行', createdAt: 0, updatedAt: 0 }],
            trades: [
                { id: 't1', date: '2026-11-03', type: 'BUY', market: 'TW', ticker: '1111', price: 10, quantity: 100, fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: 0 },
                { id: 't2', date: '2026-11-04', type: 'DIVIDEND', market: 'TW', ticker: '1111', price: 1, quantity: 100, fee: 0, tax: 0, exchangeRate: 1, note: '', createdAt: 0 },
            ],
            received: [{ date: '2026-11-04', market: 'TW', ticker: '1111', amountTWD: 100, status: 'received', kind: 'dividend' }],
            projected: [{ date: '2027-03-01', market: 'TW', ticker: '1111', amountTWD: 120, status: 'estimated', kind: 'dividend' }],
            announced: [{ market: 'TW', ticker: '1111', exDate: '2026-11-20', cashPerShare: 1.2 }],
            splits: [{ id: 's1', market: 'US', ticker: 'AAA', date: '2026-11-20', ratio: 8, note: '', createdAt: 0 }],
            events: [{ id: 'split:US:AAA:2026-11-20', date: '2026-11-20', kind: 'split', ticker: 'AAA', title: 'AAA 股票分割 8:1' }],
        });
        expect(items.map(i => i.kind)).toEqual(['note', 'trade', 'dividend', 'exdiv', 'split', 'pay']);
        expect(items[0].title).toBe('觀察：盤勢震盪');
        expect(items.find(i => i.kind === 'pay')!.estimated).toBe(true);
        expect(filterItems(items, new Set(['dividend'])).map(i => i.kind)).toEqual(['dividend', 'exdiv', 'pay']);
        expect(byDate(items).get('2026-11-20')).toHaveLength(2);
    });
});
