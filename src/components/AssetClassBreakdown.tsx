import React, { useMemo } from 'react';
import type { PortfolioSummary } from '../types';
import { usePrivacy } from '../hooks/usePrivacy';
import { formatPercent } from '../utils/format';
import { ASSET_CLASS_COLORS, ASSET_CLASS_LABELS, computeAssetClasses } from '../utils/assetClasses';
import { getStockName, getUSAssetClass } from '../services/api';

/** Weights of cash per currency, TW/US/JP single stocks and ETFs, and bonds, against net worth
 *  (the first section of the overview's 配置概況 card). */
export const AssetClassBreakdown: React.FC<{ summary: PortfolioSummary; bondTickers?: ReadonlySet<string> }> = ({ summary, bondTickers }) => {
    const amounts = usePrivacy();
    const rows = useMemo(() => computeAssetClasses(
        summary.holdings,
        summary.cashByCurrency,
        { USD: summary.fxRateUSD, JPY: summary.fxRateJPY },
        (market, ticker) => bondTickers?.has(ticker)
            ? { isBond: true }
            : { name: getStockName(market, ticker), usClass: market === 'US' ? getUSAssetClass(ticker) : undefined },
    ), [summary, bondTickers]);

    return (
        <div>
            <div
                className="text-xs text-gray-500 dark:text-gray-400 mb-1.5"
                title="個別債券與債券 ETF 都算債券；台股代號 00 開頭為 ETF、結尾 B 為債券 ETF；美股依 Nasdaq 的分類判斷，尚未查到的以常見 ETF 名單與名稱推斷"
            >
                資產類別（佔總淨值，含現金）
            </div>
            {rows.length === 0 ? <div className="text-sm text-gray-500 dark:text-gray-400">尚無資料</div> : (
                <>
                    <div className="w-full h-3 rounded-full overflow-hidden flex bg-gray-100 dark:bg-gray-700" role="img" aria-label="資產類別權重">
                        {rows.map(r => (
                            <div
                                key={r.cls}
                                style={{ width: `${r.weight * 100}%`, backgroundColor: ASSET_CLASS_COLORS[r.cls] }}
                                title={`${ASSET_CLASS_LABELS[r.cls]} ${formatPercent(r.weight * 100)}`}
                            />
                        ))}
                    </div>
                    <div className="mt-2 space-y-1">
                        {rows.map(r => (
                            <div key={r.cls} className="flex items-center gap-2 text-xs min-w-0">
                                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: ASSET_CLASS_COLORS[r.cls] }} />
                                <span className="text-gray-700 dark:text-gray-200 shrink-0">{ASSET_CLASS_LABELS[r.cls]}</span>
                                <span className="text-gray-500 dark:text-gray-400 truncate" title={r.tickers.join('、')}>{r.tickers.join('、')}</span>
                                <span className="flex-1" />
                                <span className="text-gray-500 dark:text-gray-400 tabular-nums shrink-0">{amounts.money(r.valueTWD, 'TWD')}</span>
                                <span className="w-12 text-right font-medium tabular-nums text-gray-800 dark:text-gray-100 shrink-0">{formatPercent(r.weight * 100)}</span>
                            </div>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
};
