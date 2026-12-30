import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { Card } from '../ui/Card';
import { Input } from '../ui/Input';
import { AmountInput } from '../ui/AmountInput';
import {
    CURRENCY_SYMBOL, FREQUENCY_UNIT, LEDGER_CURRENCIES, RECURRING_FREQUENCIES,
    type LedgerCurrency, type LedgerRecurring, type RecurringFrequency,
} from '../../types/ledger';
import { categoryOptions, debtsByCounterparty } from '../../utils/ledger';
import { monthlyEquivalentTWD, nextOccurrence, occurrencesBetween, recurringSummary, scheduleLabel, splitShares } from '../../utils/ledgerRecurring';
import { generateId } from '../../utils/id';
import { notify } from '../../utils/notify';
import { LEDGER_ACCENT, currencyDigits, inputClass, labelClass } from './ledgerUi';
import { RecurringInbox } from './RecurringInbox';

interface Draft {
    id: string | null;
    name: string;
    type: LedgerRecurring['type'];
    amount: string;
    currency: LedgerCurrency;
    accountId: string;
    category: string;
    subcategory: string;
    note: string;
    excludeFromBudget: boolean;
    frequency: RecurringFrequency;
    interval: string;
    startDate: string;
    endDate: string;
    shares: { name: string; amount: string }[];
    /** New rules: don't ask about occurrences before today */
    skipPast: boolean;
}

// Called from event handlers only (the React compiler flags Date.now() inside a component body)
const nowStamp = () => Date.now();

const FREQUENCY_LABEL: Record<RecurringFrequency, string> = { weekly: '每週', monthly: '每月', yearly: '每年' };

const toDraft = (r: LedgerRecurring | null, today: string): Draft => r ? {
    id: r.id, name: r.name, type: r.type, amount: String(r.amount), currency: r.currency, accountId: r.accountId ?? '',
    category: r.category, subcategory: r.subcategory, note: r.note, excludeFromBudget: r.excludeFromBudget,
    frequency: r.frequency, interval: String(r.interval), startDate: r.startDate, endDate: r.endDate ?? '',
    shares: r.shares.map(s => ({ name: s.name, amount: String(s.amount) })), skipPast: true,
} : {
    id: null, name: '', type: 'expense', amount: '', currency: 'TWD', accountId: '', category: '', subcategory: '', note: '',
    excludeFromBudget: false, frequency: 'monthly', interval: '1', startDate: today, endDate: '', shares: [], skipPast: true,
};

/** 固定收支: salary, rent, subscriptions — what is due, the rules, and their form. */
export const LedgerRecurringView: React.FC = () => {
    const { recurring, setRecurring, accounts, accountById, entries, contacts, fx, today } = useLedger();
    const amounts = usePrivacy();
    const [draft, setDraft] = useState<Draft | null>(null);
    const summary = useMemo(() => recurringSummary(recurring, fx, today), [recurring, fx, today]);
    const cats = useMemo(() => categoryOptions(entries, draft?.type ?? 'expense'), [entries, draft?.type]);
    const people = useMemo(() => [...new Set([...contacts.filter(c => !c.archived).map(c => c.name), ...debtsByCounterparty(entries, fx).map(d => d.name)])], [contacts, entries, fx]);
    const openAccounts = accounts.filter(a => !a.archived && !a.linkedMarket);
    const sorted = useMemo(() => [...recurring].sort((a, b) => Number(b.active) - Number(a.active) || a.type.localeCompare(b.type) * -1 || a.name.localeCompare(b.name)), [recurring]);

    const draftAmount = parseFloat(draft?.amount ?? '') || 0;
    const draftShares = (draft?.shares ?? []).map(s => ({ name: s.name.trim(), amount: parseFloat(s.amount) || 0 })).filter(s => s.name && s.amount > 0);
    const draftOthers = draftShares.reduce((s, x) => s + x.amount, 0);

    const save = () => {
        if (!draft) return;
        const interval = Math.round(Number(draft.interval));
        const problem = !draft.name.trim() ? '請填寫名稱'
            : !(draftAmount > 0) ? '金額要大於 0'
            : !Number.isInteger(interval) || interval < 1 ? '間隔要是 1 以上的整數'
            : !/^\d{4}-\d{2}-\d{2}$/.test(draft.startDate) ? '請選擇第一次的日期'
            : draft.endDate && draft.endDate < draft.startDate ? '結束日不能早於第一次的日期'
            : draft.type === 'expense' && draftOthers > draftAmount + 1e-6 ? '幫別人付的份額合計超過總金額'
            : null;
        if (problem) { notify(problem, { kind: 'warning' }); return; }
        const existing = draft.id ? recurring.find(r => r.id === draft.id) : undefined;
        const rule: LedgerRecurring = {
            id: existing?.id ?? generateId(),
            name: draft.name.trim(),
            type: draft.type,
            amount: draftAmount,
            currency: draft.currency,
            ...(draft.accountId ? { accountId: draft.accountId } : {}),
            category: draft.category.trim(),
            subcategory: draft.subcategory.trim(),
            note: draft.note.trim(),
            excludeFromBudget: draft.type === 'expense' && draft.excludeFromBudget,
            frequency: draft.frequency,
            interval,
            startDate: draft.startDate,
            ...(draft.endDate ? { endDate: draft.endDate } : {}),
            shares: draft.type === 'expense' ? draftShares : [],
            active: existing?.active ?? true,
            createdAt: existing?.createdAt ?? nowStamp(),
        };
        // A changed schedule keeps what was already answered; a new rule can start asking from today
        const kept = existing?.lastDate;
        const past = !existing && draft.skipPast ? occurrencesBetween(rule, undefined, today, 5000).filter(d => d < today).pop() : undefined;
        const lastDate = kept ?? past;
        const next = lastDate ? { ...rule, lastDate } : rule;
        setRecurring(prev => (existing ? prev.map(r => (r.id === next.id ? next : r)) : [...prev, next]));
        notify(existing ? `已更新 ${next.name}` : `已新增 ${next.name}，${nextOccurrence(next, lastDate ?? '0000-00-00') ?? '—'} 到期時會詢問是否記錄`, { kind: 'success' });
        setDraft(null);
    };

    const remove = (rule: LedgerRecurring) => {
        setRecurring(prev => prev.filter(r => r.id !== rule.id));
        notify(`已刪除 ${rule.name}（已記錄的明細不受影響）`, {
            kind: 'info', duration: 6000,
            action: { label: '復原', onClick: () => setRecurring(prev => (prev.some(r => r.id === rule.id) ? prev : [...prev, rule])) },
        });
    };
    const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(d => (d ? { ...d, [key]: value } : d));

    return (
        <div className="space-y-6 max-w-4xl">
            <RecurringInbox />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                    { label: '每月固定收入', value: summary.incomeTWD },
                    { label: '每月固定支出（自己負擔）', value: summary.expenseTWD },
                    { label: '固定收支後每月剩餘', value: summary.incomeTWD - summary.expenseTWD },
                ].map(t => (
                    <div key={t.label} className="rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3">
                        <div className="text-xs text-gray-500 dark:text-gray-400">{t.label}</div>
                        <div className="text-xl font-bold tabular-nums text-gray-900 dark:text-white">{amounts.money(t.value, 'TWD')}</div>
                    </div>
                ))}
            </div>

            <Card title="固定收支" action={!draft && (
                <button onClick={() => setDraft(toDraft(null, today))} className={`flex items-center gap-1 px-3 py-1.5 rounded-md text-sm ${LEDGER_ACCENT.button}`}><Plus size={15} />新增</button>
            )}>
                {draft && (
                    <div className="@container mb-5 rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-900/10 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                            <div className="text-sm font-semibold text-gray-800 dark:text-gray-100">{draft.id ? '編輯固定收支' : '新增固定收支'}</div>
                            <button onClick={() => setDraft(null)} className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600" aria-label="取消"><X size={16} /></button>
                        </div>
                        <div className="flex gap-1 rounded-lg bg-gray-100 dark:bg-gray-700 p-0.5 w-fit" role="group" aria-label="類型">
                            {(['expense', 'income'] as const).map(t => (
                                <button key={t} onClick={() => set('type', t)} aria-pressed={draft.type === t}
                                    className={`px-4 py-1 text-sm rounded-md ${draft.type === t ? 'bg-white dark:bg-gray-600 shadow font-medium text-emerald-700 dark:text-emerald-300' : 'text-gray-500 dark:text-gray-400'}`}>
                                    {t === 'expense' ? '固定支出' : '固定收入'}
                                </button>
                            ))}
                        </div>
                        <div className="grid grid-cols-1 @md:grid-cols-2 gap-3">
                            <Input label="名稱" value={draft.name} onChange={e => set('name', e.target.value)} placeholder={draft.type === 'income' ? '例如 薪資' : '例如 房租、Netflix'} className="focus:ring-emerald-500" />
                            <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-2">
                                <AmountInput label={draft.type === 'expense' ? '每次金額（你付的全部）' : '每次金額'} value={draft.amount} onChange={v => set('amount', v)} digits={currencyDigits(draft.currency)} className="focus:ring-emerald-500" />
                                <div>
                                    <label className={labelClass} htmlFor="recurring-currency">幣別</label>
                                    <select id="recurring-currency" value={draft.currency} onChange={e => set('currency', e.target.value as LedgerCurrency)} className={inputClass}>
                                        {LEDGER_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                                    </select>
                                </div>
                            </div>
                            <div>
                                <label className={labelClass} htmlFor="recurring-account">{draft.type === 'income' ? '入帳帳戶' : '扣款帳戶'}</label>
                                <select id="recurring-account" value={draft.accountId} onChange={e => set('accountId', e.target.value)} className={inputClass}>
                                    <option value="">不指定</option>
                                    {openAccounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                                </select>
                            </div>
                            <div>
                                <Input label="分類" list="recurring-categories" value={draft.category} onChange={e => set('category', e.target.value)} placeholder={draft.type === 'income' ? '例如 薪資' : '例如 訂閱'} className="focus:ring-emerald-500" />
                                <datalist id="recurring-categories">{cats.map(c => <option key={c.category} value={c.category} />)}</datalist>
                            </div>
                            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
                                <div>
                                    <label className={labelClass} htmlFor="recurring-frequency">週期</label>
                                    <select id="recurring-frequency" value={draft.frequency} onChange={e => set('frequency', e.target.value as RecurringFrequency)} className={inputClass}>
                                        {RECURRING_FREQUENCIES.map(f => <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>)}
                                    </select>
                                </div>
                                <Input label={`每幾${FREQUENCY_UNIT[draft.frequency]}一次`} type="number" min="1" step="1" value={draft.interval} onChange={e => set('interval', e.target.value)} className="focus:ring-emerald-500" />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                                <Input label="第一次的日期" type="date" value={draft.startDate} onChange={e => set('startDate', e.target.value)} className="focus:ring-emerald-500" />
                                <Input label="結束日（選填）" type="date" value={draft.endDate} onChange={e => set('endDate', e.target.value)} className="focus:ring-emerald-500" />
                            </div>
                        </div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">
                            {/^\d{4}-\d{2}-\d{2}$/.test(draft.startDate) && Number(draft.interval) >= 1 && <>排程：{scheduleLabel({ frequency: draft.frequency, interval: Math.round(Number(draft.interval)), startDate: draft.startDate })}。之後每一期都跟第一次同一天（月底會自動調整）。</>}
                        </div>

                        {draft.type === 'expense' && (
                            <div className="rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 space-y-2">
                                <div className="flex items-center justify-between">
                                    <div className="text-sm font-medium text-gray-700 dark:text-gray-200">幫別人付的份額（共用帳號、合租）</div>
                                    <button onClick={() => set('shares', [...draft.shares, { name: '', amount: '' }])} className={`text-xs ${LEDGER_ACCENT.text}`}>＋ 加一個人</button>
                                </div>
                                {draft.shares.length === 0 && <div className="text-xs text-gray-500 dark:text-gray-400">沒有的話留空。有的話，記錄時會把他們的份額記成「借出」，剩下的才算你的支出。</div>}
                                {draft.shares.map((s, i) => (
                                    <div key={i} className="grid grid-cols-[minmax(0,1fr)_7rem_auto] gap-2 items-end">
                                        <Input aria-label="對象" list="recurring-people" value={s.name} placeholder="名字或團體" onChange={e => set('shares', draft.shares.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className="py-1.5 focus:ring-emerald-500" />
                                        <AmountInput aria-label="金額" value={s.amount} placeholder="金額" onChange={v => set('shares', draft.shares.map((x, j) => (j === i ? { ...x, amount: v } : x)))} digits={currencyDigits(draft.currency)} className="py-1.5 focus:ring-emerald-500" />
                                        <button onClick={() => set('shares', draft.shares.filter((_, j) => j !== i))} className="p-2 text-gray-500 dark:text-gray-400 hover:text-red-500" aria-label="移除"><Trash2 size={15} /></button>
                                    </div>
                                ))}
                                <datalist id="recurring-people">{people.map(p => <option key={p} value={p} />)}</datalist>
                                {draftShares.length > 0 && (
                                    <div className={`text-xs ${draftOthers > draftAmount + 1e-6 ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'}`}>
                                        你付 {CURRENCY_SYMBOL[draft.currency]}{draftAmount.toLocaleString()}：自己負擔 {CURRENCY_SYMBOL[draft.currency]}{Math.max(0, draftAmount - draftOthers).toLocaleString()}，別人欠你 {CURRENCY_SYMBOL[draft.currency]}{draftOthers.toLocaleString()}
                                    </div>
                                )}
                            </div>
                        )}

                        <Input label="備註（選填）" value={draft.note} onChange={e => set('note', e.target.value)} className="focus:ring-emerald-500" />
                        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-gray-700 dark:text-gray-300">
                            {draft.type === 'expense' && (
                                <label className="flex items-center gap-2"><input type="checkbox" checked={draft.excludeFromBudget} onChange={e => set('excludeFromBudget', e.target.checked)} className="rounded text-emerald-600 focus:ring-emerald-500" />不計入預算（房租、學費這類）</label>
                            )}
                            {!draft.id && draft.startDate < today && (
                                <label className="flex items-center gap-2"><input type="checkbox" checked={draft.skipPast} onChange={e => set('skipPast', e.target.checked)} className="rounded text-emerald-600 focus:ring-emerald-500" />今天以前的不用補記</label>
                            )}
                            <div className="ml-auto flex gap-2">
                                <button onClick={() => setDraft(null)} className="px-3 py-1.5 rounded-md text-sm border border-gray-300 dark:border-gray-600">取消</button>
                                <button onClick={save} className={`px-4 py-1.5 rounded-md text-sm ${LEDGER_ACCENT.button}`}>儲存</button>
                            </div>
                        </div>
                    </div>
                )}

                {sorted.length === 0 && !draft ? (
                    <div className="text-sm text-gray-500 dark:text-gray-400 py-6 text-center">
                        還沒有固定收支。把薪資、房租、訂閱加進來，到期時會問你要不要記錄，不會自動記帳。
                    </div>
                ) : (
                    <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                        {sorted.map(r => {
                            // the earliest occurrence not answered yet (it may already be due)
                            const next = r.active ? nextOccurrence(r, r.lastDate ?? '0000-00-00') : null;
                            const { shares, mine } = splitShares(r, r.amount);
                            const account = r.accountId ? accountById.get(r.accountId) : undefined;
                            return (
                                <li key={r.id} className={`py-3 flex flex-wrap items-center gap-x-3 gap-y-1 ${r.active ? '' : 'opacity-50'}`}>
                                    <div className="min-w-0 flex-1 basis-56">
                                        <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
                                            {r.name}
                                            <span className={`ml-2 text-[11px] font-normal rounded px-1 ${r.type === 'income' ? 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'}`}>{r.type === 'income' ? '收入' : '支出'}</span>
                                            {!r.active && <span className="ml-1 text-[11px] font-normal text-gray-500">已暫停</span>}
                                        </div>
                                        <div className="text-xs text-gray-500 dark:text-gray-400">
                                            {scheduleLabel(r)}{account ? `・${account.name}` : ''}{r.category ? `・${r.category}` : ''}
                                            {next ? (next <= today ? `・${next} 已到期` : `・下次 ${next}`) : r.active ? '・已結束' : ''}
                                        </div>
                                        {shares.length > 0 && (
                                            <div className="text-xs text-amber-700 dark:text-amber-400">自己 {amounts.money(mine, r.currency)}，代付 {shares.map(s => `${s.name} ${amounts.money(s.amount, r.currency)}`).join('、')}</div>
                                        )}
                                    </div>
                                    <div className="text-right">
                                        <div className={`text-sm font-semibold tabular-nums ${r.type === 'income' ? 'text-sky-600 dark:text-sky-400' : 'text-gray-900 dark:text-gray-100'}`}>{r.type === 'income' ? '+' : '−'}{amounts.money(r.amount, r.currency)}</div>
                                        <div className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">約每月 {amounts.money(monthlyEquivalentTWD(r, fx), 'TWD')}</div>
                                    </div>
                                    <div className="flex items-center gap-1">
                                        <button onClick={() => setRecurring(prev => prev.map(x => (x.id === r.id ? { ...x, active: !x.active } : x)))} className="px-2 py-1 text-xs rounded border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300">{r.active ? '暫停' : '啟用'}</button>
                                        <button onClick={() => setDraft(toDraft(r, today))} className="p-1.5 text-gray-500 dark:text-gray-400 hover:text-emerald-600" aria-label={`編輯 ${r.name}`}><Pencil size={15} /></button>
                                        <button onClick={() => remove(r)} className="p-1.5 text-gray-500 dark:text-gray-400 hover:text-red-500" aria-label={`刪除 ${r.name}`}><Trash2 size={15} /></button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                )}
                <p className="mt-3 text-[11px] text-gray-500 dark:text-gray-400">
                    * 到期時會出現在這裡和總覽，並跳出提醒；按「記錄」才會寫入明細（金額可以先改），「略過」則這一期不記。外幣以記錄當下的匯率換算。
                </p>
            </Card>
        </div>
    );
};
