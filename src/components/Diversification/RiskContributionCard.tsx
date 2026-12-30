import React from 'react';
import type { RiskContribution } from '../../utils/riskContribution';
import { formatPercent } from '../../utils/format';
import { INVEST, OTHER } from '../../utils/palette';

const pct = (v: number) => formatPercent(v * 100);
const MAX_ROWS = 10;

/** Each holding's share of the money next to its share of the ups and downs. */
export const RiskContributionCard: React.FC<{ contribution: RiskContribution | null; loading: boolean }> = ({ contribution, loading }) => {
    if (!contribution) return <p className="text-sm text-gray-500 dark:text-gray-400 py-8 text-center">{loading ? '歷史股價讀取中…' : '至少要兩檔有 20 週以上歷史股價的持股'}</p>;
    const rows = contribution.rows.slice(0, MAX_ROWS);
    const max = Math.max(...rows.flatMap(r => [r.weight, r.share]), 0.01);
    const heavy = contribution.rows[0];
    const bar = (v: number, color: string) => <span className="block h-[7px] rounded-r" style={{ width: `${Math.max(0, v / max) * 100}%`, minWidth: 2, backgroundColor: color }} />;
    return (
        <div>
            <p className="text-sm text-gray-700 dark:text-gray-200">
                <b>{heavy.ticker}</b> 占資金 {pct(heavy.weight)}，卻{heavy.share > heavy.weight ? '貢獻了' : '只貢獻'} <b className="tabular-nums">{pct(heavy.share)}</b> 的波動。
                分散讓整體波動降為個別平均的 <b className="tabular-nums">{pct(1 / contribution.diversification)}</b>。
            </p>
            <div className="flex gap-4 text-xs text-gray-600 dark:text-gray-300 mt-3 mb-2">
                <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm" style={{ backgroundColor: INVEST }} />波動占比</span>
                <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm" style={{ backgroundColor: OTHER }} />資金占比</span>
            </div>
            <ul className="space-y-1.5">
                {rows.map(r => (
                    <li key={r.ticker} className="grid grid-cols-[4.5rem_1fr_7rem] items-center gap-3 text-sm">
                        <span className="font-medium truncate">{r.ticker}</span>
                        <span className="space-y-0.5">{bar(r.share, INVEST)}{bar(r.weight, OTHER)}</span>
                        <span className="text-right tabular-nums text-xs"><b className="text-sm font-semibold">{pct(r.share)}</b> <span className="text-gray-500 dark:text-gray-400">/ {pct(r.weight)}</span></span>
                    </li>
                ))}
            </ul>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-3">以週報酬（台幣）的共變異數計算，組合年化波動 {pct(contribution.vol)}。負值代表它抵銷了其他持股的波動。{contribution.rows.length > MAX_ROWS && `只列前 ${MAX_ROWS} 檔。`}</p>
        </div>
    );
};
