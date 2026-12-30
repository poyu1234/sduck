// ------------------------------------------------------------
// MOPS 公開資訊觀測站 — 法人說明會 schedule (t100sb02_1), one market
// (sii = 上市, otc = 上櫃) and month per request. The ajax endpoint answers
// an HTML table; the middleware reduces it to compact JSON before caching.
// ------------------------------------------------------------

export interface MopsConference {
    code: string;
    name: string;
    date: string; // YYYY-MM-DD
    time: string; // HH:MM or ''
    place: string;
    summary: string;
}

const cellText = (html: string) => html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** "115/11/16" → "2026-11-16" */
const rocDate = (s: string): string | null => {
    const m = s.match(/(\d{2,3})\/(\d{1,2})\/(\d{1,2})/);
    return m ? `${Number(m[1]) + 1911}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
};

/** Form body for one market and month (ROC year), as the MOPS page posts it. */
export function mopsConferenceBody(market: 'sii' | 'otc', rocYear: number, month: number): string {
    return `encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=${market}&year=${rocYear}&month=${month}&co_id=`;
}

export function parseMopsConferences(html: string): MopsConference[] | null {
    // A real answer has the result table or MOPS's "no data" message
    const hasTable = html.includes('召開法人說明會日期');
    if (!hasTable) return /查無|無符合/.test(html) ? [] : null;
    const out: MopsConference[] = [];
    const seen = new Set<string>();
    for (const row of html.matchAll(/<tr[^>]*data-type='body'[^>]*>([\s\S]*?)<\/tr>/g)) {
        const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => cellText(c[1]));
        if (cells.length < 6) continue;
        const date = rocDate(cells[2]);
        if (!date || !/^\w+$/.test(cells[0])) continue;
        const key = `${cells[0]}|${date}|${cells[3]}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ code: cells[0], name: cells[1], date, time: /^\d{1,2}:\d{2}$/.test(cells[3]) ? cells[3] : '', place: cells[4].slice(0, 80), summary: cells[5].slice(0, 200) });
    }
    return out;
}

/** Middleware transform: page HTML → compact JSON string, or null if unparseable. */
export function compactMops(_url: string, html: string): string | null {
    const rows = parseMopsConferences(html);
    return rows ? JSON.stringify(rows) : null;
}
