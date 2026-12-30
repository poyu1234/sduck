import React, { useState } from 'react';
import { Sparkles, RefreshCw, ExternalLink } from 'lucide-react';
import type { Holding } from '../../types';
import { useNewsFeed } from '../../hooks/useNewsFeed';
import { useSetting } from '../../services/dataStore';
import { summarizeNews, AIError } from '../../services/ai';
import { getStockName } from '../../services/api';
import { NEWS_CATEGORY_LABEL, NEWS_SOURCES, type NewsCategory, type NewsScope } from '../../utils/news';
import { localISODate } from '../../utils/format';
import { notify } from '../../utils/notify';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { MarkdownText } from '../ui/MarkdownText';
import { ProgressBar } from '../ui/ProgressBar';
import { Segmented } from '../ui/Segmented';

const SCOPES: { id: NewsScope; label: string }[] = [{ id: 'holdings', label: '持股' }, { id: 'market', label: '大盤' }];
const CATEGORIES = Object.keys(NEWS_CATEGORY_LABEL) as NewsCategory[];

function relativeTime(ms: number): string {
    const minutes = Math.max(0, Math.round((Date.now() - ms) / 60000));
    if (minutes < 60) return `${minutes} 分鐘前`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} 小時前`;
    return `${Math.round(hours / 24)} 天前`;
}

/** 新聞: an AI digest on top of allowlisted headlines about the holdings or the market. */
export const NewsPage: React.FC<{ holdings: Holding[] }> = ({ holdings }) => {
    const [scope, setScope] = useState<NewsScope>('holdings');
    const [category, setCategory] = useState<NewsCategory | 'all'>('all');
    const [summaries, setSummaries] = useSetting('news_summary');
    const [busy, setBusy] = useState(false);
    const [showSources, setShowSources] = useState(false);
    const feed = useNewsFeed(scope, holdings);
    const today = localISODate();
    const summary = summaries[scope];
    const fresh = summary?.date === today;

    const counts = Object.fromEntries(CATEGORIES.map(c => [c, feed.articles.filter(a => a.category === c).length])) as Record<NewsCategory, number>;
    const shown = category === 'all' ? feed.articles : feed.articles.filter(a => a.category === category);

    const generate = async () => {
        setBusy(true);
        try {
            const result = await summarizeNews(scope, feed.articles, feed.top.map(h => ({ ticker: h.ticker, name: getStockName(h.market, h.ticker), weight: h.weight })));
            setSummaries(prev => ({ ...prev, [scope]: result }));
        } catch (error) {
            notify(error instanceof AIError ? error.message : '摘要產生失敗', { kind: 'error' });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-6">
            <Segmented size="md" label="新聞範圍" value={scope} options={SCOPES.map(s => ({ value: s.id, label: s.label }))}
                onChange={v => { setScope(v); setCategory('all'); setShowSources(false); }} />

            <Card
                title={`AI 摘要（${scope === 'holdings' ? '持股' : '大盤'}）`}
                action={feed.articles.length > 0 && (
                    <Button size="sm" variant={fresh ? 'secondary' : 'primary'} onClick={generate} disabled={busy || feed.loading} className="flex items-center gap-1.5">
                        {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                        {busy ? '產生中…' : fresh ? '重新產生' : '產生摘要'}
                    </Button>
                )}
            >
                {summary ? (
                    <div className="space-y-3">
                        {!fresh && <div className="text-xs text-amber-600 dark:text-amber-400">這是 {summary.date} 的摘要，可以重新產生今天的。</div>}
                        <MarkdownText text={summary.text} className="text-sm text-gray-800 dark:text-gray-200" />
                        <div className="text-[11px] text-gray-500 dark:text-gray-400 flex flex-wrap items-center gap-x-3">
                            <span>Gemini 依 {summary.sources.length} 則標題產生於 {new Date(summary.generatedAt).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}，只根據標題，可能遺漏細節。</span>
                            <button onClick={() => setShowSources(v => !v)} className="text-blue-600 dark:text-blue-400 hover:underline">{showSources ? '收起引用' : '看引用的新聞'}</button>
                        </div>
                        {showSources && (
                            <ol className="text-xs space-y-0.5 text-gray-600 dark:text-gray-300">
                                {summary.sources.map(s => (
                                    <li key={s.n}><span className="text-gray-500 dark:text-gray-400 tabular-nums">[{s.n}]</span> <a href={s.link} target="_blank" rel="noopener noreferrer" className="hover:underline">{s.title}</a> <span className="text-gray-500 dark:text-gray-400">・{s.source}</span></li>
                                ))}
                            </ol>
                        )}
                    </div>
                ) : (
                    <div className="text-sm text-gray-500 dark:text-gray-400">{feed.loading ? '新聞載入中，完成後可以產生摘要。' : feed.articles.length === 0 ? '沒有新聞可以摘要。' : '按「產生摘要」，由 Gemini 整理下方新聞的重點（每天一份，會存起來）。'}</div>
                )}
            </Card>

            <Card title={scope === 'holdings' ? '持股新聞（近 7 天）' : '大盤新聞（近 3 天）'}>
                <div className="space-y-4">
                    <div className="flex flex-wrap gap-1.5">
                        {(['all', ...CATEGORIES] as const).map(c => (
                            <button key={c} onClick={() => setCategory(c)} aria-pressed={category === c}
                                className={`px-2.5 py-1 rounded-full text-xs border ${category === c ? 'border-transparent bg-gray-800 text-white dark:bg-gray-100 dark:text-gray-900' : 'border-gray-300 dark:border-gray-600 text-gray-500 dark:text-gray-400'}`}>
                                {c === 'all' ? '全部' : NEWS_CATEGORY_LABEL[c]}
                                <span className="ml-1 opacity-70 tabular-nums">{c === 'all' ? feed.articles.length : counts[c]}</span>
                            </button>
                        ))}
                    </div>
                    {feed.loading && <ProgressBar done={feed.progress.done} total={feed.progress.total} label={`讀取新聞（${feed.progress.done}/${feed.progress.total}）…`} />}
                    {shown.length === 0 && !feed.loading ? (
                        <div className="text-sm text-gray-500 dark:text-gray-400 py-6 text-center">{scope === 'holdings' && holdings.length === 0 ? '尚無持股' : '這段期間沒有符合的新聞（只收下方列出的新聞機構，冷門個股可能沒有）'}</div>
                    ) : (
                        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                            {shown.slice(0, 120).map(a => (
                                <li key={a.id} className="py-2">
                                    <a href={a.link} target="_blank" rel="noopener noreferrer" className="group flex items-start gap-1.5 text-sm text-gray-800 dark:text-gray-100 hover:text-blue-600 dark:hover:text-blue-400">
                                        <span className="flex-1">{a.title}</span>
                                        <ExternalLink size={13} className="mt-1 shrink-0 opacity-0 group-hover:opacity-60" />
                                    </a>
                                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400">
                                        <span className="font-medium text-gray-500 dark:text-gray-400">{a.source}</span>
                                        <span>{relativeTime(a.published)}</span>
                                        {a.category !== 'other' && <span className="rounded bg-gray-100 dark:bg-gray-700 px-1 text-gray-500 dark:text-gray-300">{NEWS_CATEGORY_LABEL[a.category]}</span>}
                                        {scope === 'holdings' && a.tickers.map(t => <span key={t} className="rounded bg-blue-50 dark:bg-blue-900/30 px-1 text-blue-600 dark:text-blue-300">{t}</span>)}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                    <div className="text-[11px] text-gray-500 dark:text-gray-400">
                        * 只收公認、編輯獨立的新聞機構：{NEWS_SOURCES.map(s => s.name).join('、')}。不收聚合站轉載、投稿平台、券商與投顧內容。{scope === 'holdings' ? `持股取市值前 ${feed.top.length} 檔。` : ''}分類依標題關鍵字。
                    </div>
                </div>
            </Card>
        </div>
    );
};
