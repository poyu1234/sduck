import React, { useEffect, useState } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceDot, ReferenceLine } from 'recharts';
import { fetchHistoricalSeries, toYahooSymbol } from '../services/api';
import { formatCurrency, currencyOf } from '../utils/format';
import { useChartTheme } from '../hooks/useTheme';
import { INVEST, wash } from '../utils/palette';

interface WhatIfDetailChartProps {
    ticker: string;
    soldDate: string;
    soldPrice: number;
    currentPrice: number;
    market: 'US' | 'TW' | 'JP';
}

export const WhatIfDetailChart: React.FC<WhatIfDetailChartProps> = ({ ticker, soldDate, soldPrice, currentPrice, market }) => {
    const chart = useChartTheme();
    const [history, setHistory] = useState<{ date: string; close: number }[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const load = async () => {
            setLoading(true);

            // Determine range based on soldDate
            // If sold > 1 year ago, use longer range.
            const soldTs = new Date(soldDate).getTime();
            const nowTs = new Date().getTime();
            const diffDays = (nowTs - soldTs) / (1000 * 60 * 60 * 24);

            let range = '1y';
            if (diffDays > 365) range = '2y';
            if (diffDays > 730) range = '5y';
            if (diffDays > 1825) range = 'max';

            const symbol = toYahooSymbol(ticker, market);
            const data = await fetchHistoricalSeries(symbol, range);

            setHistory(data);
            setLoading(false);
        };
        load();
    }, [ticker, soldDate, market]);

    if (loading) return <div className="h-[200px] w-full flex items-center justify-center text-xs text-gray-500 dark:text-gray-400">圖表載入中…</div>;
    if (history.length === 0) return <div className="h-[200px] w-full flex items-center justify-center text-xs text-gray-500 dark:text-gray-400">暫無歷史價格</div>;

    // "Now" is colored as a gain or loss relative to the sell price
    const nowColor = currentPrice >= soldPrice ? chart.up : chart.down;

    // Find the specific data point for the sold date
    // Or closest date?
    const soldPoint = history.find(d => d.date >= soldDate); // First date after or on sold date

    // Calculate min/max for domain to zoom in
    const minPrice = Math.min(...history.map(d => d.close), soldPrice);
    const maxPrice = Math.max(...history.map(d => d.close), soldPrice);
    const padding = (maxPrice - minPrice) * 0.1;

    return (
        <div className="h-[200px] w-full mt-2 bg-gray-50 dark:bg-gray-800/50 rounded p-2">
            <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history}>
                    <XAxis
                        dataKey="date"
                        hide
                    />
                    <YAxis
                        domain={[minPrice - padding, maxPrice + padding]}
                        hide
                    />
                    <Tooltip
                        contentStyle={chart.tooltipStyle}
                        labelStyle={chart.tooltipLabelStyle}
                        formatter={(val) => [formatCurrency(Number(val), currencyOf(market), market === 'TW' ? 2 : 0), '收盤']}
                    />
                    <Area
                        type="monotone"
                        dataKey="close"
                        stroke={INVEST}
                        fill={wash(INVEST)}
                        strokeWidth={2}
                    />
                    {soldPoint && (
                        <ReferenceDot
                            x={soldPoint.date}
                            y={soldPoint.close}
                            r={4}
                            fill={chart.muted}
                            stroke="white"
                        />
                    )}
                    <ReferenceLine y={soldPrice} stroke={chart.muted} strokeDasharray="3 3" label={{ position: 'right', value: '賣價', fill: chart.muted, fontSize: 10 }} />
                    <ReferenceLine y={currentPrice} stroke={nowColor} strokeDasharray="3 3" label={{ position: 'right', value: '現價', fill: nowColor, fontSize: 10 }} />
                </AreaChart>
            </ResponsiveContainer>
        </div>
    );
};
