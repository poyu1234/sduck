import React from 'react';
import { Card } from './ui/Card';
import type { Transaction } from '../types';
import { useWhatIfAnalysis } from '../hooks/useWhatIfAnalysis';
import { formatCurrency } from '../utils/format';
import { TrendingUp, AlertCircle, ChevronDown, ChevronUp } from 'lucide-react';
import { WhatIfDetailChart } from './WhatIfDetailChart';
import { usePrivacy } from '../hooks/usePrivacy';

interface WhatIfCardProps {
    transactions: Transaction[];
    fxRateUSD: number;
    exchangeRateJPY?: number; // Optional until standardized
}

export const WhatIfCard: React.FC<WhatIfCardProps> = ({ transactions, fxRateUSD, exchangeRateJPY = 0.21 }) => { // Default JPY FX
    const amounts = usePrivacy();
    const { totalMissedGainTWD, details, loading } = useWhatIfAnalysis(transactions, fxRateUSD, exchangeRateJPY);
    const [expandedList, setExpandedList] = React.useState(false);
    const [expandedItemId, setExpandedItemId] = React.useState<string | null>(null);

    if (loading) {
        return (
            <Card title="如果沒賣出（Paper Hands 模擬）">
                <div className="flex items-center justify-center h-48 text-gray-500 dark:text-gray-400 animate-pulse">
                    計算中…
                </div>
            </Card>
        );
    }

    if (details.length === 0) {
        return (
            <Card title="如果沒賣出（Paper Hands 模擬）">
                <div className="flex items-center justify-center h-48 text-gray-500 dark:text-gray-400">
                    尚無賣出紀錄可分析。
                </div>
            </Card>
        );
    }

    const isRegret = totalMissedGainTWD > 0;
    const absGain = Math.abs(totalMissedGainTWD);

    // Filter items to display: Default 5
    const displayItems = expandedList ? details : details.slice(0, 5);
    const hasMore = details.length > 5;

    const toggleItem = (id: string) => {
        if (expandedItemId === id) setExpandedItemId(null);
        else setExpandedItemId(id);
    };

    return (
        <Card title="如果沒賣出（Paper Hands 模擬）">
            <div className="space-y-6">
                <div className={`flex items-center justify-between p-4 rounded-lg ${isRegret ? 'bg-orange-50 dark:bg-orange-900/20' : 'bg-green-50 dark:bg-green-900/20'}`}>
                    <div>
                        <div className="text-sm font-medium text-gray-500 dark:text-gray-400">
                            {isRegret ? '若當初續抱，可多賺' : '賣出後跌價，成功避開'}
                        </div>
                        <div className={`text-2xl font-bold ${isRegret ? 'text-orange-600 dark:text-orange-400' : 'text-green-600 dark:text-green-400'}`}>
                            {amounts.money(absGain, 'TWD')}
                        </div>
                        <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                            {isRegret
                                ? '若沒有賣出，以現價計算資產會多出這麼多（不含期間股利，以今日匯率換算）。'
                                : '賣出的標的之後下跌，這些是避開的損失（以今日匯率換算）。'}
                        </div>
                    </div>
                    {isRegret ? <AlertCircle className="w-8 h-8 text-orange-400" /> : <TrendingUp className="w-8 h-8 text-green-400" />}
                </div>

                <div className="space-y-3">
                    <div className="flex justify-between items-center border-b pb-2 dark:border-gray-700">
                        <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                            各筆影響
                        </h4>
                        <span className="text-xs text-gray-500 dark:text-gray-400">{details.length} 筆賣出</span>
                    </div>

                    {displayItems.map((item, idx) => {
                        const isMissed = item.missedGain > 0;
                        const id = `${item.ticker}-${idx}`;
                        const isExpanded = expandedItemId === id;

                        return (
                            <div key={id} className="border-b border-dashed border-gray-100 dark:border-gray-800 last:border-0 pb-2">
                                <div
                                    className="flex justify-between items-center text-sm cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/30 p-1 rounded transition-colors"
                                    onClick={() => toggleItem(id)}
                                >
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <span className="font-semibold text-gray-800 dark:text-gray-200">{item.ticker}</span>
                                            <span className="text-xs text-gray-500 dark:text-gray-400">賣出 {item.soldDate}</span>
                                        </div>
                                        <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                            賣價 {item.soldPrice} → 現價 {item.currentPrice}
                                        </div>
                                    </div>
                                    <div className="flex flex-col items-end">
                                        <div className={`font-medium ${isMissed ? 'text-orange-600 dark:text-orange-400' : 'text-green-600 dark:text-green-400'}`}>
                                            {amounts.hidden ? amounts.money(item.missedGain, 'TWD') : `${isMissed ? '+' : ''}${formatCurrency(item.missedGain, 'TWD')}`}
                                        </div>
                                        {isExpanded ? <ChevronUp size={12} className="text-gray-500 dark:text-gray-400" /> : <ChevronDown size={12} className="text-gray-500 dark:text-gray-400" />}
                                    </div>
                                </div>
                                {isExpanded && (
                                    <WhatIfDetailChart
                                        ticker={item.ticker}
                                        soldDate={item.soldDate}
                                        soldPrice={item.soldPrice}
                                        currentPrice={item.currentPrice}
                                        market={item.market}
                                    />
                                )}
                            </div>
                        );
                    })}

                    {hasMore && (
                        <button
                            onClick={() => setExpandedList(!expandedList)}
                            className="w-full flex items-center justify-center gap-1 py-2 mt-2 text-xs font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 bg-gray-50 dark:bg-gray-800/50 rounded hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                        >
                            {expandedList ? (
                                <>收合 <ChevronUp size={14} /></>
                            ) : (
                                <>顯示其餘 {details.length - 5} 筆 <ChevronDown size={14} /></>
                            )}
                        </button>
                    )}
                </div>
            </div>
        </Card>
    );
};
