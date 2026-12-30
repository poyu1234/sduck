import React, { useMemo } from 'react';
import type { Market, PortfolioSummary } from '../types';
import { REGIME_LABEL, type RegimeState } from '../types/strategy';
import { useSetting } from '../services/dataStore';
import { useMarketRegime } from '../hooks/useMarketRegime';
import { sleeveExposure } from '../utils/marketRegime';
import { formatPercent } from '../utils/format';
import { Card } from './ui/Card';

const MARKET_LABEL: Record<Market, string> = { TW: '台股', US: '美股', JP: '日股' };
const TONE: Record<RegimeState, string> = {
    bull: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
    range: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200',
    correction: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
    bear: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
};

/** 市場狀態: each market's index trend, and the suggested stock share of that sleeve vs the actual one. */
export const MarketRegimeCard: React.FC<{ summary: PortfolioSummary; bondTickers: ReadonlySet<string> }> = ({ summary, bondTickers }) => {
    const { regime: fresh, loading } = useMarketRegime();
    const [stored] = useSetting('market_regime');
    const regime = { ...stored, ...fresh };
    const sleeves = useMemo(() => sleeveExposure(summary.holdings, {
        TWD: summary.cashByCurrency.TWD,
        USD: summary.cashByCurrency.USD * summary.fxRateUSD,
        JPY: summary.cashByCurrency.JPY * summary.fxRateJPY,
    }, bondTickers), [summary, bondTickers]);
    // Markets the user is in, else all three
    const held = (['TW', 'US', 'JP'] as Market[]).filter(m => sleeves[m].equityTWD > 0 || sleeves[m].cashTWD > 0);
    const markets = held.length > 0 ? held : (['TW', 'US', 'JP'] as Market[]);

    return (
        <Card title="市場狀態">
            <div className="grid grid-cols-1 sm:grid-cols-3 xl:grid-cols-1 2xl:grid-cols-3 gap-3">
                {markets.map(m => {
                    const r = regime[m];
                    const s = sleeves[m];
                    const over = r && s.equityShare !== null && s.equityShare > r.ceiling + 1e-9;
                    return (
                        <div key={m} className="rounded-lg bg-gray-50 dark:bg-gray-700/40 p-3 space-y-1.5">
                            <div className="flex items-center gap-2">
                                <span className="text-sm font-medium text-gray-700 dark:text-gray-200">{MARKET_LABEL[m]}</span>
                                {r ? <span className={`text-[11px] px-1.5 py-0.5 rounded font-medium ${TONE[r.state]}`}>{REGIME_LABEL[r.state]}</span>
                                    : <span className="text-[11px] text-gray-500 dark:text-gray-400">{loading ? '讀取中…' : '沒有資料'}</span>}
                                {r && <span className="ml-auto text-[11px] text-gray-500 dark:text-gray-400">{r.symbol} {r.date}</span>}
                            </div>
                            {r && (
                                <div className="text-xs text-gray-500 dark:text-gray-400 tabular-nums space-x-2">
                                    <span>{r.close >= r.ma200 ? '站上' : '跌破'} 200 日線 {formatPercent((r.close / r.ma200 - 1) * 100)}</span>
                                    <span>距一年高點 {formatPercent(r.drawdown * 100)}</span>
                                </div>
                            )}
                            {r && (
                                <div className={`text-xs tabular-nums ${over ? 'text-amber-700 dark:text-amber-300 font-medium' : 'text-gray-600 dark:text-gray-300'}`}>
                                    建議股票水位上限 {formatPercent(r.ceiling * 100)}
                                    {s.equityShare !== null && <>，目前 {formatPercent(s.equityShare * 100)}</>}
                                    {over && '，高於建議'}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
            <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-3">
                * 依大盤指數：收盤與 50／200 日均線、200 日線斜率、距 52 週高點的跌幅，分成多頭／盤整／修正／空頭。股票水位 = 該市場持股 ÷（持股 + 該幣別現金），債券不計。是部位姿態的參考，不是買賣訊號。
            </div>
        </Card>
    );
};
