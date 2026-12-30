import type { Holding, StockAnalysis } from '../types';

// ------------------------------------------------------------
// ETF look-through: approximate sector/asset-class weights for
// common ETFs (reviewed 2026-07; index weights drift slowly, so
// these are close enough for allocation statistics — the UI marks
// them as approximations).
// Categories reuse the stock sector names plus two asset classes:
// 'Bonds' and 'Hedge' (gold and similar defensive assets).
// ------------------------------------------------------------

export type Breakdown = Record<string, number>; // category → weight, sums ≈ 1

const SP500_BREAKDOWN: Breakdown = {
    'Technology': 0.32, 'Financial Services': 0.13, 'Healthcare': 0.11,
    'Consumer Cyclical': 0.11, 'Communication Services': 0.10, 'Industrials': 0.08,
    'Consumer Defensive': 0.06, 'Energy': 0.03, 'Utilities': 0.025,
    'Real Estate': 0.02, 'Basic Materials': 0.025,
};

const NASDAQ100_BREAKDOWN: Breakdown = {
    'Technology': 0.60, 'Communication Services': 0.16, 'Consumer Cyclical': 0.13,
    'Healthcare': 0.05, 'Consumer Defensive': 0.04, 'Industrials': 0.02,
};

const TW50_BREAKDOWN: Breakdown = {
    'Technology': 0.75, 'Financial Services': 0.11, 'Basic Materials': 0.04,
    'Industrials': 0.04, 'Consumer Cyclical': 0.03, 'Communication Services': 0.02,
    'Consumer Defensive': 0.01,
};

export const ETF_BREAKDOWN: Record<string, Breakdown> = {
    // TW equity ETFs
    '0050': TW50_BREAKDOWN,
    '006208': TW50_BREAKDOWN,
    '0056': {
        'Technology': 0.55, 'Financial Services': 0.10, 'Industrials': 0.10,
        'Basic Materials': 0.08, 'Consumer Cyclical': 0.07,
        'Communication Services': 0.05, 'Real Estate': 0.05,
    },
    '00878': {
        'Technology': 0.60, 'Financial Services': 0.20,
        'Consumer Cyclical': 0.10, 'Communication Services': 0.10,
    },
    '00929': { 'Technology': 0.90, 'Industrials': 0.10 },
    // TW bond ETFs
    '00679B': { 'Bonds': 1 }, '00687B': { 'Bonds': 1 }, '00795B': { 'Bonds': 1 },
    '00751B': { 'Bonds': 1 }, '00720B': { 'Bonds': 1 },
    // TW commodity/hedge
    '00635U': { 'Hedge': 1 },
    // US broad equity
    'SPY': SP500_BREAKDOWN, 'VOO': SP500_BREAKDOWN, 'IVV': SP500_BREAKDOWN,
    'VTI': SP500_BREAKDOWN, 'VT': SP500_BREAKDOWN,
    'QQQ': NASDAQ100_BREAKDOWN, 'QQQM': NASDAQ100_BREAKDOWN,
    // US bonds
    'BND': { 'Bonds': 1 }, 'AGG': { 'Bonds': 1 }, 'TLT': { 'Bonds': 1 },
    'IEF': { 'Bonds': 1 }, 'SHY': { 'Bonds': 1 }, 'LQD': { 'Bonds': 1 },
    // US hedge
    'GLD': { 'Hedge': 1 }, 'IAU': { 'Hedge': 1 }, 'GLDM': { 'Hedge': 1 },
};

/** Classify ETFs missing from the table by name keywords. */
export function keywordBreakdown(ticker: string, industry?: string): Breakdown | null {
    const text = `${ticker} ${industry ?? ''}`.toLowerCase();
    if (/bond|debt|treasur|債/.test(text)) return { 'Bonds': 1 };
    if (/gold|silver|黃金|白銀/.test(text)) return { 'Hedge': 1 };
    if (/etf/.test(text)) return { 'ETF (未拆解)': 1 };
    return null;
}

export function breakdownOf(ticker: string, industry: string | undefined, sector: string | undefined): Breakdown {
    return ETF_BREAKDOWN[ticker]
        ?? keywordBreakdown(ticker, industry)
        ?? { [sector || 'Unknown']: 1 };
}

export const CATEGORY_LABELS: Record<string, string> = {
    'Technology': '科技',
    'Financial Services': '金融',
    'Healthcare': '醫療保健',
    'Consumer Cyclical': '非必需消費',
    'Consumer Defensive': '必需消費',
    'Communication Services': '通訊服務',
    'Industrials': '工業',
    'Energy': '能源',
    'Utilities': '公用事業',
    'Real Estate': '不動產',
    'Basic Materials': '原物料',
    'Bonds': '債券',
    'Hedge': '避險資產',
    'ETF (未拆解)': 'ETF (未拆解)',
    'Unknown': '未分類',
};

// Fixed color per category — identity never depends on rank or ordering
export const CATEGORY_COLORS: Record<string, string> = {
    'Technology': '#3B82F6',
    'Financial Services': '#F59E0B',
    'Healthcare': '#10B981',
    'Consumer Cyclical': '#EC4899',
    'Consumer Defensive': '#14B8A6',
    'Communication Services': '#8B5CF6',
    'Industrials': '#6366F1',
    'Energy': '#EF4444',
    'Utilities': '#84CC16',
    'Real Estate': '#F97316',
    'Basic Materials': '#A855F7',
    'Bonds': '#0EA5E9',
    'Hedge': '#EAB308',
    'ETF (未拆解)': '#9CA3AF',
    'Unknown': '#9CA3AF',
    '其他類別': '#9CA3AF',
};

export const ASSET_CLASS_OF = (category: string): '股票' | '債券' | '避險' | '其他' => {
    if (category === 'Bonds') return '債券';
    if (category === 'Hedge') return '避險';
    if (category === 'ETF (未拆解)' || category === 'Unknown') return '其他';
    return '股票';
};

export interface Constituent { ticker: string; value: number; isEtfPortion: boolean }

export interface SectorRow {
    category: string;
    value: number; // TWD
    percent: number; // of holdings value
    constituents: Constituent[];
}

/** Holdings value per sector/asset-class category (TWD), with ETF look-through. */
export function computeSectorRows(holdings: Holding[], analysis: Record<string, StockAnalysis>) {
    const categoryValue: Record<string, { value: number; constituents: Constituent[] }> = {};
    let usedLookThrough = false;

    holdings.forEach(h => {
        const a = analysis[h.ticker];
        const breakdown = breakdownOf(h.ticker, a?.industry, a?.sector);
        const isEtf = !!(ETF_BREAKDOWN[h.ticker] || keywordBreakdown(h.ticker, a?.industry));
        if (isEtf) usedLookThrough = true;

        Object.entries(breakdown).forEach(([category, weight]) => {
            if (!categoryValue[category]) categoryValue[category] = { value: 0, constituents: [] };
            categoryValue[category].value += h.marketValueTWD * weight;
            categoryValue[category].constituents.push({ ticker: h.ticker, value: h.marketValueTWD * weight, isEtfPortion: isEtf });
        });
    });

    const total = Object.values(categoryValue).reduce((s, c) => s + c.value, 0);
    const rows: SectorRow[] = Object.entries(categoryValue)
        .map(([category, c]) => ({
            category,
            value: c.value,
            percent: total > 0 ? (c.value / total) * 100 : 0,
            constituents: c.constituents.sort((a, b) => b.value - a.value),
        }))
        .sort((a, b) => b.value - a.value);

    const assetClassValue: Record<string, number> = {};
    rows.forEach(r => {
        const cls = ASSET_CLASS_OF(r.category);
        assetClassValue[cls] = (assetClassValue[cls] || 0) + r.percent;
    });
    const assetClasses = (['股票', '債券', '避險', '其他'] as const)
        .filter(cls => assetClassValue[cls] > 0)
        .map(cls => ({ cls, percent: assetClassValue[cls] }));

    return { rows, assetClasses, hasEtfLookThrough: usedLookThrough };
}
