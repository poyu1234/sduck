import React, { useMemo, useState } from 'react';
import { PieChart, Pie, Cell, ResponsiveContainer } from 'recharts';
import { Sparkles, Pencil, RefreshCw } from 'lucide-react';
import type { Holding } from '../../types';
import { useSetting } from '../../services/dataStore';
import { estimateRevenueGeography, AIError } from '../../services/ai';
import { getStockName } from '../../services/api';
import {
    aggregateRevenueGeo, geoKey, isStaleEstimate, normalizeRegions,
    REGION_COLORS, REGION_KEYS, REGION_LABELS, type RegionKey, type RevenueGeoEntry,
} from '../../utils/revenueGeo';
import { formatPercent, localISODate } from '../../utils/format';
import { usePrivacy } from '../../hooks/usePrivacy';
import { notify } from '../../utils/notify';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';

type Draft = Record<RegionKey, string>;
const toDraft = (e?: RevenueGeoEntry): Draft =>
    Object.fromEntries(REGION_KEYS.map(k => [k, e?.regions[k] ? String(Math.round(e.regions[k]! * 1000) / 10) : ''])) as Draft;

/** Revenue split by region across the quoted holdings: Gemini estimates or the user's own figures. */
export const RevenueGeography: React.FC<{ holdings: Holding[] }> = ({ holdings }) => {
    const amounts = usePrivacy();
    const [entries, setEntries] = useSetting('revenue_geography');
    const [busy, setBusy] = useState(false);
    const [editing, setEditing] = useState<string | null>(null);
    const [draft, setDraft] = useState<Draft>(toDraft());
    const [showList, setShowList] = useState(false);
    const today = localISODate();

    const summary = useMemo(() => aggregateRevenueGeo(holdings, entries), [holdings, entries]);
    const stale = holdings.filter(h => {
        const e = entries[geoKey(h.market, h.ticker)];
        return e && isStaleEstimate(e, today);
    });
    const toEstimate = [...summary.missing, ...stale];

    const runEstimate = async (targets: Holding[]) => {
        if (targets.length === 0) return;
        setBusy(true);
        try {
            const result = await estimateRevenueGeography(targets.map(h => ({ market: h.market, ticker: h.ticker, name: getStockName(h.market, h.ticker) })));
            const byTicker = new Map(targets.map(h => [h.ticker, h]));
            const found = Object.entries(result);
            setEntries(prev => {
                const next = { ...prev };
                for (const [ticker, entry] of found) {
                    const h = byTicker.get(ticker)!;
                    const key = geoKey(h.market, h.ticker);
                    if (next[key]?.source === 'manual') continue; // the user's own figures win
                    next[key] = entry;
                }
                return next;
            });
            const missed = targets.filter(h => !result[h.ticker]).map(h => h.ticker);
            notify(`已估計 ${found.length} 檔的營收地區`, {
                kind: missed.length > 0 ? 'warning' : 'success',
                ...(missed.length > 0 ? { details: [`無法估計：${missed.join('、')}`] } : {}),
            });
        } catch (error) {
            notify(error instanceof AIError ? error.message : '營收地區估計失敗', { kind: 'error' });
        } finally {
            setBusy(false);
        }
    };

    const startEdit = (h: Holding) => {
        setEditing(geoKey(h.market, h.ticker));
        setDraft(toDraft(entries[geoKey(h.market, h.ticker)]));
    };
    const draftTotal = REGION_KEYS.reduce((s, k) => s + (parseFloat(draft[k]) || 0), 0);
    const saveEdit = () => {
        if (!editing) return;
        const regions = normalizeRegions(Object.fromEntries(REGION_KEYS.map(k => [k, parseFloat(draft[k]) || 0])));
        if (!regions) { notify('至少要填一個地區', { kind: 'warning' }); return; }
        setEntries(prev => ({ ...prev, [editing]: { regions, source: 'manual', fiscalYear: prev[editing]?.fiscalYear, updatedAt: today } }));
        setEditing(null);
    };
    const removeEntry = (key: string) => setEntries(prev => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)));

    if (holdings.length === 0) return <div className="text-sm text-gray-500 dark:text-gray-400 py-8 text-center">尚無有報價的持股</div>;

    return (
        <div className="@container space-y-4">
            {summary.regions.length > 0 ? (
                <div className="grid grid-cols-1 @md:grid-cols-[160px_minmax(0,1fr)] gap-4 items-center">
                    <div className="h-[160px] max-w-[200px] w-full mx-auto">
                        <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                                <Pie data={summary.regions} dataKey="weight" nameKey="key" innerRadius="62%" outerRadius="92%" paddingAngle={2} isAnimationActive={false}>
                                    {summary.regions.map(r => <Cell key={r.key} fill={REGION_COLORS[r.key]} stroke="none" />)}
                                </Pie>
                            </PieChart>
                        </ResponsiveContainer>
                    </div>
                    <ul className="space-y-1.5 text-sm">
                        {summary.regions.map(r => (
                            <li key={r.key} className="flex items-center gap-2">
                                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: REGION_COLORS[r.key] }} />
                                <span className="text-gray-700 dark:text-gray-200 flex-1 min-w-0 truncate whitespace-nowrap">{REGION_LABELS[r.key]}</span>
                                <span className="hidden @lg:inline text-xs text-gray-500 dark:text-gray-400 tabular-nums">{amounts.money(r.valueTWD, 'TWD')}</span>
                                <span className="w-14 text-right font-semibold tabular-nums text-gray-800 dark:text-gray-100">{formatPercent(r.weight * 100)}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : (
                <div className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">還沒有營收地區資料，可以讓 AI 依年報估計，或自己輸入。</div>
            )}

            <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                <span>涵蓋持股市值 {formatPercent(summary.coverage * 100)}</span>
                {summary.aiCount > 0 && <span className="rounded bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300 px-1.5 py-0.5">AI 估計 {summary.aiCount} 檔</span>}
                {summary.manualCount > 0 && <span className="rounded bg-gray-100 dark:bg-gray-700 px-1.5 py-0.5">手動 {summary.manualCount} 檔</span>}
                <div className="ml-auto flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setShowList(v => !v)}>{showList ? '收起各檔' : '各檔明細'}</Button>
                    {toEstimate.length > 0 && (
                        <Button size="sm" onClick={() => runEstimate(toEstimate)} disabled={busy} className="flex items-center gap-1.5">
                            {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                            {busy ? '估計中…' : `AI 估計 ${toEstimate.length} 檔`}
                        </Button>
                    )}
                </div>
            </div>

            {showList && (
                <ul className="divide-y divide-gray-100 dark:divide-gray-700 text-sm border-t border-gray-100 dark:border-gray-700">
                    {holdings.map(h => {
                        const key = geoKey(h.market, h.ticker);
                        const e = entries[key];
                        return (
                            <li key={key} className="py-2">
                                <div className="flex items-center gap-2">
                                    <span className="font-medium text-gray-800 dark:text-gray-100 w-16 shrink-0">{h.ticker}</span>
                                    <div className="flex-1 min-w-0">
                                        {e ? (
                                            <div className="flex h-2 rounded overflow-hidden" title={REGION_KEYS.filter(k => e.regions[k]).map(k => `${REGION_LABELS[k]} ${formatPercent(e.regions[k]! * 100)}`).join('、')}>
                                                {REGION_KEYS.filter(k => e.regions[k]).map(k => <div key={k} style={{ width: `${e.regions[k]! * 100}%`, backgroundColor: REGION_COLORS[k] }} />)}
                                            </div>
                                        ) : <span className="text-xs text-gray-500 dark:text-gray-400">未設定</span>}
                                    </div>
                                    {e && <span className={`text-[10px] rounded px-1 ${e.source === 'ai' ? 'bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}>
                                        {e.source === 'ai' ? 'AI' : '手動'}{e.fiscalYear ? ` ${e.fiscalYear}` : ''}
                                    </span>}
                                    <button onClick={() => (editing === key ? setEditing(null) : startEdit(h))} className="p-1 text-gray-500 dark:text-gray-400 hover:text-blue-500" aria-label={`編輯 ${h.ticker}`}><Pencil size={14} /></button>
                                </div>
                                {editing === key && (
                                    <div className="mt-2 space-y-2">
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                                            {REGION_KEYS.map(k => (
                                                <Input key={k} label={REGION_LABELS[k]} type="number" min="0" max="100" step="1" inputMode="decimal" value={draft[k]}
                                                    onChange={ev => setDraft(d => ({ ...d, [k]: ev.target.value }))} placeholder="%" className="py-1" />
                                            ))}
                                        </div>
                                        <div className="flex items-center gap-2 text-xs">
                                            <span className={Math.abs(draftTotal - 100) < 0.5 ? 'text-gray-500' : 'text-amber-600 dark:text-amber-400'}>合計 {draftTotal.toFixed(1)}%（儲存時會換算成 100%）</span>
                                            <div className="ml-auto flex gap-2">
                                                {e && <Button size="sm" variant="ghost" onClick={() => { removeEntry(key); setEditing(null); }}>清除</Button>}
                                                {e?.source === 'manual' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => { removeEntry(key); setEditing(null); runEstimate([h]); }}>改用 AI 估計</Button>}
                                                <Button size="sm" onClick={saveEdit}>儲存</Button>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}

            <div className="text-[11px] text-gray-500 dark:text-gray-400">
                * 依持股市值加權，債券與現金不計。AI 估計由 Gemini 參考最近年報產生，可能不準或過時，可點鉛筆修改（手動資料不會被 AI 覆寫）；ETF 以成分股加權估計。超過一年的 AI 估計會提示更新。
            </div>
        </div>
    );
};
