// TWSE mis realtime quotes (getStockInfo.jsp), listed and OTC alike.
//
// Since 2026-11 the last trade sits in a nested `trade: { t, v, z }` object
// and the top-level `z` is always "-"; older responses carried it in `z`.
// Read both, so neither format silently falls back to yesterday's close.

export interface TwseQuote {
    code: string;
    price: number;
    /** yesterday's close (`y`) */
    prevClose?: number;
    /** 'tse' (listed) or 'otc' */
    exchange?: string;
    name?: string;
    /** where the price came from: a trade today, the best bid / ask, or yesterday's close */
    basis: 'trade' | 'quote' | 'close';
}

const num = (s: unknown): number | null => {
    const n = parseFloat(String(s));
    return Number.isFinite(n) && n > 0 ? n : null;
};

/** First level of a "_"-joined order book string ("2040.0000_2045.0000_…"). */
const firstLevel = (s: unknown) => num(String(s ?? '').split('_')[0]);

export function parseTwseQuote(msg: Record<string, unknown>): TwseQuote | null {
    const code = typeof msg.c === 'string' ? msg.c : null;
    if (!code) return null;
    const trade = (msg.trade && typeof msg.trade === 'object' ? msg.trade : {}) as Record<string, unknown>;
    const traded = num(trade.z) ?? num(msg.z);
    // No trade yet (pre-open, illiquid): the trial match, else the middle of the best bid and ask
    const bid = firstLevel(msg.b);
    const ask = firstLevel(msg.a);
    const quoted = num(msg.pz) ?? (bid && ask ? (bid + ask) / 2 : null);
    const prevClose = num(msg.y);
    const price = traded ?? quoted ?? prevClose;
    if (!price) return null;
    return {
        code,
        price,
        ...(prevClose ? { prevClose } : {}),
        ...(typeof msg.ex === 'string' ? { exchange: msg.ex } : {}),
        ...(typeof msg.n === 'string' && msg.n ? { name: msg.n } : {}),
        basis: traded ? 'trade' : quoted ? 'quote' : 'close',
    };
}

/** Every quote in a response, one per code (the tse / otc probe of the same code returns only the real one). */
export function parseTwseQuotes(json: unknown): TwseQuote[] {
    const rows = (json as { msgArray?: unknown[] } | null)?.msgArray;
    if (!Array.isArray(rows)) return [];
    const seen = new Set<string>();
    const out: TwseQuote[] = [];
    for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const q = parseTwseQuote(row as Record<string, unknown>);
        if (!q || seen.has(q.code)) continue;
        seen.add(q.code);
        out.push(q);
    }
    return out;
}
