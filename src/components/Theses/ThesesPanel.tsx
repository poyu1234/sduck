import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import type { Holding, Market, RealizedEvent, Transaction } from '../../types';
import {
    DEFAULT_REVIEW_DAYS, REVIEW_VERDICTS, REVIEW_VERDICT_LABEL, THESIS_KINDS, THESIS_KIND_LABEL, THESIS_STATUS_LABEL,
    type ReviewVerdict, type Thesis, type ThesisKind,
} from '../../types/strategy';
import { useCollection, useSetting } from '../../services/dataStore';
import { fetchHistoricalSeries, getStockName, toYahooSymbol } from '../../services/api';
import {
    canTransition, closeOutcome, dueTheses, isOpenThesis, newThesis, openThesisFor, reviewThesis, thesisResult, transitionThesis,
} from '../../utils/theses';
import type { CurrentFx } from '../../utils/portfolio';
import { formatPercent, getColorClass, localISODate } from '../../utils/format';
import { generateId } from '../../utils/id';
import { notify } from '../../utils/notify';
import { usePrivacy } from '../../hooks/usePrivacy';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { OPEN_THESIS_EVENT, type ThesisRequest } from './thesisBus';

const field = 'w-full px-2 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white';
const VERDICT_TONE: Record<ReviewVerdict, string> = {
    OK: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
    WARN: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
    REVIEW: 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
    BROKEN: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
};
const MARKET_LABEL: Record<Market, string> = { TW: '台股', US: '美股', JP: '日股' };

interface Props {
    holdings: Holding[];
    /** In today's shares */
    trades: Transaction[];
    realizedEvents: RealizedEvent[];
    fx: CurrentFx;
    netWorthTWD: number;
    bondTickers: ReadonlySet<string>;
}

type Form =
    | { kind: 'edit'; thesis: Thesis; isNew: boolean }
    | { kind: 'review'; id: string }
    | { kind: 'close'; id: string };

/** 投資論點: why each position is owned, what would prove it wrong, and when to look again. */
export const ThesesPanel: React.FC<Props> = ({ holdings, trades, realizedEvents, fx, netWorthTWD, bondTickers }) => {
    const [theses, setTheses] = useCollection('theses');
    const [health] = useSetting('holding_health');
    const amounts = usePrivacy();
    const { colorMode } = useTheme();
    const today = localISODate();
    const [form, setForm] = useState<Form | null>(null);
    const [showClosed, setShowClosed] = useState(false);

    const blank = (market: Market, ticker: string, held: boolean): Thesis =>
        newThesis({ market, ticker, kind: 'dividend', statement: '', invalidation: '', status: held ? 'active' : 'idea' }, { id: generateId(), today });

    useEffect(() => {
        const onRequest = (e: Event) => {
            const r = (e as CustomEvent<ThesisRequest>).detail;
            if (r.action === 'new') {
                const open = openThesisFor(theses, r.market, r.ticker);
                setForm(open ? { kind: 'edit', thesis: open, isNew: false } : { kind: 'edit', thesis: blank(r.market, r.ticker, holdings.some(h => h.market === r.market && h.ticker === r.ticker && h.quantity > 0)), isNew: true });
            } else if (r.action === 'edit') {
                const t = theses.find(x => x.id === r.id);
                if (t) setForm({ kind: 'edit', thesis: t, isNew: false });
            } else {
                setForm({ kind: r.action, id: r.id });
            }
            setTimeout(() => document.getElementById('theses-panel')?.scrollIntoView({ behavior: 'smooth' }), 50);
        };
        window.addEventListener(OPEN_THESIS_EVENT, onRequest);
        return () => window.removeEventListener(OPEN_THESIS_EVENT, onRequest);
    });

    const open = useMemo(() => theses.filter(isOpenThesis).sort((a, b) => (a.nextReview ?? '9').localeCompare(b.nextReview ?? '9')), [theses]);
    const closed = useMemo(() => theses.filter(t => !isOpenThesis(t)).sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? '')), [theses]);
    const due = useMemo(() => new Set(dueTheses(theses, today).map(t => t.id)), [theses, today]);
    const uncovered = useMemo(() => holdings.filter(h => h.quantity > 0 && !bondTickers.has(h.ticker) && !openThesisFor(theses, h.market, h.ticker))
        .sort((a, b) => b.marketValueTWD - a.marketValueTWD), [holdings, theses, bondTickers]);

    const save = (t: Thesis) => setTheses(prev => [...prev.filter(x => x.id !== t.id), t]);
    const remove = (t: Thesis) => {
        setTheses(prev => prev.filter(x => x.id !== t.id));
        notify(`已刪除 ${t.ticker} 的論點`, { kind: 'info', action: { label: '復原', onClick: () => save(t) } });
    };

    const holdingOf = (t: Thesis) => holdings.find(h => h.market === t.market && h.ticker === t.ticker && h.quantity > 0);
    const weightOf = (t: Thesis) => {
        const h = holdingOf(t);
        return h && netWorthTWD > 0 ? h.marketValueTWD / netWorthTWD : null;
    };

    const card = (t: Thesis) => {
        const h = holdingOf(t);
        const weight = weightOf(t);
        const last = t.reviews[t.reviews.length - 1];
        const hs = health[`${t.market}:${t.ticker}`];
        const name = getStockName(t.market, t.ticker);
        return (
            <li key={t.id} className={`rounded-lg border p-3 space-y-2 ${due.has(t.id) ? 'border-amber-300 dark:border-amber-700 bg-amber-50/50 dark:bg-amber-900/10' : 'border-gray-200 dark:border-gray-700'}`}>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-gray-900 dark:text-white">{t.ticker}</span>
                    {name && name !== t.ticker && <span className="text-xs text-gray-500 truncate max-w-[10rem]">{name}</span>}
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">{THESIS_KIND_LABEL[t.kind]}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300">{THESIS_STATUS_LABEL[t.status]}</span>
                    {last && <span className={`text-[11px] px-1.5 py-0.5 rounded ${VERDICT_TONE[last.verdict]}`} title={last.note}>{last.date} {REVIEW_VERDICT_LABEL[last.verdict]}</span>}
                    {hs && !hs.notApplicable && hs.state !== 'OK' && <span className="text-[11px] text-amber-600 dark:text-amber-400">存股健檢：{hs.state === 'REVIEW' ? '重新評估' : '留意'}</span>}
                    <span className={`ml-auto text-xs ${due.has(t.id) ? 'text-amber-700 dark:text-amber-300 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
                        {t.nextReview ? (due.has(t.id) ? `該檢討了（${t.nextReview}）` : `下次檢討 ${t.nextReview}`) : ''}
                    </span>
                </div>
                <div className="text-sm text-gray-700 dark:text-gray-200 whitespace-pre-wrap privacy-blur">{t.statement}</div>
                <div className="text-xs text-gray-500 dark:text-gray-400 whitespace-pre-wrap"><span className="font-medium text-red-600 dark:text-red-400">看錯的條件：</span>{t.invalidation}</div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                    {h ? <span>持有 {amounts.qty(h.quantity)} 股 · 均價 {h.averageCost.toFixed(2)} · 現價 {h.currentPrice}{h.priceMissing ? '（無報價）' : ''}</span> : <span>目前沒有持股</span>}
                    {h && <span className={getColorClass(h.unrealizedPLTWD, colorMode)}>未實現 {formatPercent(h.unrealizedPLPercent)}</span>}
                    {weight !== null && <span>占淨值 {formatPercent(weight * 100)}{t.targetWeight ? `（目標 ${formatPercent(t.targetWeight * 100)}）` : ''}</span>}
                    {t.targetPrice && <span>目標價 {t.targetPrice}</span>}
                    {t.stopPrice && <span>停損 {t.stopPrice}</span>}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                    <Button size="sm" variant="secondary" onClick={() => setForm({ kind: 'review', id: t.id })}>檢討</Button>
                    <Button size="sm" variant="ghost" onClick={() => setForm({ kind: 'edit', thesis: t, isNew: false })}>編輯</Button>
                    {canTransition(t.status, 'watching') && <Button size="sm" variant="ghost" onClick={() => save(transitionThesis(t, 'watching', today))}>轉為觀察中</Button>}
                    {canTransition(t.status, 'active') && <Button size="sm" variant="ghost" onClick={() => save(transitionThesis(t, 'active', today))}>轉為持有中</Button>}
                    <Button size="sm" variant="ghost" onClick={() => setForm({ kind: 'close', id: t.id })}>結案</Button>
                </div>
                {form?.kind === 'review' && form.id === t.id && <ReviewForm onCancel={() => setForm(null)} onSave={(verdict, note) => {
                    save(reviewThesis(t, { date: today, verdict, note }));
                    setForm(null);
                    if (verdict === 'BROKEN') notify(`${t.ticker} 的論點已破：要不要結案為「論點失效」？`, { kind: 'warning', duration: 0, action: { label: '結案', onClick: () => setForm({ kind: 'close', id: t.id }) } });
                }} />}
                {form?.kind === 'close' && form.id === t.id && <CloseForm thesis={t} holding={h} trades={trades} realizedEvents={realizedEvents} fx={fx} today={today}
                    onCancel={() => setForm(null)} onSave={next => { save(next); setForm(null); notify(`${t.ticker} 的論點已結案`, { kind: 'success' }); }} />}
            </li>
        );
    };

    return (
        <div id="theses-panel" className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <div className="text-sm text-gray-500 dark:text-gray-400">
                    {open.length} 個進行中{due.size > 0 ? `，${due.size} 個該檢討了` : ''}
                </div>
                <Button size="sm" className="ml-auto" onClick={() => setForm({ kind: 'edit', thesis: blank('TW', '', false), isNew: true })}>
                    <Plus className="w-4 h-4 mr-1" />新增論點
                </Button>
            </div>

            {form?.kind === 'edit' && (
                <ThesisEditor key={form.thesis.id} initial={form.thesis} isNew={form.isNew} theses={theses}
                    onCancel={() => setForm(null)}
                    onSave={t => { save(t); setForm(null); notify(`已儲存 ${t.ticker} 的論點`, { kind: 'success' }); }}
                    onDelete={form.isNew ? undefined : () => { remove(form.thesis); setForm(null); }} />
            )}

            {uncovered.length > 0 && (
                <div className="text-xs text-gray-500 dark:text-gray-400 flex flex-wrap items-center gap-1.5">
                    <span>還沒寫論點的持股：</span>
                    {uncovered.slice(0, 12).map(h => (
                        <button key={`${h.market}:${h.ticker}`} onClick={() => setForm({ kind: 'edit', thesis: blank(h.market, h.ticker, true), isNew: true })}
                            className="px-2 py-0.5 rounded-full border border-dashed border-gray-300 dark:border-gray-600 hover:border-blue-400 hover:text-blue-600">
                            {h.ticker}
                        </button>
                    ))}
                    {uncovered.length > 12 && <span>等 {uncovered.length} 檔</span>}
                </div>
            )}

            {open.length === 0 && !form ? (
                <div className="text-sm text-gray-500 dark:text-gray-400">還沒有論點。替每個部位寫下「為什麼買」和「什麼情況代表看錯」，到期時回來檢討。</div>
            ) : <ul className="space-y-3">{open.map(card)}</ul>}

            {closed.length > 0 && (
                <div>
                    <button className="flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400" onClick={() => setShowClosed(v => !v)}>
                        {showClosed ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}已結案（{closed.length}）
                    </button>
                    {showClosed && (
                        <ul className="mt-2 space-y-2">
                            {closed.map(t => {
                                const o = t.outcome;
                                const result = o ? o.realizedPLTWD + o.dividendsTWD : thesisResult(t, trades, realizedEvents, fx, today).realizedPLTWD;
                                return (
                                    <li key={t.id} className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 text-xs space-y-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-semibold text-sm text-gray-800 dark:text-gray-100">{t.ticker}</span>
                                            <span className="text-gray-500">{THESIS_KIND_LABEL[t.kind]} · {THESIS_STATUS_LABEL[t.status]} · {t.openedAt ?? ''} ~ {t.closedAt}</span>
                                            <span className={`tabular-nums ${getColorClass(result, colorMode)}`}>{amounts.signedMoney(result, 'TWD')}</span>
                                            {o?.returnPct != null && <span className="tabular-nums text-gray-500">{formatPercent(o.returnPct * 100)}</span>}
                                            {o?.holdingDays != null && <span className="text-gray-500 dark:text-gray-400">{o.holdingDays} 天</span>}
                                            <button className="ml-auto text-gray-500 dark:text-gray-400 hover:text-red-500" onClick={() => remove(t)}>刪除</button>
                                        </div>
                                        <div className="text-gray-600 dark:text-gray-300 privacy-blur">{t.statement}</div>
                                        {o?.lessons ? <div className="text-gray-700 dark:text-gray-200"><span className="font-medium">教訓：</span>{o.lessons}</div>
                                            : <div className="text-amber-600 dark:text-amber-400">還沒寫教訓</div>}
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </div>
            )}
        </div>
    );
};

const ThesisEditor: React.FC<{
    initial: Thesis;
    isNew: boolean;
    theses: Thesis[];
    onSave: (t: Thesis) => void;
    onCancel: () => void;
    onDelete?: () => void;
}> = ({ initial, isNew, theses, onSave, onCancel, onDelete }) => {
    const [t, setT] = useState<Thesis>(initial);
    const [error, setError] = useState<string | null>(null);
    const [daysTouched, setDaysTouched] = useState(!isNew);
    const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

    const submit = () => {
        const ticker = t.ticker.trim().toUpperCase();
        if (!ticker) return setError('請輸入代號');
        if (!t.statement.trim()) return setError('請寫下為什麼持有');
        if (!t.invalidation.trim()) return setError('請寫下什麼情況代表看錯：沒有這個條件，論點永遠不會失效');
        const other = openThesisFor(theses.filter(x => x.id !== t.id), t.market, ticker);
        if (other) return setError(`${ticker} 已經有進行中的論點，請直接編輯那一個`);
        const clean: Thesis = { ...t, ticker, statement: t.statement.trim(), invalidation: t.invalidation.trim() };
        for (const k of ['targetPrice', 'stopPrice', 'targetWeight'] as const) if (!(Number(clean[k]) > 0)) delete clean[k];
        onSave(clean);
    };

    return (
        <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-900/10 p-3 space-y-3 @container">
            <div className="text-sm font-medium text-gray-800 dark:text-gray-100">{isNew ? '新增論點' : `編輯 ${t.ticker} 的論點`}</div>
            <div className="grid grid-cols-2 @md:grid-cols-4 gap-2">
                <label className="text-xs text-gray-500 space-y-1">市場
                    <select className={field} value={t.market} disabled={!isNew} onChange={e => setT({ ...t, market: e.target.value as Market })}>
                        {(['TW', 'US', 'JP'] as Market[]).map(m => <option key={m} value={m}>{MARKET_LABEL[m]}</option>)}
                    </select>
                </label>
                <label className="text-xs text-gray-500 space-y-1">代號
                    <input className={field} value={t.ticker} disabled={!isNew} onChange={e => setT({ ...t, ticker: e.target.value })} placeholder="2330、AAPL" />
                </label>
                <label className="text-xs text-gray-500 space-y-1">類型
                    <select className={field} value={t.kind} onChange={e => {
                        const kind = e.target.value as ThesisKind;
                        setT({ ...t, kind, ...(daysTouched ? {} : { reviewEveryDays: DEFAULT_REVIEW_DAYS[kind] }) });
                    }}>
                        {THESIS_KINDS.map(k => <option key={k} value={k}>{THESIS_KIND_LABEL[k]}</option>)}
                    </select>
                </label>
                {isNew && (
                    <label className="text-xs text-gray-500 space-y-1">狀態
                        <select className={field} value={t.status} onChange={e => {
                            const status = e.target.value as Thesis['status'];
                            setT({ ...t, status, ...(status === 'active' ? { openedAt: t.openedAt ?? localISODate() } : { openedAt: undefined }) });
                        }}>
                            {(['idea', 'watching', 'active'] as const).map(s => <option key={s} value={s}>{THESIS_STATUS_LABEL[s]}</option>)}
                        </select>
                    </label>
                )}
            </div>
            <label className="block text-xs text-gray-500 space-y-1">為什麼持有（什麼必須成立）
                <textarea className={`${field} min-h-[64px]`} value={t.statement} onChange={e => setT({ ...t, statement: e.target.value })} placeholder="例：配息連續十年成長，配息率 60% 以下，產業地位穩定" />
            </label>
            <label className="block text-xs text-gray-500 space-y-1">什麼情況代表看錯（具體、可以檢查）
                <textarea className={`${field} min-h-[48px]`} value={t.invalidation} onChange={e => setT({ ...t, invalidation: e.target.value })} placeholder="例：連續兩年減配，或配息率超過 100%" />
            </label>
            <div className="grid grid-cols-2 @md:grid-cols-4 gap-2">
                <Input label="目標價" type="number" step="any" value={t.targetPrice ?? ''} onChange={e => setT({ ...t, targetPrice: num(e.target.value) })} />
                <Input label="停損價" type="number" step="any" value={t.stopPrice ?? ''} onChange={e => setT({ ...t, stopPrice: num(e.target.value) })} />
                <Input label="目標占淨值 %" type="number" step="0.5" value={t.targetWeight !== undefined ? +(t.targetWeight * 100).toFixed(2) : ''}
                    onChange={e => { const v = num(e.target.value); setT({ ...t, targetWeight: v === undefined ? undefined : v / 100 }); }} />
                <Input label="每幾天檢討" type="number" step="1" min={1} value={t.reviewEveryDays}
                    onChange={e => { setDaysTouched(true); setT({ ...t, reviewEveryDays: Math.max(1, Math.round(Number(e.target.value) || 1)) }); }} />
            </div>
            {!isNew && t.nextReview && (
                <label className="text-xs text-gray-500 space-y-1 block w-40">下次檢討日
                    <input type="date" className={field} value={t.nextReview} onChange={e => e.target.value && setT({ ...t, nextReview: e.target.value })} />
                </label>
            )}
            {error && <div className="text-xs text-red-600 dark:text-red-400">{error}</div>}
            <div className="flex gap-2">
                <Button size="sm" onClick={submit}>儲存</Button>
                <Button size="sm" variant="secondary" onClick={onCancel}>取消</Button>
                {onDelete && <Button size="sm" variant="ghost" className="ml-auto text-red-600" onClick={onDelete}>刪除</Button>}
            </div>
        </div>
    );
};

const ReviewForm: React.FC<{ onSave: (v: ReviewVerdict, note: string) => void; onCancel: () => void }> = ({ onSave, onCancel }) => {
    const [verdict, setVerdict] = useState<ReviewVerdict>('OK');
    const [note, setNote] = useState('');
    return (
        <div className="rounded-md bg-gray-50 dark:bg-gray-700/40 p-2 space-y-2">
            <div className="text-xs text-gray-500">對照「看錯的條件」，現在的判斷是：</div>
            <div className="flex flex-wrap gap-1.5">
                {REVIEW_VERDICTS.map(v => (
                    <button key={v} onClick={() => setVerdict(v)}
                        className={`px-2 py-1 rounded text-xs font-medium ${verdict === v ? VERDICT_TONE[v] + ' ring-1 ring-current' : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-600'}`}>
                        {REVIEW_VERDICT_LABEL[v]}
                    </button>
                ))}
            </div>
            <textarea className={`${field} min-h-[48px]`} value={note} onChange={e => setNote(e.target.value)} placeholder="看到什麼、為什麼這樣判斷" />
            <div className="text-[11px] text-gray-500 dark:text-gray-400">照計畫：照原本週期再檢討；其他判斷兩週內再看一次。</div>
            <div className="flex gap-2">
                <Button size="sm" onClick={() => onSave(verdict, note)}>記錄檢討</Button>
                <Button size="sm" variant="secondary" onClick={onCancel}>取消</Button>
            </div>
        </div>
    );
};

const CloseForm: React.FC<{
    thesis: Thesis;
    holding: Holding | undefined;
    trades: Transaction[];
    realizedEvents: RealizedEvent[];
    fx: CurrentFx;
    today: string;
    onSave: (t: Thesis) => void;
    onCancel: () => void;
}> = ({ thesis, holding, trades, realizedEvents, fx, today, onSave, onCancel }) => {
    const amounts = usePrivacy();
    const canClose = canTransition(thesis.status, 'closed');
    const [status, setStatus] = useState<'closed' | 'invalidated'>(canClose && !holding ? 'closed' : 'invalidated');
    const [lessons, setLessons] = useState('');
    const [saving, setSaving] = useState(false);
    const preview = useMemo(() => closeOutcome(thesis, { trades, realizedEvents, fx, closeDate: today, lessons: '', remainingValueTWD: holding?.marketValueTWD }),
        [thesis, trades, realizedEvents, fx, today, holding]);

    const submit = async () => {
        setSaving(true);
        // Daily closes for MAE / MFE, only as far back as the thesis goes; a slow
        // source (TW monthly reports) is not waited for, and the outcome saves without them
        const days = preview.holdingDays ?? 365;
        const range = days <= 180 ? '6mo' : days <= 365 ? '1y' : days <= 730 ? '2y' : '5y';
        const series = await Promise.race([
            fetchHistoricalSeries(toYahooSymbol(thesis.ticker, thesis.market), range).catch(() => undefined),
            new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), 8000)),
        ]);
        const averageCost = holding?.averageCost ?? averageCostBefore(trades, thesis);
        const outcome = closeOutcome(thesis, { trades, realizedEvents, fx, closeDate: today, lessons, series, averageCost, remainingValueTWD: holding?.marketValueTWD });
        onSave({ ...transitionThesis(thesis, status, today), outcome });
    };

    return (
        <div className="rounded-md bg-gray-50 dark:bg-gray-700/40 p-2 space-y-2">
            <div className="flex flex-wrap gap-3 text-xs">
                {canClose && <label className="flex items-center gap-1"><input type="radio" checked={status === 'closed'} onChange={() => setStatus('closed')} />已結案（照計畫出場）</label>}
                <label className="flex items-center gap-1"><input type="radio" checked={status === 'invalidated'} onChange={() => setStatus('invalidated')} />論點失效</label>
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                論點期間已實現 {amounts.signedMoney(preview.realizedPLTWD, 'TWD')}，股利 {amounts.money(preview.dividendsTWD, 'TWD')}
                {preview.returnPct !== null ? `，報酬 ${formatPercent(preview.returnPct * 100)}` : ''}
                {preview.holdingDays !== null ? `，${preview.holdingDays} 天` : ''}
                {holding ? `。仍持有 ${amounts.qty(holding.quantity)} 股，結案不會賣出。` : '。'}
            </div>
            <textarea className={`${field} min-h-[64px]`} value={lessons} onChange={e => setLessons(e.target.value)} placeholder="學到什麼：哪裡判斷對、哪裡錯、下次會怎麼做" />
            <div className="flex gap-2">
                <Button size="sm" disabled={saving} onClick={submit}>{saving ? '計算中…' : '結案'}</Button>
                <Button size="sm" variant="secondary" onClick={onCancel}>取消</Button>
            </div>
        </div>
    );
};

/** Average cost of the shares bought during the thesis (for MAE / MFE after a full exit). */
function averageCostBefore(trades: Transaction[], thesis: Thesis): number | undefined {
    const buys = trades.filter(t => t.type === 'BUY' && t.market === thesis.market && t.ticker === thesis.ticker && (!thesis.openedAt || t.date >= thesis.openedAt));
    const qty = buys.reduce((s, t) => s + t.quantity, 0);
    return qty > 0 ? buys.reduce((s, t) => s + t.price * t.quantity + t.fee, 0) / qty : undefined;
}
