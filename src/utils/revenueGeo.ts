import type { Holding } from '../types';
import { OTHER, SERIES } from './palette';

// Revenue by geography. No free source carries segment data, so entries are
// Gemini estimates (labelled as such) or the user's own figures, stored per
// holding in the `revenue_geography` setting.

export const REGION_KEYS = ['US', 'CN', 'TW', 'JP', 'EU', 'APAC', 'OTHER'] as const;
export type RegionKey = typeof REGION_KEYS[number];

export const REGION_LABELS: Record<RegionKey, string> = {
    US: '美國', CN: '中國（含香港）', TW: '台灣', JP: '日本', EU: '歐洲', APAC: '其他亞太', OTHER: '其他地區',
};
export const REGION_COLORS: Record<RegionKey, string> = {
    US: SERIES[0], CN: SERIES[1], TW: SERIES[2], JP: SERIES[3], EU: SERIES[4], APAC: SERIES[5], OTHER,
};

export interface RevenueGeoEntry {
    /** fractions summing to 1 */
    regions: Partial<Record<RegionKey, number>>;
    source: 'ai' | 'manual';
    /** fiscal year the split comes from, as the model or user gave it */
    fiscalYear?: string;
    updatedAt: string; // YYYY-MM-DD
}

export const geoKey = (market: string, ticker: string) => `${market}:${ticker}`;

/** Fractions (or percentages) → fractions summing to 1; null when nothing usable. */
export function normalizeRegions(input: unknown): Partial<Record<RegionKey, number>> | null {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const raw: Partial<Record<RegionKey, number>> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
        const k = key.toUpperCase() as RegionKey;
        const v = typeof value === 'string' ? parseFloat(value) : value;
        if (!REGION_KEYS.includes(k) || typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue;
        raw[k] = (raw[k] ?? 0) + v;
    }
    const total = Object.values(raw).reduce((s, v) => s + (v ?? 0), 0);
    if (total <= 0) return null;
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, (v ?? 0) / total])) as Partial<Record<RegionKey, number>>;
}

export function isRevenueGeoEntry(v: unknown): v is RevenueGeoEntry {
    if (!v || typeof v !== 'object') return false;
    const e = v as Record<string, unknown>;
    if (e.source !== 'ai' && e.source !== 'manual') return false;
    if (typeof e.updatedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(e.updatedAt)) return false;
    if (e.fiscalYear !== undefined && typeof e.fiscalYear !== 'string') return false;
    if (!e.regions || typeof e.regions !== 'object') return false;
    const values = Object.entries(e.regions as Record<string, unknown>);
    if (values.length === 0) return false;
    if (!values.every(([k, x]) => REGION_KEYS.includes(k as RegionKey) && typeof x === 'number' && x >= 0 && x <= 1)) return false;
    const total = values.reduce((s, [, x]) => s + (x as number), 0);
    return Math.abs(total - 1) < 0.02;
}

/**
 * The model's answer: a JSON array of { ticker, fiscalYear, regions }, possibly
 * inside a code fence. Unknown tickers and unusable rows are dropped.
 */
export function parseRevenueGeoResponse(text: string, tickers: readonly string[], today: string): Record<string, RevenueGeoEntry> {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const tryParse = (t: string): unknown => { try { return JSON.parse(t.trim()); } catch { return undefined; } };
    let parsed = tryParse(fenced ? fenced[1] : text);
    if (parsed === undefined) {
        const start = text.indexOf('[');
        const end = text.lastIndexOf(']');
        if (start >= 0 && end > start) parsed = tryParse(text.slice(start, end + 1));
    }
    if (!Array.isArray(parsed)) return {};
    const wanted = new Map(tickers.map(t => [t.toUpperCase(), t]));
    const out: Record<string, RevenueGeoEntry> = {};
    for (const row of parsed) {
        if (!row || typeof row !== 'object') continue;
        const r = row as Record<string, unknown>;
        const ticker = typeof r.ticker === 'string' ? wanted.get(r.ticker.toUpperCase()) : undefined;
        const regions = normalizeRegions(r.regions);
        if (!ticker || !regions) continue;
        out[ticker] = {
            regions,
            source: 'ai',
            ...(typeof r.fiscalYear === 'string' || typeof r.fiscalYear === 'number' ? { fiscalYear: String(r.fiscalYear) } : {}),
            updatedAt: today,
        };
    }
    return out;
}

/** AI estimates older than a year should be refreshed (manual ones are the user's). */
export const isStaleEstimate = (e: RevenueGeoEntry, today: string) =>
    e.source === 'ai' && Date.parse(today) - Date.parse(e.updatedAt) > 365 * 86400000;

export interface RevenueGeoSummary {
    regions: { key: RegionKey; weight: number; valueTWD: number }[];
    /** share of the holdings' value that has an entry */
    coverage: number;
    missing: Holding[];
    aiCount: number;
    manualCount: number;
}

/** Holdings-value-weighted revenue split over the holdings that have an entry. */
export function aggregateRevenueGeo(holdings: Holding[], entries: Record<string, RevenueGeoEntry>): RevenueGeoSummary {
    const sums: Partial<Record<RegionKey, number>> = {};
    let covered = 0;
    let total = 0;
    let aiCount = 0;
    let manualCount = 0;
    const missing: Holding[] = [];
    for (const h of holdings) {
        if (h.marketValueTWD <= 0) continue;
        total += h.marketValueTWD;
        const e = entries[geoKey(h.market, h.ticker)];
        if (!e) { missing.push(h); continue; }
        if (e.source === 'ai') aiCount++; else manualCount++;
        covered += h.marketValueTWD;
        for (const [k, w] of Object.entries(e.regions) as [RegionKey, number][]) sums[k] = (sums[k] ?? 0) + w * h.marketValueTWD;
    }
    const regions = REGION_KEYS
        .filter(k => (sums[k] ?? 0) > 0)
        .map(k => ({ key: k, valueTWD: sums[k]!, weight: covered > 0 ? sums[k]! / covered : 0 }))
        .sort((a, b) => b.weight - a.weight);
    return { regions, coverage: total > 0 ? covered / total : 0, missing, aiCount, manualCount };
}
