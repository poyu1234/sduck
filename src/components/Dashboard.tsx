import React, { useMemo } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { PortfolioSummary, Transaction } from '../types';
import { formatPercent } from '../utils/format';
import { SERIES } from '../utils/palette';
import { usePrivacy } from '../hooks/usePrivacy';
import { AssetClassBreakdown } from './AssetClassBreakdown';
import { HoldingsDonut } from './HoldingsDonut';
import { NetWorthHero } from './Overview/NetWorthHero';
import { Card } from './ui/Card';

interface DashboardProps {
    summary: PortfolioSummary;
    /** in today's shares */
    transactions?: Transaction[];
    prevClose: Record<string, number>;
    onUpdateCash?: (currency: 'TWD' | 'USD' | 'JPY', value: number) => void;
    /** Opens the data-repair tools (settings view) */
    onOpenRepair?: () => void;
    /** True when cash comes from 生活記帳 cash + bank accounts */
    hasLedgerCash?: boolean;
    /** Switches to 生活記帳 → 帳戶 */
    onOpenLedgerAccounts?: () => void;
    /** Individual bonds: counted in totals, kept out of quote-based analyses */
    bondTickers?: ReadonlySet<string>;
    /** The holdings table, placed between the curve and the allocation */
    children?: React.ReactNode;
}
const NO_BONDS: ReadonlySet<string> = new Set();
const CURRENCY_COLORS = { TWD: SERIES[0], USD: SERIES[2], JPY: SERIES[3] } as const;

/** 資產總覽: net worth and its history, the holdings (children), then how it is spread. */
export const Dashboard: React.FC<DashboardProps> = ({ summary, transactions = [], prevClose, onUpdateCash, onOpenRepair, hasLedgerCash = false, onOpenLedgerAccounts, bondTickers = NO_BONDS, children }) => {
    const amounts = usePrivacy();
    const { currencyExposure, concentration, holdings } = summary;
    const marketHoldings = useMemo(() => holdings.filter(h => !bondTickers.has(h.ticker)), [holdings, bondTickers]);
    const exposureTotal = currencyExposure.TWD + currencyExposure.USD + currencyExposure.JPY;
    const currencies = (['TWD', 'USD', 'JPY'] as const).filter(c => currencyExposure[c] > 0);

    return (
        <div className="space-y-6">
            {summary.fxSuspectCount > 0 && (
                <div className="flex items-start gap-2 p-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 text-sm text-amber-900 dark:text-amber-200">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                    <div className="flex-1">
                        有 {summary.fxSuspectCount} 筆外幣交易的匯率不合理（例如被填成 1），目前暫以今日匯率計算成本。
                        {onOpenRepair && <button onClick={onOpenRepair} className="ml-1 underline font-medium">前往資料修復</button>}
                    </div>
                </div>
            )}

            <NetWorthHero
                summary={summary} transactions={transactions} prevClose={prevClose} bondTickers={bondTickers}
                onUpdateCash={onUpdateCash} hasLedgerCash={hasLedgerCash} onOpenLedgerAccounts={onOpenLedgerAccounts}
            />

            {children}

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <Card title="資產配置">
                    <HoldingsDonut holdings={holdings} cashTWD={summary.totalCashInTWD} quotedHoldings={marketHoldings} />
                </Card>

                <Card title="配置概況">
                    <div className="space-y-6">
                        <AssetClassBreakdown summary={summary} bondTickers={bondTickers} />
                        <div>
                            <div className="text-xs text-gray-500 dark:text-gray-400 mb-1.5">幣別（含現金）</div>
                            {exposureTotal > 0 ? (
                                <>
                                    <div className="w-full h-2.5 flex gap-0.5">
                                        {currencies.map(c => (
                                            <div key={c} className="first:rounded-l-full last:rounded-r-full" style={{ width: `${(currencyExposure[c] / exposureTotal) * 100}%`, backgroundColor: CURRENCY_COLORS[c] }} />
                                        ))}
                                    </div>
                                    <div className="flex flex-wrap gap-x-5 gap-y-1 mt-2 text-xs">
                                        {currencies.map(c => (
                                            <span key={c} className="flex items-center gap-1.5 tabular-nums">
                                                <span className="w-2 h-2 rounded-sm" style={{ backgroundColor: CURRENCY_COLORS[c] }} />
                                                {c} <b className="font-semibold">{formatPercent((currencyExposure[c] / exposureTotal) * 100)}</b>
                                                <span className="text-gray-500 dark:text-gray-400">{amounts.money(currencyExposure[c], 'TWD')}</span>
                                            </span>
                                        ))}
                                    </div>
                                </>
                            ) : <div className="text-sm text-gray-500">尚無資料</div>}
                        </div>
                        <dl className="grid grid-cols-3 gap-4 pt-4 border-t border-gray-200/80 dark:border-gray-700/70">
                            {[
                                { label: '最大持股', value: formatPercent(concentration.top1 * 100) },
                                { label: '前五大合計', value: formatPercent(concentration.top5 * 100) },
                                { label: '有效分散檔數', value: concentration.effectiveN.toFixed(1), hint: '1 ÷ Σ權重²：權重越集中，數字越接近 1' },
                            ].map(s => (
                                <div key={s.label} title={s.hint}>
                                    <dt className="text-xs text-gray-500 dark:text-gray-400">{s.label}</dt>
                                    <dd className="text-lg font-semibold tabular-nums">{s.value}</dd>
                                </div>
                            ))}
                        </dl>
                    </div>
                </Card>
            </div>
        </div>
    );
};
