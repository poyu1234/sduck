import React from 'react';
import type { Holding, Market, StockAnalysis, Transaction } from '../../types';
import type { Series } from '../../utils/riskMetrics';
import { Skeleton } from '../ui/Skeleton';
import { benchmarkLabel } from '../../utils/benchmarks';
import { StockChart } from './StockChart';
import { CATEGORY_LABELS } from '../../utils/sectors';
import { PEBandChart } from './PEBandChart';
import { MARKET_BENCHMARK } from '../../hooks/useStockAnalysis';
import { useTheme } from '../../hooks/useTheme';
import { getColorClass, localISODate } from '../../utils/format';
import { useCollection } from '../../services/dataStore';
import { openThesisFor } from '../../utils/theses';
import { REVIEW_VERDICT_LABEL, THESIS_KIND_LABEL, THESIS_STATUS_LABEL } from '../../types/strategy';
import { openThesis } from '../Theses/thesisBus';

interface StockAnalysisCardProps {
    /** null while it loads: the chart doesn't wait for it */
    analysis: StockAnalysis | null;
    market: Market;
    priceHistory: Series;
    holding: Holding;
    /** in today's shares, for the chart's buy / sell markers */
    transactions: Transaction[];
}

type Tone = 'gainLoss' | 'higherBetter' | 'none';

const MetricRow = ({ label, value, format = 'number', tone = 'none', threshold = 0, hint }: {
    label: string;
    value: number | null;
    format?: 'number' | 'percent';
    tone?: Tone;
    threshold?: number;
    hint?: string;
}) => {
    const { colorMode } = useTheme();
    if (value === null || value === undefined || !Number.isFinite(value)) {
        return (
            <div className="flex justify-between items-center py-1 border-b border-gray-200/80 dark:border-gray-700/70 last:border-0 text-sm">
                <span className="text-gray-500 dark:text-gray-400" title={hint}>{label}</span>
                <span className="text-gray-500 dark:text-gray-400">N/A</span>
            </div>
        );
    }

    const displayValue = format === 'percent' ? `${(value * 100).toFixed(2)}%` : value.toFixed(2);
    // Returns follow the red-up/green-up setting; quality metrics (ROE…) stay neutral-positive
    const colorClass = tone === 'gainLoss'
        ? getColorClass(value - threshold, colorMode)
        : tone === 'higherBetter' && value > threshold ? 'text-blue-600 dark:text-blue-400' : 'text-gray-900 dark:text-gray-100';

    return (
        <div className="flex justify-between items-center py-1 border-b border-gray-200/80 dark:border-gray-700/70 last:border-0">
            <span className="text-sm text-gray-500 dark:text-gray-400" title={hint}>{label}</span>
            <span className={`text-sm font-medium tabular-nums ${colorClass}`}>{displayValue}</span>
        </div>
    );
};

const NO_EPS: StockAnalysis['epsHistory'] = [];

export const StockAnalysisCard: React.FC<StockAnalysisCardProps> = ({ analysis, market, priceHistory, holding, transactions }) => {
    const sectorLabel = analysis?.sector && analysis.sector !== 'Unknown' ? CATEGORY_LABELS[analysis.sector] ?? analysis.sector : null;

    return (
        <div className="space-y-5">
            {(sectorLabel || analysis?.industry) && <p className="text-xs text-gray-500 dark:text-gray-400">{[sectorLabel, analysis?.industry].filter(Boolean).join('・')}</p>}
            <ThesisSummary market={market} ticker={holding.ticker} />
            <StockChart series={priceHistory} holding={holding} transactions={transactions} epsHistory={analysis?.epsHistory ?? NO_EPS} />
            {analysis ? <Metrics analysis={analysis} market={market} priceHistory={priceHistory} holding={holding} /> : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-6" aria-busy="true">
                    {[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-32" />)}
                </div>
            )}
        </div>
    );
};

const Metrics: React.FC<{ analysis: StockAnalysis; market: Market; priceHistory: Series; holding: Holding }> = ({ analysis, market, priceHistory, holding }) => {
    const isFund = analysis.industry === 'ETF';
    const bench = benchmarkLabel(MARKET_BENCHMARK[market]);
    const peg = analysis.peTrailing && analysis.epsGrowth && analysis.epsGrowth > 0
        ? analysis.peTrailing / (analysis.epsGrowth * 100)
        : null;

    return (
        <>
            {isFund ? (
                <div className="text-xs text-gray-500 dark:text-gray-400">ETF 沒有公司基本面（本益比、EPS、ROE），只顯示線圖、持有績效與風險指標。</div>
            ) : analysis.error && (
                <div className="p-2 mb-2 bg-amber-50 dark:bg-amber-900/20 border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-400 rounded text-xs">
                    基本面資料暫時取不到（幾分鐘後會自動重試），評價與基本面指標顯示為 N/A；線圖、持有績效與風險指標不受影響。
                </div>
            )}

            <div className={`grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5 ${isFund ? '' : 'xl:grid-cols-4'}`}>
                {!isFund && (
                <div className="space-y-1">
                    <h5 className="text-[13px] font-semibold text-gray-900 dark:text-white mb-1.5">評價</h5>
                    <MetricRow label="P/E（近四季）" value={analysis.peTrailing} />
                    <MetricRow label="P/E（預估）" value={analysis.peForward} />
                    <MetricRow label="P/B" value={analysis.bookValue && holding.currentPrice > 0 ? holding.currentPrice / analysis.bookValue : null} />
                    <MetricRow label="PEG" value={peg} hint="P/E ÷ 近一季 EPS 年增率（%），僅在成長為正時計算" />
                </div>
                )}

                <div className="space-y-1">
                    <h5 className="text-[13px] font-semibold text-gray-900 dark:text-white mb-1.5">持有績效</h5>
                    <MetricRow label="持有總報酬（含股利）" value={analysis.totalReturn} format="percent" tone="gainLoss"
                        hint="（賣出收入 + 股利 + 目前市值）÷ 買入成本 − 1，台幣計" />
                    <MetricRow label="年化報酬（XIRR）" value={analysis.xirr} format="percent" tone="gainLoss"
                        hint="依此檔每筆買賣與股利的日期計算；持有未滿 90 天不計" />
                    <MetricRow label="成本殖利率" value={analysis.yieldOnCost} format="percent" />
                </div>

                <div className="space-y-1">
                    <h5 className="text-[13px] font-semibold text-gray-900 dark:text-white mb-1.5">風險（近 1 年，對{bench}）</h5>
                    <MetricRow label={analysis.betaSource === 'yahoo' ? 'Beta（Yahoo）' : 'Beta'} value={analysis.beta}
                        hint={`以近一年日報酬對${bench} 迴歸計算`} />
                    <MetricRow label="Alpha（年化）" value={analysis.alpha} format="percent" tone="gainLoss"
                        hint="Jensen's Alpha：超額報酬迴歸的截距，年化" />
                    <MetricRow label="Sharpe" value={analysis.sharpe} tone="higherBetter" threshold={1} />
                    <MetricRow label="年化波動" value={analysis.annVol} format="percent" />
                </div>

                {!isFund && (
                <div className="space-y-1">
                    <h5 className="text-[13px] font-semibold text-gray-900 dark:text-white mb-1.5">基本面</h5>
                    <MetricRow label="ROE" value={analysis.roe} format="percent" tone="higherBetter" threshold={0.1} />
                    <MetricRow label={analysis.trailingEps != null ? 'EPS（近四季）' : 'EPS（預估）'} value={analysis.trailingEps ?? analysis.forwardEps ?? null} />
                    <MetricRow label="EPS 年增率（近一季）" value={analysis.epsGrowth} format="percent" tone="gainLoss" />
                    <MetricRow label="殖利率" value={analysis.dividendYield} format="percent" />
                </div>
                )}
            </div>

            {!isFund && (
                <div>
                    <h5 className="text-[13px] font-semibold text-gray-900 dark:text-white mb-1.5">本益比河流圖</h5>
                    <PEBandChart data={priceHistory} epsHistory={analysis.epsHistory} trailingEps={analysis.trailingEps ?? analysis.forwardEps} />
                </div>
            )}
        </>
    );
};

/** The open thesis of this holding, or a prompt to write one. */
const ThesisSummary: React.FC<{ market: Market; ticker: string }> = ({ market, ticker }) => {
    const [theses] = useCollection('theses');
    const thesis = openThesisFor(theses, market, ticker);
    if (!thesis) {
        return (
            <button onClick={() => openThesis({ action: 'new', market, ticker })}
                className="w-full text-left text-xs px-3 py-2 rounded-md border border-dashed border-gray-300 dark:border-gray-600 text-gray-500 hover:border-blue-400 hover:text-blue-600">
                還沒有投資論點：寫下為什麼持有、什麼情況代表看錯 →
            </button>
        );
    }
    const last = thesis.reviews[thesis.reviews.length - 1];
    const due = thesis.nextReview !== undefined && thesis.nextReview <= localISODate();
    return (
        <div className="text-xs rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-gray-500 dark:text-gray-400">
                <span className="font-medium text-gray-700 dark:text-gray-200">投資論點</span>
                <span>{THESIS_KIND_LABEL[thesis.kind]} · {THESIS_STATUS_LABEL[thesis.status]}</span>
                {last && <span>上次檢討 {last.date}：{REVIEW_VERDICT_LABEL[last.verdict]}</span>}
                {thesis.nextReview && <span className={due ? 'text-amber-600 dark:text-amber-400 font-medium' : ''}>{due ? '該檢討了' : `下次 ${thesis.nextReview}`}</span>}
                <button className="ml-auto text-blue-600 dark:text-blue-400 hover:underline" onClick={() => openThesis({ action: due ? 'review' : 'edit', id: thesis.id })}>{due ? '檢討' : '編輯'}</button>
            </div>
            <div className="text-gray-700 dark:text-gray-200 whitespace-pre-wrap privacy-blur">{thesis.statement}</div>
            <div className="text-gray-500 dark:text-gray-400 whitespace-pre-wrap"><span className="text-red-600 dark:text-red-400">看錯的條件：</span>{thesis.invalidation}</div>
        </div>
    );
};
