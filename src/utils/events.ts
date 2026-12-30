import type { Market } from '../types';

// External events for the calendar: earnings (Finnhub US, Yahoo!ファイナンス
// JP), TW 法說會 (MOPS), US split announcements and macro releases (Nasdaq),
// and TW statutory reporting deadlines. Pure parsing; services/api.ts fetches.

export type MarketEventKind = 'earnings' | 'conference' | 'split' | 'macro' | 'deadline';

export interface MarketEvent {
    id: string;
    date: string; // YYYY-MM-DD (Taipei time for macro releases)
    time?: string; // HH:MM, Taipei time when known
    kind: MarketEventKind;
    market?: Market;
    ticker?: string;
    title: string;
    detail?: string;
    /** already happened / results out (JP earnings), or an estimate */
    past?: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
const usToISO = (s: string | undefined): string | null => {
    const m = s?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    return m ? `${m[3]}-${pad(+m[1])}-${pad(+m[2])}` : null;
};

/** Finnhub /calendar/earnings: { earningsCalendar: [{ symbol, date, hour: bmo|amc|dmh, quarter, year, epsEstimate }] } */
export function parseFinnhubEarnings(json: unknown): MarketEvent[] {
    const rows = (json as { earningsCalendar?: Record<string, unknown>[] } | null)?.earningsCalendar;
    if (!Array.isArray(rows)) return [];
    const hourLabel: Record<string, string> = { bmo: '盤前', amc: '盤後', dmh: '盤中' };
    return rows.flatMap(r => {
        const date = typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null;
        const ticker = typeof r.symbol === 'string' ? r.symbol : null;
        if (!date || !ticker) return [];
        const parts = [
            r.year && r.quarter ? `FY${r.year} Q${r.quarter}` : '',
            hourLabel[String(r.hour)] ? `美東${hourLabel[String(r.hour)]}` : '',
            typeof r.epsEstimate === 'number' ? `EPS 預估 ${r.epsEstimate.toFixed(2)}` : '',
            typeof r.epsActual === 'number' ? `實際 ${r.epsActual.toFixed(2)}` : '',
        ].filter(Boolean);
        return [{ id: `earnings:US:${ticker}:${date}`, date, kind: 'earnings' as const, market: 'US' as const, ticker, title: `${ticker} 財報`, detail: parts.join('・'), past: typeof r.epsActual === 'number' }];
    });
}

/** MOPS 法說會 rows (server/mops.ts) for the held TW codes. */
export function conferenceEvents(rows: unknown, held: ReadonlySet<string>): MarketEvent[] {
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((r: Record<string, string>) => {
        if (!r || !held.has(r.code) || !/^\d{4}-\d{2}-\d{2}$/.test(r.date ?? '')) return [];
        return [{
            id: `conference:TW:${r.code}:${r.date}:${r.time ?? ''}`, date: r.date, ...(r.time ? { time: r.time } : {}),
            kind: 'conference' as const, market: 'TW' as const, ticker: r.code, title: `${r.code} ${r.name ?? ''} 法說會`.trim(),
            detail: [r.place, r.summary].filter(Boolean).join('・'),
        }];
    });
}

/** Nasdaq /api/calendar/splits: { data: { rows: [{ symbol, name, ratio, executionDate }] } } */
export function parseNasdaqSplits(json: unknown, held: ReadonlySet<string>): MarketEvent[] {
    const rows = (json as { data?: { rows?: Record<string, string>[] | null } } | null)?.data?.rows;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap(r => {
        const date = usToISO(r.executionDate);
        if (!date || !held.has(r.symbol)) return [];
        return [{ id: `split:US:${r.symbol}:${date}`, date, kind: 'split' as const, market: 'US' as const, ticker: r.symbol, title: `${r.symbol} 股票分割 ${r.ratio}`, detail: r.name }];
    });
}

// ---------------- macro ----------------

/** Market-moving releases, grouped into one calendar item per day and family. */
const MACRO_FAMILIES: { country: string; pattern: RegExp; label: string }[] = [
    { country: 'United States', pattern: /^Fed Interest Rate Decision$/i, label: 'Fed 利率決議' },
    { country: 'United States', pattern: /^FOMC (Statement|Press Conference|Economic Projections)$/i, label: 'FOMC 聲明與記者會' },
    { country: 'United States', pattern: /^FOMC (Meeting )?Minutes$/i, label: 'FOMC 會議紀錄' },
    { country: 'United States', pattern: /^(Core )?CPI\b/i, label: '美國 CPI' },
    { country: 'United States', pattern: /^(Core )?PCE Price Index/i, label: '美國 PCE 物價' },
    { country: 'United States', pattern: /^(Core )?PPI\b/i, label: '美國 PPI' },
    { country: 'United States', pattern: /^Nonfarm Payrolls$/i, label: '美國非農就業' },
    { country: 'United States', pattern: /^Unemployment Rate$/i, label: '美國失業率' },
    { country: 'United States', pattern: /^GDP( \((QoQ|YoY)\))?$/i, label: '美國 GDP' },
    { country: 'United States', pattern: /^(Core )?Retail Sales\b/i, label: '美國零售銷售' },
    { country: 'United States', pattern: /^ISM (Manufacturing|Non-Manufacturing|Services) PMI$/i, label: '美國 ISM PMI' },
    { country: 'Japan', pattern: /^BoJ Interest Rate Decision$/i, label: 'BoJ 利率決議' },
    { country: 'Japan', pattern: /^National (Core )?CPI/i, label: '日本 CPI' },
    { country: 'Japan', pattern: /^GDP( \((QoQ|YoY)\))?$/i, label: '日本 GDP' },
    { country: 'Euro Zone', pattern: /^(ECB Interest Rate Decision|Deposit Facility Rate)$/i, label: 'ECB 利率決議' },
    { country: 'United Kingdom', pattern: /^BoE Interest Rate Decision$/i, label: 'BoE 利率決議' },
    { country: 'China', pattern: /Loan Prime Rate/i, label: '中國 LPR' },
    { country: 'China', pattern: /^CPI\b/i, label: '中國 CPI' },
    { country: 'China', pattern: /^GDP( \((QoQ|YoY)\))?$/i, label: '中國 GDP' },
];

/** Offset (minutes) of a time zone from UTC at an instant. */
function zoneOffset(instant: number, timeZone: string): number {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(new Date(instant)).map(p => [p.type, p.value]));
    const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
    return Math.round((asUTC - instant) / 60000);
}

/** US Eastern wall time → Taipei date and time (UTC+8, no DST). */
export function easternToTaipei(date: string, time: string): { date: string; time: string } {
    const [h, m] = time.split(':').map(Number);
    const wall = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), h, m);
    let instant = wall + 5 * 3600000;
    instant = wall - zoneOffset(instant, 'America/New_York') * 60000;
    const tw = new Date(instant + 8 * 3600000);
    return { date: tw.toISOString().slice(0, 10), time: tw.toISOString().slice(11, 16) };
}

/**
 * Nasdaq /api/calendar/economicevents?date=YYYY-MM-DD (US Eastern times,
 * "24H" = all day). Only the families above, one item per Taipei day.
 */
export function parseMacroEvents(json: unknown, date: string): MarketEvent[] {
    const rows = (json as { data?: { rows?: Record<string, string>[] | null } } | null)?.data?.rows;
    if (!Array.isArray(rows)) return [];
    const groups = new Map<string, MarketEvent & { names: string[] }>();
    for (const r of rows) {
        const family = MACRO_FAMILIES.find(f => f.country === r.country && f.pattern.test((r.eventName ?? '').trim()));
        if (!family) continue;
        const at = /^\d{1,2}:\d{2}$/.test(r.gmt ?? '') ? easternToTaipei(date, r.gmt) : { date, time: undefined };
        const key = `${at.date}|${family.label}`;
        // Not published yet comes as "&nbsp;"
        const cell = (v: string | undefined) => (v ?? '').replace(/&nbsp;|\u00a0/g, ' ').trim();
        const value = [['實際', cell(r.actual)], ['預期', cell(r.consensus)], ['前值', cell(r.previous)]].filter(([, v]) => v).map(p => p.join(' ')).join('、');
        const line = `${r.eventName.trim()}${value ? `（${value}）` : ''}`;
        const g = groups.get(key);
        if (g) {
            if (!g.names.includes(line)) g.names.push(line);
            if (at.time && (!g.time || at.time < g.time)) g.time = at.time;
            continue;
        }
        groups.set(key, {
            id: `macro:${key}`, date: at.date, ...(at.time ? { time: at.time } : {}), kind: 'macro',
            title: family.label, names: [line], past: !!cell(r.actual),
        });
    }
    return [...groups.values()].map(({ names, ...e }) => ({ ...e, detail: names.join('；') }));
}

/** TW statutory deadlines between two dates: 月營收 by the 10th, quarterly reports 5/15, 8/14, 11/14, annual 3/31. */
export function twDeadlines(from: string, to: string): MarketEvent[] {
    const out: MarketEvent[] = [];
    const startYear = +from.slice(0, 4);
    const endYear = +to.slice(0, 4);
    for (let y = startYear; y <= endYear; y++) {
        for (let m = 1; m <= 12; m++) {
            const date = `${y}-${pad(m)}-10`;
            if (date >= from && date <= to) out.push({ id: `deadline:revenue:${date}`, date, kind: 'deadline', market: 'TW', title: '台股月營收公布期限', detail: '上市櫃公司公告上月營收的最後一天' });
        }
        for (const [md, title] of [['03-31', '台股年報期限'], ['05-15', '台股第一季財報期限'], ['08-14', '台股第二季財報期限'], ['11-14', '台股第三季財報期限']] as const) {
            const date = `${y}-${md}`;
            if (date >= from && date <= to) out.push({ id: `deadline:report:${date}`, date, kind: 'deadline', market: 'TW', title, detail: '上市櫃公司公告財務報告的法定期限' });
        }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
}
