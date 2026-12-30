import type { Holding, Market } from '../types';
import { OTHER, SERIES, tint } from './palette';
import { ETF_BREAKDOWN } from './sectors';

// ------------------------------------------------------------
// Asset-class weights of the whole portfolio (holdings + cash), in TWD:
// cash per currency, single stocks and ETFs per market, and bonds.
// Pure; the caller supplies what it knows about each security (display
// name, Nasdaq's stock/ETF listing), since quotes don't say.
// ------------------------------------------------------------

export type AssetClass =
    | 'cash_twd' | 'cash_usd' | 'cash_jpy'
    | 'tw_stock' | 'tw_etf' | 'us_stock' | 'us_etf' | 'jp_stock' | 'jp_etf'
    | 'bond';

export const ASSET_CLASS_ORDER: AssetClass[] = [
    'tw_stock', 'tw_etf', 'us_stock', 'us_etf', 'jp_stock', 'jp_etf', 'bond', 'cash_twd', 'cash_usd', 'cash_jpy',
];

export const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
    tw_stock: '台股個股', tw_etf: '台股 ETF',
    us_stock: '美股個股', us_etf: '美股 ETF',
    jp_stock: '日股個股', jp_etf: '日股 ETF',
    bond: '債券',
    cash_twd: '台幣現金', cash_usd: '美元現金', cash_jpy: '日圓現金',
};

/** One hue per market, ETFs in its lighter tint; cash stays neutral. */
export const ASSET_CLASS_COLORS: Record<AssetClass, string> = {
    tw_stock: SERIES[0], tw_etf: tint(SERIES[0]),
    us_stock: SERIES[6], us_etf: tint(SERIES[6]),
    jp_stock: SERIES[4], jp_etf: tint(SERIES[4]),
    bond: SERIES[2],
    cash_twd: OTHER, cash_usd: tint(OTHER, 65), cash_jpy: tint(OTHER, 40),
};

/** Common US ETFs, for when Nasdaq hasn't told us yet. */
const KNOWN_US_ETFS = new Set([
    'SPY', 'VOO', 'IVV', 'VTI', 'VT', 'QQQ', 'QQQM', 'DIA', 'IWM', 'VEA', 'VWO', 'EFA', 'EEM', 'SCHD', 'VIG', 'VYM',
    'SOXX', 'SMH', 'XLK', 'XLF', 'XLE', 'XLV', 'ARKK', 'VGT', 'GLD', 'IAU', 'GLDM', 'SLV', 'SPCX',
]);
const US_BOND_ETFS = new Set(['BND', 'AGG', 'TLT', 'IEF', 'SHY', 'LQD', 'HYG', 'JNK', 'BNDX', 'VCIT', 'VCSH', 'BIL', 'SGOV', 'TIP', 'GOVT', 'EDV', 'TLH', 'MUB']);

export interface SecurityInfo {
    name?: string;
    /** Nasdaq's listing for a US symbol */
    usClass?: 'stocks' | 'etf';
    /** An individual bond recorded with its terms (utils/bonds.ts) */
    isBond?: boolean;
}

const isBondName = (name: string) => /bond|treasur|債/i.test(name);

/** Asset class of one security. */
export function classifySecurity(market: Market, ticker: string, info: SecurityInfo = {}): AssetClass {
    const name = info.name ?? '';
    const t = ticker.trim().toUpperCase();
    const tableBond = ETF_BREAKDOWN[t]?.Bonds === 1;
    if (info.isBond) return 'bond';

    if (market === 'TW') {
        // TW ETF codes start with 00; bond ETFs end in B (00679B)
        if (/^00\d+B$/.test(t) || tableBond || (t.startsWith('00') && isBondName(name))) return 'bond';
        return t.startsWith('00') ? 'tw_etf' : 'tw_stock';
    }
    if (market === 'US') {
        if (US_BOND_ETFS.has(t) || tableBond) return 'bond';
        const etf = info.usClass === 'etf' || KNOWN_US_ETFS.has(t) || !!ETF_BREAKDOWN[t]
            || (info.usClass !== 'stocks' && /\bETF\b|iShares|Vanguard|SPDR|Invesco|\bTrust\b|\bFund\b/i.test(name));
        if (etf && isBondName(name)) return 'bond';
        return etf ? 'us_etf' : 'us_stock';
    }
    // JP: ETFs/ETNs use codes 1300–1699 and 2500–2899; names say 上場投信 / ETF
    const code = parseInt(t, 10);
    const etf = /上場投信|ETF|ＥＴＦ/.test(name) || (code >= 1300 && code < 1700) || (code >= 2500 && code < 2900);
    if (etf && isBondName(name)) return 'bond';
    return etf ? 'jp_etf' : 'jp_stock';
}

export interface AssetClassRow {
    cls: AssetClass;
    valueTWD: number;
    weight: number;           // of net worth
    tickers: string[];        // securities in this class, by value
}

export function computeAssetClasses(
    holdings: Pick<Holding, 'market' | 'ticker' | 'marketValueTWD'>[],
    cash: { TWD: number; USD: number; JPY: number },
    fx: { USD: number; JPY: number },
    info: (market: Market, ticker: string) => SecurityInfo = () => ({})
): AssetClassRow[] {
    const value = new Map<AssetClass, { v: number; tickers: { t: string; v: number }[] }>();
    const add = (cls: AssetClass, v: number, ticker?: string) => {
        if (!(v > 0)) return;
        const row = value.get(cls) ?? { v: 0, tickers: [] };
        row.v += v;
        if (ticker) row.tickers.push({ t: ticker, v });
        value.set(cls, row);
    };
    for (const h of holdings) add(classifySecurity(h.market, h.ticker, info(h.market, h.ticker)), h.marketValueTWD, h.ticker);
    add('cash_twd', cash.TWD);
    add('cash_usd', cash.USD * fx.USD);
    add('cash_jpy', cash.JPY * fx.JPY);

    const total = [...value.values()].reduce((s, r) => s + r.v, 0);
    return ASSET_CLASS_ORDER
        .filter(cls => value.has(cls))
        .map(cls => {
            const r = value.get(cls)!;
            return {
                cls,
                valueTWD: r.v,
                weight: total > 0 ? r.v / total : 0,
                tickers: r.tickers.sort((a, b) => b.v - a.v).map(x => x.t),
            };
        });
}
