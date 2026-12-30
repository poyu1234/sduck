import React from 'react';
import type { PortfolioSummary, Transaction } from '../../types';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { Segmented } from '../ui/Segmented';
import { ProjectionPanel } from './ProjectionPanel';
import { RebalancePanel } from './RebalancePanel';
import { StressPanel } from './StressPanel';

type Tab = 'rebalance' | 'stress' | 'projection';
const TABS: { value: Tab; label: string; about: string }[] = [
    { value: 'rebalance', label: '再平衡', about: '設定每檔的目標比重，算出要買賣幾股才會回到目標。' },
    { value: 'stress', label: '壓力測試', about: '用現在的持股重演過去的大跌，先知道自己撐不撐得住。' },
    { value: 'projection', label: '長期試算', about: '每月固定投入，很多年後可能落在什麼範圍。' },
];

/** 策略工具: questions about the future, answered from the current portfolio. */
export const StrategyPage: React.FC<{
    summary: PortfolioSummary;
    transactions: Transaction[];
    riskFree: number;
    bondTickers: ReadonlySet<string>;
}> = ({ summary, transactions, riskFree, bondTickers }) => {
    const [stored, setTab] = useLocalStorage<Tab>('sduck_strategy_tab', 'rebalance');
    const tab = TABS.find(t => t.value === stored) ?? TABS[0];
    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Segmented label="工具" size="md" value={tab.value} onChange={setTab} options={TABS} />
                <p className="text-sm text-gray-600 dark:text-gray-300">{tab.about}</p>
            </div>
            {tab.value === 'rebalance' && <RebalancePanel summary={summary} bondTickers={bondTickers} />}
            {tab.value === 'stress' && <StressPanel summary={summary} transactions={transactions} riskFree={riskFree} bondTickers={bondTickers} />}
            {tab.value === 'projection' && <ProjectionPanel summary={summary} />}
        </div>
    );
};
