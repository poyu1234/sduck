import React, { useState } from 'react';
import { Sparkles, RefreshCw } from 'lucide-react';
import type { Holding, StockAnalysis } from '../types';
import { Button } from './ui/Button';
import { generateStockReport, getCachedStockReport, AIError } from '../services/ai';
import type { StockReport } from '../services/ai';
import { computeTechnicalSnapshot } from '../utils/technical';
import { fetchStockNews } from '../services/api';
import { MarkdownText } from './ui/MarkdownText';

interface StockShortReportProps {
    holding: Holding;
    analysis?: StockAnalysis;
    priceHistory: { date: string; close: number }[] | null;
}

export const StockShortReport: React.FC<StockShortReportProps> = ({ holding, analysis, priceHistory }) => {
    // Same-day cached report shows immediately on re-expand without a click
    const [report, setReport] = useState<StockReport | null>(() => getCachedStockReport(holding.ticker, holding.market));
    const [generating, setGenerating] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const generate = async (force: boolean) => {
        if (generating) return;
        setGenerating(true);
        setError(null);
        try {
            const news = await fetchStockNews(holding.ticker, holding.market);
            const result = await generateStockReport({
                ticker: holding.ticker,
                market: holding.market,
                companyHint: [analysis?.sector, analysis?.industry].filter(Boolean).join(' / ') || undefined,
                holding: {
                    quantity: holding.quantity,
                    averageCost: holding.averageCost,
                    currentPrice: holding.currentPrice,
                    unrealizedPLPercent: holding.unrealizedPLPercent,
                },
                technical: priceHistory ? computeTechnicalSnapshot(priceHistory) : null,
                news,
            }, force);
            setReport(result);
        } catch (e) {
            setError(e instanceof AIError ? e.message : '報告產生失敗，請稍後重試。');
        } finally {
            setGenerating(false);
        }
    };

    return (
        <div className="mt-3 p-4 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
            <div className="flex items-center gap-2 mb-1">
                <Sparkles size={14} className="text-amber-500" />
                <span className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase">AI 短期報告</span>
            </div>

            {generating ? (
                <div className="text-sm text-gray-500 dark:text-gray-400 animate-pulse py-2">產生中，搜尋近期新聞…（可能需要 20–60 秒）</div>
            ) : error ? (
                <div className="py-2 space-y-2">
                    <div className="text-sm text-red-500">{error}</div>
                    <Button variant="secondary" size="sm" onClick={() => generate(false)}>重試</Button>
                </div>
            ) : report ? (
                <div className="space-y-2 py-1">
                    <MarkdownText text={report.text} className="privacy-blur text-sm text-gray-800 dark:text-gray-200" />
                    {report.sources.length > 0 && (
                        <div className="text-xs text-gray-500 space-y-0.5">
                            <div>資料來源：</div>
                            {report.sources.map(s => (
                                <a key={s.uri} href={s.uri} target="_blank" rel="noreferrer"
                                    className="block text-blue-500 hover:underline truncate max-w-md">
                                    {s.title}
                                </a>
                            ))}
                        </div>
                    )}
                    <div className="flex items-center gap-3 pt-1">
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                            生成於 {new Date(report.generatedAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        <Button variant="ghost" size="sm" onClick={() => generate(true)} className="h-6 px-2 text-xs text-gray-500">
                            <RefreshCw size={12} className="mr-1" /> 重新產生
                        </Button>
                    </div>
                </div>
            ) : (
                <div className="py-1">
                    <Button variant="secondary" size="sm" onClick={() => generate(false)}>
                        <Sparkles size={14} className="mr-1.5 text-amber-500" /> 產生短期報告（新聞＋技術分析）
                    </Button>
                </div>
            )}
        </div>
    );
};
