import React, { useRef, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import type { DailyNote, PortfolioSummary, Transaction } from '../types';
import { REGIME_LABEL, REVIEW_VERDICT_LABEL, THESIS_KIND_LABEL } from '../types/strategy';
import { getStoreData, readCollection, useSetting } from '../services/dataStore';
import { chatWithClaude, TOOL_LABELS } from '../services/claudeAdvisor';
import { generateReviewReport } from '../services/ai';
import { performanceReview, periodStart } from '../utils/performanceReview';
import { dueTheses } from '../utils/theses';
import { sleeveExposure } from '../utils/marketRegime';
import { CATEGORY_LABELS } from '../utils/sectors';
import { CLAUDE_EFFORT_CHOICES, CLAUDE_MODEL_CHOICES, type ClaudeEffortChoice, type ClaudeModelChoice } from '../types/data';
import { generateId } from '../utils/id';
import { localISODate } from '../utils/format';
import { notify } from '../utils/notify';
import { Button } from './ui/Button';
import { MarkdownText } from './ui/MarkdownText';

type Period = 'week' | 'month';
const LABEL: Record<Period, string> = { week: '週檢討', month: '月檢討' };
const oneOf = <T extends string,>(value: string, choices: readonly T[], fallback: T): T =>
    (choices as readonly string[]).includes(value) ? value as T : fallback;

interface Props {
    summary: PortfolioSummary;
    /** In today's shares */
    trades: Transaction[];
    bondTickers: ReadonlySet<string>;
    onSaveNote: (note: DailyNote) => void;
}

/**
 * 週／月檢討: runs the sduck-review routine (.claude/skills/sduck-review)
 * through the Claude advisor, which looks the numbers up with the Sduck
 * MCP tools; Gemini gets the same numbers computed here when Claude isn't
 * available. The report is saved as today's journal note.
 */
export const ReviewRoutineBar: React.FC<Props> = ({ summary, trades, bondTickers, onSaveNote }) => {
    const [provider] = useSetting('advisor_provider');
    const [claudeModel] = useSetting('advisor_claude_model');
    const [claudeEffort] = useSetting('advisor_claude_effort');
    const [running, setRunning] = useState<Period | null>(null);
    const [status, setStatus] = useState<string | null>(null);
    const [report, setReport] = useState<string | null>(null);
    const abort = useRef<AbortController | null>(null);

    /** What the routine's tools would return, computed in the browser (the Gemini path). */
    const geminiContext = (period: Period) => {
        const today = localISODate();
        const data = readCollection('theses');
        const stored = getStoreData().settings;
        const settings = { health: stored.holding_health ?? {}, regime: stored.market_regime ?? {} };
        const fx = { USD: summary.fxRateUSD, JPY: summary.fxRateJPY };
        const review = performanceReview({
            trades, realizedEvents: summary.realizedEvents, theses: data, fx,
            from: periodStart(period, today), to: today,
            sectorOf: (m, t) => settings.health[`${m}:${t}`]?.sector, sectorLabel: k => CATEGORY_LABELS[k] ?? k,
        });
        const sleeves = sleeveExposure(summary.holdings, {
            TWD: summary.cashByCurrency.TWD, USD: summary.cashByCurrency.USD * fx.USD, JPY: summary.cashByCurrency.JPY * fx.JPY,
        }, bondTickers);
        return {
            period, summary, review,
            due: dueTheses(data, today).map(t => {
                const h = summary.holdings.find(x => x.market === t.market && x.ticker === t.ticker && x.quantity > 0);
                const last = t.reviews[t.reviews.length - 1];
                return {
                    ticker: t.ticker, market: t.market, kind: THESIS_KIND_LABEL[t.kind], statement: t.statement, invalidation: t.invalidation,
                    nextReview: t.nextReview, ...(last ? { lastVerdict: REVIEW_VERDICT_LABEL[last.verdict] } : {}),
                    ...(h ? { weightPercent: Math.round(h.weight * 1000) / 10, unrealizedPLPercent: Math.round(h.unrealizedPLPercent * 10) / 10 } : {}),
                    ...(settings.health[`${t.market}:${t.ticker}`] ? { health: settings.health[`${t.market}:${t.ticker}`].state } : {}),
                };
            }),
            health: Object.entries(settings.health).filter(([, e]) => !e.notApplicable && e.state !== 'OK')
                .map(([k, e]) => ({ ticker: k.split(':')[1], state: e.state, findings: e.findings.map(f => f.message) })),
            regime: (['TW', 'US', 'JP'] as const).flatMap(m => {
                const r = settings.regime[m];
                const share = sleeves[m].equityShare;
                return r ? [{ market: m, state: REGIME_LABEL[r.state], ceilingPercent: r.ceiling * 100, stockSharePercent: share === null ? null : Math.round(share * 1000) / 10, asOf: r.asOf }] : [];
            }),
        };
    };

    const run = async (period: Period) => {
        const today = localISODate();
        setRunning(period);
        setReport(null);
        setStatus(`正在做${LABEL[period]}…`);
        const controller = new AbortController();
        abort.current = controller;
        let text: string | null = null;
        let source = 'Claude';
        try {
            if (provider === 'claude') {
                try {
                    const result = await chatWithClaude(
                        [{ id: generateId(), role: 'user', text: `請做${LABEL[period]}（${periodStart(period, today)} ~ ${today}）`, ts: Date.now() }],
                        {
                            routine: period === 'week' ? 'review-week' : 'review-month',
                            model: oneOf<ClaudeModelChoice>(claudeModel, CLAUDE_MODEL_CHOICES, 'default'),
                            effort: oneOf<ClaudeEffortChoice>(claudeEffort, CLAUDE_EFFORT_CHOICES, 'default'),
                            signal: controller.signal,
                            onEvent: e => { if (e.type === 'tool') setStatus(`查詢${TOOL_LABELS[e.name] ?? e.name}…`); },
                        },
                    );
                    text = result.text;
                } catch (error) {
                    if (controller.signal.aborted) { setStatus('已停止'); return; }
                    notify(`Claude 無法完成${LABEL[period]}，改用 Gemini：${error instanceof Error ? error.message : String(error)}`, { kind: 'warning' });
                }
            }
            if (text === null) {
                source = 'Gemini';
                setStatus('Gemini 撰寫中…');
                text = await generateReviewReport(geminiContext(period));
            }
            const now = Date.now();
            onSaveNote({ id: generateId(), date: today, content: text, createdAt: now, updatedAt: now });
            setReport(text);
            setStatus(`已完成${LABEL[period]}並存入今日日誌（${source}）`);
        } catch (error) {
            setStatus(error instanceof Error ? error.message : '產生失敗');
        } finally {
            setRunning(null);
            abort.current = null;
        }
    };

    return (
        <div className="p-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 shadow-sm space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-blue-500" />
                <span className="text-sm font-medium text-gray-700 dark:text-gray-200 mr-1">例行檢討</span>
                {(['week', 'month'] as const).map(p => (
                    <Button key={p} size="sm" variant="secondary" disabled={running !== null} onClick={() => run(p)}>
                        {running === p ? '進行中…' : LABEL[p]}
                    </Button>
                ))}
                {running && <Button size="sm" variant="ghost" onClick={() => abort.current?.abort()}>停止</Button>}
                {status && <span className="text-xs text-gray-500 dark:text-gray-400">{status}</span>}
            </div>
            <div className="text-[11px] text-gray-500 dark:text-gray-400">績效與流程、到期的論點、存股健檢、市場水位，最後給下期操作規則。流程寫在 .claude/skills/sduck-review，在 Claude Code 裡也能用。</div>
            {report && <MarkdownText text={report} className="text-sm privacy-blur pt-2 border-t border-gray-100 dark:border-gray-700" />}
        </div>
    );
};

