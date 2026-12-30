import React from 'react';
import type { CorrelationResult } from '../../utils/correlation';
import { RED, SERIES, wash } from '../../utils/palette';

/** Red = moves together (less diversification), blue = moves apart; fades to nothing at zero. */
const cellColor = (v: number) => wash(v >= 0 ? RED : SERIES[0], Math.round(5 + 65 * Math.abs(v)));

const PairList: React.FC<{ title: string; hint: string; pairs: CorrelationResult['pairs'] }> = ({ title, hint, pairs }) => (
    <div>
        <div className="text-sm font-medium text-gray-700 dark:text-gray-200">{title}</div>
        <div className="text-[11px] text-gray-500 dark:text-gray-400 mb-2">{hint}</div>
        <ul className="space-y-1.5">
            {pairs.map(p => (
                <li key={`${p.a}|${p.b}`} className="flex items-center gap-2 text-sm">
                    <span className="font-medium text-gray-800 dark:text-gray-100">{p.a}</span>
                    <span className="text-gray-500 dark:text-gray-400">與</span>
                    <span className="font-medium text-gray-800 dark:text-gray-100">{p.b}</span>
                    <span className="ml-auto tabular-nums rounded px-1.5 py-0.5 text-xs font-semibold text-gray-900 dark:text-white" style={{ backgroundColor: cellColor(p.value) }}>
                        {p.value.toFixed(2)}
                    </span>
                </li>
            ))}
            {pairs.length === 0 && <li className="text-sm text-gray-500 dark:text-gray-400">資料不足</li>}
        </ul>
    </div>
);

/** Most / least correlated pairs and a lower-triangle heat map. */
export const CorrelationCard: React.FC<{ correlation: CorrelationResult | null; loading: boolean }> = ({ correlation, loading }) => {
    if (!correlation || correlation.tickers.length < 2) {
        return <div className="text-sm text-gray-500 dark:text-gray-400 py-8 text-center">{loading ? '歷史價格載入中…' : '至少要兩檔有歷史價格的持股才能計算相關性'}</div>;
    }
    const { tickers, matrix, pairs } = correlation;
    const top = pairs.slice(0, 3);
    const bottom = pairs.slice(-Math.min(3, pairs.length)).reverse();
    const n = tickers.length;

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <PairList title="最同向" hint="一起漲跌，分散效果有限" pairs={top} />
                <PairList title="最不同向" hint="走勢最不相關，分散效果較好" pairs={bottom} />
            </div>

            <div className="overflow-x-auto">
                <div
                    className="grid gap-0.5 text-[10px] tabular-nums min-w-max"
                    style={{ gridTemplateColumns: `4rem repeat(${n - 1}, minmax(2.25rem, 1fr))` }}
                    role="table"
                    aria-label="相關係數矩陣"
                >
                    {tickers.slice(1).map((rowTicker, r) => (
                        <React.Fragment key={rowTicker}>
                            <div className="pr-1 text-right font-medium text-gray-600 dark:text-gray-300 truncate self-center" role="rowheader">{rowTicker}</div>
                            {tickers.slice(0, n - 1).map((colTicker, c) => {
                                const v = c <= r ? matrix[r + 1][c] : undefined;
                                if (v === undefined) return <div key={colTicker} />;
                                return (
                                    <div
                                        key={colTicker}
                                        role="cell"
                                        title={`${rowTicker} 與 ${colTicker}：${v === null ? '資料不足' : v.toFixed(2)}`}
                                        className="h-7 flex items-center justify-center rounded-sm text-gray-900 dark:text-white"
                                        style={{ backgroundColor: v === null ? 'transparent' : cellColor(v) }}
                                    >
                                        {v === null ? '—' : v.toFixed(2)}
                                    </div>
                                );
                            })}
                        </React.Fragment>
                    ))}
                    <div />
                    {tickers.slice(0, n - 1).map(t => (
                        <div key={t} className="text-center font-medium text-gray-600 dark:text-gray-300 truncate pt-1" role="columnheader">{t}</div>
                    ))}
                </div>
            </div>
            <div className="text-[11px] text-gray-500 dark:text-gray-400">
                * 以週報酬（台幣計價）計算，避開台、美、日收盤時差；需至少 20 週重疊資料。1 為完全同向、0 為不相關、−1 為完全反向。僅列權重前 {n} 檔。
            </div>
        </div>
    );
};
