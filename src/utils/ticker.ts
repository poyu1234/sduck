import type { Market } from '../types';

// ------------------------------------------------------------
// Ticker sanity checks for statement import.
//
// Statements usually print a company name, not a code, so an
// AI-parsed "ticker" may really be 台積電 or Apple Inc. Storing
// that silently produces a holding no price source can ever
// resolve, so names are looked up and unresolved rows blocked.
// ------------------------------------------------------------

const CJK = /[㐀-鿿぀-ヿ가-힯]/;

const FORMATS: Record<Market, RegExp> = {
    TW: /^\d{4,6}[A-Z]?$/,
    JP: /^\d{4}[A-Z]?$/,
    US: /^[A-Z][A-Z.-]{0,6}$/,
};

export const isValidTickerFormat = (market: Market, ticker: string): boolean => {
    const t = (ticker ?? '').trim();
    if (!t || CJK.test(t) || /\s/.test(t)) return false;
    return (FORMATS[market] ?? FORMATS.US).test(t);
};

/** True when the string reads as a company name rather than a code —
 *  used to decide whether a failed lookup should block the import. */
export const looksLikeName = (value: string): boolean => {
    const v = (value ?? '').trim();
    if (!v) return false;
    return CJK.test(v) || /\s/.test(v) || /[a-z]/.test(v) || v.length > 6;
};

export interface SymbolMatch {
    symbol: string;
    description: string;
}

/** Pick the best Finnhub search hit for a market. Finnhub returns the same
 *  company across every exchange it lists on (AAPL, AAPL.TO, AAPL.MX, …);
 *  US wants the bare symbol, JP the 4-digit code behind the `.T` suffix. */
export const pickFinnhubMatch = (
    results: { symbol?: string; displaySymbol?: string; description?: string; type?: string }[],
    market: Market
): SymbolMatch | null => {
    const isTradable = (type?: string) => !type || /common stock|etp|etf|reit|adr|dr/i.test(type);
    const candidates = results
        .map(r => ({ symbol: (r.symbol || r.displaySymbol || '').toUpperCase(), description: r.description || '', type: r.type }))
        .filter(r => r.symbol && isTradable(r.type));

    if (market === 'JP') {
        for (const r of candidates) {
            const jp = r.symbol.match(/^(\d{4})\.T$/);
            if (jp) return { symbol: jp[1], description: r.description };
        }
        return null;
    }

    const plain = candidates.find(r => !r.symbol.includes('.') && FORMATS.US.test(r.symbol));
    if (plain) return { symbol: plain.symbol, description: plain.description };

    // No bare symbol: a single-letter suffix is a share class (BRK.A), unlike
    // the two-letter exchange suffixes (.TO, .MX, .SS) we never want.
    const classShare = candidates.find(r => /^[A-Z]{1,5}\.[A-Z]$/.test(r.symbol));
    return classShare ? { symbol: classShare.symbol, description: classShare.description } : null;
};

const LEGAL_SUFFIX = /\b(inc|corp|corporation|co|ltd|limited|plc|llc|lp|holdings?|group|company|sa|nv|ag|se)\b\.?/gi;
const SHARE_CLASS = /\b(class\s+[a-z]|ordinary\s+shares?|common\s+stock|shares?)\b/gi;

/**
 * Query variants to try against Finnhub search, most specific first. Its
 * matching is literal — `Apple Inc.` returns nothing while `Apple Inc` returns
 * AAPL — so punctuation and legal suffixes get progressively stripped.
 */
export const symbolSearchQueries = (raw: string): string[] => {
    const base = (raw ?? '').trim();
    if (!base) return [];

    const cleaned = base.replace(/[.,'"]/g, ' ').replace(/&/g, ' ').replace(/\s+/g, ' ').trim();
    const noSuffix = cleaned
        .replace(SHARE_CLASS, '')
        .replace(LEGAL_SUFFIX, '')
        .replace(/\s+/g, ' ')
        .trim();

    // Deliberately no "first N words" fallback: it turns an unrecognized name
    // into a confident match on an unrelated company, which is the failure this
    // whole lookup exists to prevent. An unresolved row is the safer outcome.
    return [...new Set([base, cleaned, noSuffix])].filter(q => q.length > 0);
};

/** Normalize a TW company name so 台/臺 and legal-form suffixes don't
 *  prevent a match against the TWSE listing. */
export const normalizeTWName = (name: string): string =>
    (name ?? '')
        .trim()
        .replace(/[\s()（）*]/g, '')
        .replace(/股份有限公司|有限公司|控股|-KY$|KY$/g, '')
        .replace(/臺/g, '台');

/**
 * Reverse-lookup a TW security in the TWSE listing (Code → Name).
 *
 * TWSE abbreviates names (中華電, 統一超, 長榮航), so statements print longer
 * strings than the listing holds. Matching on any shared prefix would map
 * 中華電信 onto 中華 (2204) — a different company — so partial matches take
 * the *longest* overlap and refuse to guess when two codes tie.
 */
export const matchTWName = (
    listing: Record<string, string> | null,
    query: string
): SymbolMatch | null => {
    if (!listing) return null;
    const q = (query ?? '').trim();
    if (!q) return null;
    if (listing[q]) return { symbol: q, description: listing[q] };

    const target = normalizeTWName(q);
    if (!target) return null;

    let best: SymbolMatch | null = null;
    let bestScore = 0;
    let tied = false;
    for (const [code, name] of Object.entries(listing)) {
        const norm = normalizeTWName(name);
        if (norm === target) return { symbol: code, description: name };
        if (!norm || !(norm.startsWith(target) || target.startsWith(norm))) continue;

        const score = Math.min(norm.length, target.length);
        if (score < 2) continue; // a one-character overlap means nothing
        if (score > bestScore) {
            best = { symbol: code, description: name };
            bestScore = score;
            tied = false;
        } else if (score === bestScore && best && best.symbol !== code) {
            tied = true;
        }
    }
    return tied ? null : best;
};
