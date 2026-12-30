// Fundamentals from sources that actually answer (Yahoo's quoteSummary needs
// a crumb and is rate-limited most of the time):
//   US → Finnhub /stock/metric (ratios + quarterly EPS series) and /stock/profile2 (industry)
//   TW → TWSE / TPEx ratio tables (P/E, yield, P/B) + FinMind (quarterly EPS, industry)
//   JP → the Yahoo!ファイナンス quote page (forecast PER / EPS, PBR, dividend, 業種)
// Pure parsing and composition; services/api.ts fetches.

export interface Fundamentals {
    beta?: number;
    peTrailing?: number;
    peForward?: number;
    roe?: number;
    epsGrowth?: number;
    dividendYield?: number;
    dividendRate?: number;
    trailingEps?: number;
    forwardEps?: number;
    bookValue?: number;
    sector?: string;
    industry?: string;
    earningsHistory?: { date: string; eps: number }[];
}

/**
 * Industry name (Finnhub English, TWSE 產業別, 東証 33 業種) → the sector keys
 * used across the app (utils/sectors.ts CATEGORY_LABELS). First match wins,
 * so specific rules come before broad ones.
 */
const SECTOR_RULES: [RegExp, string][] = [
    [/real estate|reit|不動產|不動産/i, 'Real Estate'],
    [/建材營造|建設業|construction|building/i, 'Industrials'],
    [/semiconductor|半導體|電腦|光電|電子|資訊服務|數位雲端|software|technology|hardware|electronic|電気機器|精密機器|it services/i, 'Technology'],
    [/通信|telecom|communication|media|entertainment|interactive|情報・通信/i, 'Communication Services'],
    [/bank|insurance|financ|capital markets|金融|保險|銀行|保険|証券|その他金融/i, 'Financial Services'],
    [/pharma|biotech|health|medical|life sciences|生技|醫療|医薬/i, 'Healthcare'],
    [/油電燃氣|電気・ガス|utilit/i, 'Utilities'],
    [/oil|gas|energy|coal|石油|鉱業/i, 'Energy'],
    [/chemical|metal|mining|steel|paper|forest|packaging|material|水泥|塑膠|化學|鋼鐵|造紙|玻璃|橡膠|化学|鉄鋼|非鉄金属|ガラス|ゴム|パルプ|繊維|紡織/i, 'Basic Materials'],
    [/food|beverage|tobacco|household|personal products|staples|食品|食料品|水産/i, 'Consumer Defensive'],
    [/auto|retail|hotel|restaurant|leisure|apparel|luxury|consumer|textile|汽車|觀光|貿易百貨|運動休閒|居家生活|輸送用機器|小売|サービス業|その他製品/i, 'Consumer Cyclical'],
    [/aerospace|defense|machinery|airline|logistics|transport|marine|road|rail|industrial|electrical equipment|commercial services|professional services|trading companies|distributors|電機機械|電器電纜|航運|綠能環保|機械|卸売|陸運|海運|空運|倉庫|金属製品/i, 'Industrials'],
];

export function sectorOf(industry: string | undefined | null): string | undefined {
    if (!industry) return undefined;
    return SECTOR_RULES.find(([re]) => re.test(industry))?.[1];
}

const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const positive = (v: unknown): number | undefined => { const n = finite(v); return n !== undefined && n > 0 ? n : undefined; };

/** Quarterly EPS, oldest first, at most the last `limit` quarters. */
const tidyHistory = (rows: { date: string; eps: number }[], limit = 24) =>
    rows.filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && Number.isFinite(r.eps))
        .sort((a, b) => a.date.localeCompare(b.date)).slice(-limit);

/** Sum of the last four quarters, and the latest quarter against the same one a year before. */
export function epsStats(history: { date: string; eps: number }[]): { ttm?: number; yoy?: number } {
    const h = tidyHistory(history);
    const ttm = h.length >= 4 ? h.slice(-4).reduce((s, r) => s + r.eps, 0) : undefined;
    const last = h[h.length - 1];
    const yearAgo = h.length >= 5 ? h[h.length - 5] : undefined;
    const yoy = last && yearAgo && yearAgo.eps > 0 ? last.eps / yearAgo.eps - 1 : undefined;
    return { ttm, yoy };
}

/** Finnhub /stock/metric?metric=all (+ /stock/profile2). Percent fields become fractions. */
export function finnhubFundamentals(metricJson: unknown, profileJson?: unknown): Fundamentals | null {
    const j = metricJson as { metric?: Record<string, unknown>; series?: { quarterly?: { eps?: { period?: string; v?: number }[] } } } | null;
    const m = j?.metric;
    if (!m || typeof m !== 'object' || Object.keys(m).length === 0) return null;
    const pct = (v: unknown) => { const n = finite(v); return n !== undefined ? n / 100 : undefined; };
    const history = tidyHistory((j?.series?.quarterly?.eps ?? []).map(r => ({ date: String(r.period ?? ''), eps: Number(r.v) })));
    const industry = (profileJson as { finnhubIndustry?: string } | null)?.finnhubIndustry || undefined;
    return {
        beta: finite(m.beta),
        trailingEps: finite(m.epsTTM) ?? finite(m.epsAnnual),
        peTrailing: positive(m.peTTM),
        peForward: positive(m.forwardPE),
        epsGrowth: pct(m.epsGrowthQuarterlyYoy) ?? pct(m.epsGrowthTTMYoy),
        roe: pct(m.roeTTM) ?? pct(m.roeRfy),
        dividendRate: positive(m.dividendPerShareTTM) ?? positive(m.dividendPerShareAnnual),
        dividendYield: pct(m.currentDividendYieldTTM),
        bookValue: positive(m.bookValuePerShareQuarterly) ?? positive(m.bookValuePerShareAnnual),
        ...(history.length > 0 ? { earningsHistory: history } : {}),
        ...(industry ? { industry, sector: sectorOf(industry) } : {}),
    };
}

/** FinMind TaiwanStockFinancialStatements rows → single-quarter EPS history. */
export function finmindEps(json: unknown): { date: string; eps: number }[] {
    const rows = (json as { data?: { date?: string; type?: string; value?: number }[] } | null)?.data;
    if (!Array.isArray(rows)) return [];
    return tidyHistory(rows.filter(r => r.type === 'EPS').map(r => ({ date: String(r.date ?? ''), eps: Number(r.value) })));
}

/** FinMind TaiwanStockInfo: a stock can be listed under several categories; the broad "電子工業" loses to a specific one. */
export function finmindIndustry(json: unknown, code: string): string | undefined {
    const rows = (json as { data?: { stock_id?: string; industry_category?: string }[] } | null)?.data;
    if (!Array.isArray(rows)) return undefined;
    const names = [...new Set(rows.filter(r => r.stock_id === code).map(r => r.industry_category).filter((x): x is string => !!x))];
    return names.find(n => !/^(電子工業|其他|其他業|創新板股票|大盤)$/.test(n) && !/ETF|指數|Index/i.test(n)) ?? names[0];
}

/** TW: official ratios (may be missing) + FinMind EPS history and industry. */
export function twFundamentals({ ratios, price, eps, industry }: {
    ratios?: { pe?: number | null; yieldPct?: number | null; pb?: number | null } | null;
    price?: number;
    eps: { date: string; eps: number }[];
    industry?: string;
}): Fundamentals | null {
    const stats = epsStats(eps);
    const p = price && price > 0 ? price : undefined;
    const trailingEps = stats.ttm ?? (ratios?.pe && p ? p / ratios.pe : undefined);
    const bookValue = ratios?.pb && p ? p / ratios.pb : undefined;
    const out: Fundamentals = {
        trailingEps,
        peTrailing: ratios?.pe ?? (trailingEps && trailingEps > 0 && p ? p / trailingEps : undefined),
        dividendYield: ratios?.yieldPct ? ratios.yieldPct / 100 : undefined,
        dividendRate: ratios?.yieldPct && p ? p * (ratios.yieldPct / 100) : undefined,
        bookValue,
        roe: trailingEps !== undefined && bookValue ? trailingEps / bookValue : undefined,
        epsGrowth: stats.yoy,
        ...(eps.length > 0 ? { earningsHistory: eps } : {}),
        ...(industry ? { industry, sector: sectorOf(industry) } : {}),
    };
    return Object.values(out).some(v => v !== undefined) ? out : null;
}

/** JP: the quote page's 参考指標 (forecast PER / EPS, actual PBR / BPS). */
export function jpFundamentals(f: { per?: number; eps?: number; pbr?: number; bps?: number; dividendYield?: number; dps?: number; industry?: string } | null | undefined): Fundamentals | null {
    if (!f || Object.keys(f).length === 0) return null;
    return {
        peForward: f.per,
        forwardEps: f.eps,
        bookValue: f.bps,
        roe: f.eps !== undefined && f.bps ? f.eps / f.bps : undefined,
        dividendYield: f.dividendYield !== undefined ? f.dividendYield / 100 : undefined,
        dividendRate: f.dps,
        ...(f.industry ? { industry: f.industry, sector: f.industry === 'ETF' ? undefined : sectorOf(f.industry) } : {}),
    };
}

/** Does it carry anything beyond the industry? */
export const hasMetrics = (f: Fundamentals | null | undefined) =>
    !!f && [f.peTrailing, f.peForward, f.trailingEps, f.forwardEps, f.dividendYield, f.roe, f.bookValue].some(v => v !== undefined);
