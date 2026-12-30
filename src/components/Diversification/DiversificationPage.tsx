import React, { useMemo, useState } from 'react';
import type { PortfolioSummary, Transaction } from '../../types';
import { Card } from '../ui/Card';
import { ProgressBar } from '../ui/ProgressBar';
import { BenchmarkControls } from '../ui/BenchmarkControls';
import { useRiskMetrics } from '../../hooks/useRiskMetrics';
import { useStockAnalysis } from '../../hooks/useStockAnalysis';
import { benchmarkLabel, periodLabel as periodLabelOf } from '../../utils/benchmarks';
import { SectorAllocation } from '../Analysis/SectorAllocation';
import { AllocationSankey } from './AllocationSankey';
import { RevenueGeography } from './RevenueGeography';
import { RiskAnalysis } from './RiskAnalysis';
import { RiskContributionCard } from './RiskContributionCard';
import { CorrelationCard } from './CorrelationCard';

const NO_BONDS: ReadonlySet<string> = new Set();

/** 分散與風險: where the money sits (sectors, revenue regions) and how it moves. */
export const DiversificationPage: React.FC<{
    summary: PortfolioSummary;
    transactions: Transaction[];
    riskFree: number;
    bondTickers?: ReadonlySet<string>;
}> = ({ summary, transactions, riskFree, bondTickers = NO_BONDS }) => {
    const fx = useMemo(() => ({ USD: summary.fxRateUSD, JPY: summary.fxRateJPY }), [summary.fxRateUSD, summary.fxRateJPY]);
    const marketHoldings = useMemo(() => summary.holdings.filter(h => !bondTickers.has(h.ticker)), [summary.holdings, bondTickers]);
    const marketTrades = useMemo(() => transactions.filter(t => !bondTickers.has(t.ticker)), [transactions, bondTickers]);
    const [benchmark, setBenchmark] = useState('^GSPC');
    const [period, setPeriod] = useState('1y');

    const metrics = useRiskMetrics(marketHoldings, benchmark, period, { riskFree });
    const { analysis, loading: analysisLoading, progress } = useStockAnalysis(marketHoldings, marketTrades, fx, { riskFree });
    const cashRows = useMemo(() => (['TWD', 'USD', 'JPY'] as const).map(c => ({
        currency: c,
        valueTWD: summary.cashByCurrency[c] * (c === 'USD' ? summary.fxRateUSD : c === 'JPY' ? summary.fxRateJPY : 1),
    })), [summary.cashByCurrency, summary.fxRateUSD, summary.fxRateJPY]);

    const analysisPending = analysisLoading && Object.keys(analysis).length === 0;
    const analysisProgress = (
        <div className="flex items-center justify-center h-[240px]">
            {progress.total > 0 ? (
                <ProgressBar done={progress.done} total={progress.total} label={`正在讀取產業資料${progress.current ? ` ${progress.current}` : ''}（${progress.done}/${progress.total}）…`} />
            ) : <span className="text-gray-500 dark:text-gray-400">載入中…</span>}
        </div>
    );

    return (
        <div className="space-y-6">
            <Card title="產業分布（投資組合 → 產業 → 細產業 → 持股）">
                {analysisPending ? analysisProgress : (
                    <>
                        <AllocationSankey holdings={summary.holdings} analysis={analysis} bondTickers={bondTickers} cashByCurrencyTWD={cashRows} />
                        <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-2">* 依台幣市值。ETF 依成分產業拆開（約略權重），經「ETF 成分」流回該 ETF；細產業名稱沿用 Yahoo 的 industry 分類。</div>
                    </>
                )}
            </Card>

            <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-6 items-start">
                <Card title="營收地區分布">
                    <RevenueGeography holdings={marketHoldings} />
                </Card>
                <Card title="相關性">
                    <CorrelationCard correlation={metrics.correlation} loading={metrics.loading} />
                </Card>
            </div>

            <Card
                title={`風險分析（${periodLabelOf(period)}，對 ${benchmarkLabel(benchmark)}）`}
                action={<BenchmarkControls benchmark={benchmark} period={period} onBenchmark={setBenchmark} onPeriod={setPeriod} />}
            >
                <RiskAnalysis metrics={metrics} holdings={summary.holdings} benchLabel={benchmarkLabel(benchmark)} riskFree={riskFree} />
            </Card>

            <Card title="風險貢獻">
                <RiskContributionCard contribution={metrics.contribution} loading={metrics.loading} />
            </Card>

            <Card title="產業配置與變化" className="min-h-[380px]">
                {analysisPending ? analysisProgress : (
                    <SectorAllocation holdings={marketHoldings} analysis={analysis} fxRateUSD={summary.fxRateUSD} fxRateJPY={summary.fxRateJPY} transactions={marketTrades} />
                )}
            </Card>
        </div>
    );
};
