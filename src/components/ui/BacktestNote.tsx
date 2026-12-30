import React from 'react';
import type { RiskMetrics } from '../../hooks/useRiskMetrics';

/** Footnotes for anything computed from the current-weights backtest. */
export const BacktestNote: React.FC<{ metrics: RiskMetrics }> = ({ metrics }) => (
    <div className="text-[11px] text-gray-500 dark:text-gray-400 space-y-0.5">
        <div>* 以目前持股權重回推（每日再平衡），台幣計價，非實際歷史績效；不含現金。</div>
        {!metrics.fxApplied && <div className="text-amber-500/80">* 部分歷史匯率暫時取不到，外幣部位暫以原幣報酬計算。</div>}
        {metrics.proxied.length > 0 && (
            <div className="text-amber-500/80">* {metrics.proxied.map(p => `${p.ticker} 以${p.index === '^N225' ? '日經 225 ' : p.index}指數`).join('、')}代替計算（暫時取不到 ETF 本身的歷史價格）。</div>
        )}
        {metrics.lateStart.length > 0 && (
            <div>* {metrics.lateStart.map(l => `${l.ticker} 自 ${l.from}`).join('、')} 起才有交易資料，之前的期間以其他持股按比例計算。</div>
        )}
        {metrics.excluded.length > 0 && (
            <div className="text-amber-500/80">* {metrics.excluded.join('、')} 暫時取不到歷史價格，未計入（稍後會自動重試）。</div>
        )}
    </div>
);
