import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { Bond, Holding, Market, Transaction } from '../types';
import { Card } from './ui/Card';
import { HEAD_BG, STICKY } from './ui/table';
import { formatCurrency, formatPercent, getColorClass, getBgColorClass, currencyOf, fxOf, localISODate } from '../utils/format';
import { ChevronDown, ChevronUp, ArrowUpDown } from 'lucide-react';
import { useStockAnalysis } from '../hooks/useStockAnalysis';
import { useTheme } from '../hooks/useTheme';
import { usePrivacy } from '../hooks/usePrivacy';
import { lazyPage } from '../utils/lazyPage';
import { Skeleton } from './ui/Skeleton';
import { StockShortReport } from './StockShortReport';
import { fetchHistoricalSeries, getStockName, toYahooSymbol } from '../services/api';
import type { CurrentFx } from '../utils/portfolio';
import { bondsByTicker, formatBondPrice, summarizeBonds } from '../utils/bonds';
import { BondCard } from './BondPanel';
import { onOpenHolding } from './holdingBus';
import { Segmented } from './ui/Segmented';
import { MarketTag } from './ui/MarketTag';

// The charts are only needed once a row is opened
const StockAnalysisCard = lazyPage(() => import('./Analysis/StockAnalysisCard').then(m => m.StockAnalysisCard));

interface InventoryProps {
    holdings: Holding[];
    transactions: Transaction[];
    fx: CurrentFx;
    /** previous close per ticker, for today's change */
    prevClose: Record<string, number>;
    /** tickers whose price is an old cached value (sources rate-limited) */
    staleTickers: string[];
    riskFree: number;
    onUpdatePrice: (ticker: string, price: number) => void;
    /** Individual bonds: priced in % of face, quantity is the face value, no quotes or analysis */
    bonds?: Bond[];
}
const NO_BONDS: Bond[] = [];

type SortKey = 'ticker' | 'dayChangePct' | 'marketValueTWD' | 'weight' | 'unrealizedPLTWD' | 'unrealizedPLPercent';
type Series = { date: string; close: number }[];

interface Row {
    h: Holding;
    name?: string;
    dayChangePct: number | null;
    dayChangeTWD: number | null;
}

const MARKET_LABEL: Record<Market, string> = { TW: '台股', US: '美股', JP: '日股' };

/** Price cell with a local draft, so the field can be cleared while typing;
 *  only valid numbers are committed (on blur or Enter). */
const PriceInput: React.FC<{ value: number; onCommit: (v: number) => void; scale?: number }> = ({ value, onCommit, scale = 1 }) => {
    const [draft, setDraft] = useState<string | null>(null);
    // Bonds are entered as % of face (scale 100) and stored per 1 of face
    const shown = value ? Number((value * scale).toFixed(6)) : 0;
    const commit = () => {
        if (draft !== null) {
            const v = parseFloat(draft);
            if (Number.isFinite(v) && v > 0 && v !== shown) onCommit(v / scale);
        }
        setDraft(null);
    };
    return (
        <input
            type="number"
            inputMode="decimal"
            value={draft ?? (shown || '')}
            placeholder={scale === 100 ? '% 面額' : '價格'}
            aria-label={scale === 100 ? '現價（面額 %）' : '現價'}
            title={scale === 100 ? '債券報價，以面額的百分比輸入（例如 98.5）' : undefined}
            onChange={e => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setDraft(null); }}
            onClick={e => e.stopPropagation()}
            className="w-24 text-right text-sm rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-2 py-1 focus:outline-none focus:ring-2 focus:ring-blue-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
        />
    );
};

// ------------------------------------------------------------
// Responsive columns. The table sizes to its container (container queries,
// so a collapsed sidebar counts too). The ticker column is sticky so it
// stays put while scrolling sideways; ticker, today's change, weight and
// return are always shown, and shares move into the ticker cell when the
// shares column doesn't fit. Sticky cells need opaque backgrounds, so the
// translucent dark-mode row tints are spelled out as solid colours.
// ------------------------------------------------------------
const COL = {
    shares: 'hidden @lg:table-cell',
    avgCost: 'hidden @5xl:table-cell',
    price: 'hidden @3xl:table-cell',
    value: 'hidden @2xl:table-cell',
    weight: 'hidden @md:table-cell',
    pl: 'hidden @4xl:table-cell',
} as const;

const SortHeader: React.FC<{ k: SortKey; label: string; align?: 'left' | 'right'; className?: string; sort: { key: SortKey; desc: boolean }; onSort: (k: SortKey) => void }> = ({ k, label, align = 'right', className = '', sort, onSort }) => (
    <th className={`px-2 @lg:px-4 py-3 ${align === 'left' ? 'text-left' : 'text-right'} text-xs font-medium text-gray-500 dark:text-gray-400 tracking-wider whitespace-nowrap ${className}`}>
        <button
            onClick={() => onSort(k)}
            className={`inline-flex items-center gap-1 hover:text-gray-800 dark:hover:text-gray-200 ${sort.key === k ? 'text-blue-600 dark:text-blue-400' : ''}`}
        >
            {label}
            {sort.key === k ? (sort.desc ? <ChevronDown size={12} /> : <ChevronUp size={12} />) : <ArrowUpDown size={11} className="opacity-40 hidden @lg:inline-block" />}
        </button>
    </th>
);

export const Inventory: React.FC<InventoryProps> = ({ holdings, transactions, fx, prevClose, staleTickers, riskFree, onUpdatePrice, bonds = NO_BONDS }) => {
    const { colorMode } = useTheme();
    const amounts = usePrivacy();
    const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
    const [historyData, setHistoryData] = useState<Series | null>(null);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const historyCache = useRef(new Map<string, Series>());
    // Ticker whose history is being loaded; late responses for others are dropped
    const expandingRef = useRef<string | null>(null);
    const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'marketValueTWD', desc: true });
    const [marketFilter, setMarketFilter] = useState<Market | 'ALL'>('ALL');

    // Fundamentals load once a row is opened (shared with the analysis view's
    // cache); a result computed earlier shows immediately either way.
    const bondMap = useMemo(() => bondsByTicker(bonds), [bonds]);
    const marketHoldings = useMemo(() => holdings.filter(h => !bondMap.has(h.ticker)), [holdings, bondMap]);
    const { analysis, loading: analysisLoading } = useStockAnalysis(marketHoldings, transactions, fx, { enabled: expandedTicker !== null && !bondMap.has(expandedTicker), riskFree });

    const stale = useMemo(() => new Set(staleTickers), [staleTickers]);
    const markets = useMemo(() => [...new Set(holdings.map(h => h.market))], [holdings]);

    const rows: Row[] = useMemo(() => {
        const list = holdings
            .filter(h => marketFilter === 'ALL' || h.market === marketFilter)
            .map(h => {
                const prev = prevClose[h.ticker];
                const hasDay = prev > 0 && h.currentPrice > 0;
                return {
                    h,
                    name: bondMap.has(h.ticker) ? bondMap.get(h.ticker)!.name : getStockName(h.market, h.ticker),
                    dayChangePct: hasDay ? (h.currentPrice / prev - 1) * 100 : null,
                    dayChangeTWD: hasDay ? (h.currentPrice - prev) * h.quantity * fxOf(h.market, fx.USD, fx.JPY) : null,
                };
            });
        const value = (r: Row): number | string => {
            switch (sort.key) {
                case 'ticker': return r.h.ticker;
                case 'dayChangePct': return r.dayChangePct ?? -Infinity;
                default: return r.h[sort.key];
            }
        };
        return list.sort((a, b) => {
            const va = value(a), vb = value(b);
            const cmp = typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number);
            return sort.desc ? -cmp : cmp;
        });
    }, [holdings, bondMap, marketFilter, prevClose, fx, sort]);

    const totals = useMemo(() => {
        const mv = rows.reduce((s, r) => s + r.h.marketValueTWD, 0);
        const cost = rows.reduce((s, r) => s + r.h.totalCostTWD, 0);
        const pl = rows.reduce((s, r) => s + r.h.unrealizedPLTWD, 0);
        const dayRows = rows.filter(r => r.dayChangeTWD !== null);
        const day = dayRows.reduce((s, r) => s + (r.dayChangeTWD ?? 0), 0);
        const dayBase = dayRows.reduce((s, r) => s + r.h.marketValueTWD, 0) - day;
        return {
            mv, pl,
            plPct: cost > 0 ? (pl / cost) * 100 : 0,
            weight: rows.reduce((s, r) => s + r.h.weight, 0),
            day: dayRows.length > 0 ? day : null,
            dayPct: dayRows.length > 0 && dayBase > 0 ? (day / dayBase) * 100 : null,
        };
    }, [rows]);

    const handleExpand = async (h: Holding) => {
        if (expandedTicker === h.ticker) {
            expandingRef.current = null;
            setExpandedTicker(null);
            setHistoryData(null);
            return;
        }
        setExpandedTicker(h.ticker);
        if (bondMap.has(h.ticker)) {
            // Bonds show their terms and yields; there is no price history to load
            expandingRef.current = null;
            setLoadingHistory(false);
            return;
        }

        // Re-opening a row reuses what was fetched before
        const cached = historyCache.current.get(h.ticker);
        if (cached) {
            expandingRef.current = h.ticker;
            setHistoryData(cached);
            setLoadingHistory(false);
            return;
        }

        setHistoryData(null);
        setLoadingHistory(true);
        const symbol = toYahooSymbol(h.ticker, h.market);
        expandingRef.current = h.ticker;
        try {
            // A year is usually in memory already, so the chart opens at
            // once; five years replace it when they arrive.
            const [short, long] = [fetchHistoricalSeries(symbol, '1y'), fetchHistoricalSeries(symbol, '5y')];
            const shortSeries = await short.catch(() => [] as Series);
            if (expandingRef.current === h.ticker && shortSeries.length > 0) {
                setHistoryData(shortSeries);
                setLoadingHistory(false);
            }
            const longSeries = await long.catch(() => [] as Series);
            const best = longSeries.length >= shortSeries.length ? longSeries : shortSeries;
            if (best.length > 0) historyCache.current.set(h.ticker, best);
            if (expandingRef.current === h.ticker) setHistoryData(best);
        } finally {
            if (expandingRef.current === h.ticker) setLoadingHistory(false);
        }
    };

    // 「打開某檔持股」 from the command palette
    const openRef = useRef<(ticker: string) => void>(() => {});
    useEffect(() => {
        openRef.current = ticker => {
            const h = holdings.find(x => x.ticker === ticker);
            if (!h) return;
            setMarketFilter('ALL');
            if (expandedTicker !== ticker) handleExpand(h);
            setTimeout(() => document.getElementById(`holding-${ticker}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
        };
    });
    useEffect(() => onOpenHolding(ticker => openRef.current(ticker)), []);

    const toggleSort = (key: SortKey) =>
        setSort(prev => (prev.key === key ? { key, desc: !prev.desc } : { key, desc: key !== 'ticker' }));

    const filterChips = markets.length > 1 && (
        <Segmented label="市場" value={marketFilter} onChange={setMarketFilter} options={(['ALL', ...markets] as const).map(m => ({ value: m, label: m === 'ALL' ? '全部' : MARKET_LABEL[m] }))} />
    );

    const plainHeader = 'px-2 @lg:px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 tracking-wider';

    return (
        <Card title="目前持股" action={filterChips || undefined} bodyClassName="pt-3">
            <div className="@container relative overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                    <thead className={HEAD_BG}>
                        <tr>
                            <SortHeader k="ticker" label="代號" align="left" className={`${STICKY} ${HEAD_BG} pl-3`} sort={sort} onSort={toggleSort} />
                            <th className={`${plainHeader} ${COL.shares}`}>股數</th>
                            <th className={`${plainHeader} ${COL.avgCost}`}>均價</th>
                            <th className={`${plainHeader} ${COL.price}`}>現價</th>
                            <SortHeader k="dayChangePct" label="今日" sort={sort} onSort={toggleSort} />
                            <SortHeader k="marketValueTWD" label="台幣市值" className={COL.value} sort={sort} onSort={toggleSort} />
                            <SortHeader k="weight" label="權重" className={COL.weight} sort={sort} onSort={toggleSort} />
                            <SortHeader k="unrealizedPLTWD" label="未實現損益" className={COL.pl} sort={sort} onSort={toggleSort} />
                            <SortHeader k="unrealizedPLPercent" label="報酬率" sort={sort} onSort={toggleSort} />
                        </tr>
                    </thead>
                    <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                        {rows.map(({ h, name, dayChangePct, dayChangeTWD }) => {
                            const isExpanded = expandedTicker === h.ticker;
                            const stockData = analysis[h.ticker];
                            const currency = currencyOf(h.market);
                            const bond = bondMap.get(h.ticker);

                            return (
                                <React.Fragment key={h.ticker}>
                                    <tr
                                        id={`holding-${h.ticker}`}
                                        onClick={() => handleExpand(h)}
                                        onMouseEnter={StockAnalysisCard.preload}
                                        className={`group cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors ${isExpanded ? 'bg-gray-50 dark:bg-gray-700/30' : ''}`}
                                    >
                                        <td className={`${STICKY} pl-3 pr-2.5 @lg:pr-4 py-3 whitespace-nowrap text-sm group-hover:bg-gray-50 dark:group-hover:bg-gray-700 ${isExpanded ? 'bg-gray-50 dark:bg-gray-800' : 'bg-white dark:bg-gray-800'}`}>
                                            <div className="flex items-center gap-1.5 font-bold text-gray-900 dark:text-white">
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); handleExpand(h); }}
                                                    className="text-gray-500 dark:text-gray-400 hover:text-blue-500 focus:outline-none shrink-0"
                                                    aria-label={isExpanded ? `收合 ${h.ticker}` : `展開 ${h.ticker} 分析`}
                                                    aria-expanded={isExpanded}
                                                >
                                                    {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                                </button>
                                                <MarketTag market={h.market} />
                                                <span className="max-w-[4.75rem] @md:max-w-none truncate" title={h.ticker}>{h.ticker}</span>
                                                {bond && (
                                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300" title="個別債券：數量為面額，價格為面額的百分比，報價需手動輸入">
                                                        債券
                                                    </span>
                                                )}
                                                {stockData?.dividendYield && stockData.dividendYield > 0.04 && (
                                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300" title={`殖利率 ${(stockData.dividendYield * 100).toFixed(1)}%`}>
                                                        高息
                                                    </span>
                                                )}
                                                {h.priceMissing && (
                                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300" title="尚未取得報價，暫以成本計算市值；可按「更新報價」或直接輸入現價">
                                                        無報價
                                                    </span>
                                                )}
                                                {stale.has(h.ticker) && (
                                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" title="資料源限流中，顯示的是較舊的快取價格">
                                                        舊價
                                                    </span>
                                                )}
                                            </div>
                                            {name && <div className="pl-[22px] text-xs text-gray-500 dark:text-gray-400 max-w-[7rem] @lg:max-w-[10rem] truncate" title={name}>{name}</div>}
                                            {/* Shares live here when their own column doesn't fit */}
                                            <div className="@lg:hidden pl-[22px] text-xs text-gray-500 dark:text-gray-400 tabular-nums">{bond ? `面額 ${amounts.qty(h.quantity)}` : `${amounts.qty(h.quantity)} 股`}<span className="@md:hidden">・{formatPercent(h.weight * 100)}</span></div>
                                        </td>
                                        <td className={`px-2 @lg:px-4 py-3 whitespace-nowrap text-sm text-right text-gray-900 dark:text-gray-200 tabular-nums ${COL.shares}`}>
                                            {amounts.qty(h.quantity)}
                                            {bond && <div className="text-xs text-gray-500 dark:text-gray-400">面額</div>}
                                        </td>
                                        <td className={`px-2 @lg:px-4 py-3 whitespace-nowrap text-sm text-right text-gray-500 dark:text-gray-400 tabular-nums ${COL.avgCost}`}>
                                            {bond ? <span title="面額的百分比">{formatBondPrice(h.averageCost, 2)}</span> : formatCurrency(h.averageCost, currency, 2)}
                                        </td>
                                        <td className={`px-2 @lg:px-4 py-3 whitespace-nowrap text-sm text-right ${COL.price}`}>
                                            <PriceInput value={h.currentPrice} onCommit={v => onUpdatePrice(h.ticker, v)} scale={bond ? 100 : 1} />
                                        </td>
                                        <td className={`px-2 @lg:px-4 py-3 whitespace-nowrap text-sm text-right tabular-nums ${dayChangePct !== null ? getColorClass(dayChangePct, colorMode) : 'text-gray-500 dark:text-gray-400'}`}>
                                            {dayChangePct !== null ? (
                                                <>
                                                    <div className="font-medium">{dayChangePct > 0 ? '+' : ''}{dayChangePct.toFixed(2)}%</div>
                                                    <div className="hidden @lg:block text-xs opacity-80">{amounts.signedMoney(dayChangeTWD ?? 0, 'TWD')}</div>
                                                </>
                                            ) : '-'}
                                        </td>
                                        <td className={`px-2 @lg:px-4 py-3 whitespace-nowrap text-sm text-right font-medium text-gray-900 dark:text-gray-200 tabular-nums ${COL.value}`}>
                                            {amounts.money(h.marketValueTWD, 'TWD')}
                                            {h.market !== 'TW' && (
                                                <div className="text-xs font-normal text-gray-500 dark:text-gray-400">{amounts.money(h.marketValue, currency)}</div>
                                            )}
                                        </td>
                                        <td className={`px-2 @lg:px-4 py-3 whitespace-nowrap text-sm text-right text-gray-700 dark:text-gray-300 tabular-nums ${COL.weight}`}>
                                            {formatPercent(h.weight * 100)}
                                        </td>
                                        <td className={`px-2 @lg:px-4 py-3 whitespace-nowrap text-sm text-right font-bold tabular-nums ${COL.pl} ${getColorClass(h.unrealizedPLTWD, colorMode)}`}>
                                            {amounts.signedMoney(h.unrealizedPLTWD, 'TWD')}
                                            {h.market !== 'TW' && Math.abs(h.fxPLTWD) >= 1 && (
                                                <div className="text-xs font-normal text-gray-500 dark:text-gray-400" title="未實現損益中因匯率變動的部分">
                                                    匯率 {amounts.signedMoney(h.fxPLTWD, 'TWD')}
                                                </div>
                                            )}
                                        </td>
                                        <td className="px-2 @lg:px-4 py-3 whitespace-nowrap text-right text-sm font-bold">
                                            <span className={`px-1.5 @lg:px-2 py-1 rounded ${getBgColorClass(h.unrealizedPLPercent, colorMode)} ${getColorClass(h.unrealizedPLPercent, colorMode)}`} title="原幣報酬率（不含匯率）">
                                                {h.unrealizedPLPercent >= 0 ? '+' : ''}{formatPercent(h.unrealizedPLPercent)}
                                            </span>
                                        </td>
                                    </tr>
                                    {isExpanded && (
                                        <tr>
                                            <td colSpan={9} className="px-0 py-0 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/30">
                                                <div className="p-3 @lg:p-5">
                                                    {bond ? (
                                                        <div className="max-w-xl">
                                                            {(() => {
                                                                const row = summarizeBonds([bond], [h], localISODate()).rows[0];
                                                                return row ? <BondCard row={row} /> : null;
                                                            })()}
                                                            <div className="text-xs text-gray-500 dark:text-gray-400 mt-2">債券沒有自動報價；現價請以面額的百分比輸入（例如 98.5），條件可在上方「債券」卡片修改。</div>
                                                        </div>
                                                    ) : loadingHistory ? <Skeleton className="h-96" /> : historyData && (stockData || analysisLoading) ? (
                                                        <Suspense fallback={<Skeleton className="h-96" />}>
                                                            <StockAnalysisCard analysis={stockData ?? null} market={h.market} priceHistory={historyData} holding={h} transactions={transactions} />
                                                        </Suspense>
                                                    ) : (
                                                        <div className="p-4 text-center text-gray-500 dark:text-gray-400">
                                                            {h.ticker} 的分析資料暫時無法取得
                                                        </div>
                                                    )}
                                                    {!bond && !loadingHistory && <StockShortReport holding={h} analysis={stockData} priceHistory={historyData} />}
                                                </div>
                                            </td>
                                        </tr>
                                    )}
                                </React.Fragment>
                            );
                        })}
                        {rows.length === 0 && (
                            <tr>
                                <td colSpan={9} className="px-6 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
                                    目前沒有持股。
                                </td>
                            </tr>
                        )}
                    </tbody>
                    {rows.length > 1 && (
                        <tfoot className={`${HEAD_BG} text-sm font-semibold`}>
                            <tr>
                                <td className={`${STICKY} ${HEAD_BG} pl-3 pr-2.5 @lg:pr-4 py-3 whitespace-nowrap text-gray-700 dark:text-gray-200`}>合計（{rows.length} 檔）</td>
                                <td className={COL.shares} />
                                <td className={COL.avgCost} />
                                <td className={COL.price} />
                                <td className={`px-2 @lg:px-4 py-3 text-right tabular-nums whitespace-nowrap ${totals.day !== null ? getColorClass(totals.day, colorMode) : 'text-gray-500 dark:text-gray-400'}`}>
                                    {totals.day !== null ? (
                                        <>
                                            <div>{totals.dayPct !== null ? `${totals.dayPct > 0 ? '+' : ''}${totals.dayPct.toFixed(2)}%` : ''}</div>
                                            <div className="hidden @lg:block text-xs font-normal">{amounts.signedMoney(totals.day, 'TWD')}</div>
                                        </>
                                    ) : '-'}
                                </td>
                                <td className={`px-2 @lg:px-4 py-3 text-right tabular-nums text-gray-900 dark:text-gray-100 ${COL.value}`}>{amounts.money(totals.mv, 'TWD')}</td>
                                <td className={`px-2 @lg:px-4 py-3 text-right tabular-nums text-gray-700 dark:text-gray-300 ${COL.weight}`}>{formatPercent(totals.weight * 100)}</td>
                                <td className={`px-2 @lg:px-4 py-3 text-right tabular-nums ${COL.pl} ${getColorClass(totals.pl, colorMode)}`}>
                                    {amounts.signedMoney(totals.pl, 'TWD')}
                                </td>
                                <td className={`px-2 @lg:px-4 py-3 text-right tabular-nums ${getColorClass(totals.pl, colorMode)}`}>
                                    {totals.plPct >= 0 ? '+' : ''}{formatPercent(totals.plPct)}
                                </td>
                            </tr>
                        </tfoot>
                    )}
                </table>
            </div>
        </Card>
    );
};
