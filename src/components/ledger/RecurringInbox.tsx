import React, { useMemo, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { pendingRecurring, recurringEntries, splitShares, type PendingRecurring } from '../../utils/ledgerRecurring';
import { currentRate } from '../../utils/ledger';
import { generateId } from '../../utils/id';
import { notify } from '../../utils/notify';
import { Card } from '../ui/Card';
import { AmountInput } from '../ui/AmountInput';
import { CURRENCY_SYMBOL } from '../../types/ledger';
import { currencyDigits, inputClass, LEDGER_ACCENT, weekdayOf } from './ledgerUi';

// Called from event handlers only (the React compiler flags Date.now() inside a component body)
const nowStamp = () => Date.now();

/**
 * Due fixed income / expenses, each waiting for an answer: record it (the
 * amount can be changed first — a salary or a bill is rarely identical) or
 * skip it. Occurrences of one rule are answered oldest first, since the rule
 * only remembers the last one handled.
 */
export const RecurringInbox: React.FC<{ compact?: boolean; onManage?: () => void }> = ({ compact = false, onManage }) => {
    const { recurring, setRecurring, saveEntries, accountById, fx, today } = useLedger();
    const amounts = usePrivacy();
    const pending = useMemo(() => pendingRecurring(recurring, today), [recurring, today]);
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    if (pending.length === 0) return null;

    const firstOfRule = new Map<string, string>();
    pending.forEach(p => { if (!firstOfRule.has(p.rule.id)) firstOfRule.set(p.rule.id, p.id); });
    const amountOf = (p: PendingRecurring) => {
        const v = parseFloat(drafts[p.id] ?? '');
        return Number.isFinite(v) && v > 0 ? v : p.rule.amount;
    };
    const markHandled = (p: PendingRecurring) => setRecurring(prev => prev.map(r => (r.id === p.rule.id && (!r.lastDate || r.lastDate < p.date) ? { ...r, lastDate: p.date } : r)));

    const record = (p: PendingRecurring) => {
        const amount = amountOf(p);
        const others = splitShares(p.rule, amount);
        if (p.rule.type === 'expense' && others.shares.reduce((s, x) => s + x.amount, 0) > amount + 1e-6) {
            notify('金額小於幫別人付的份額合計，請先調整金額或到固定收支修改分攤', { kind: 'warning' });
            return;
        }
        const entries = recurringEntries(p.rule, p.date, { amount, id: generateId, now: nowStamp(), exchangeRate: currentRate(p.rule.currency, fx) });
        saveEntries(entries);
        markHandled(p);
        const lent = entries.filter(e => e.type === 'lend');
        notify(`已記錄 ${p.rule.name}（${p.date}）${lent.length > 0 ? `，並記下 ${lent.map(e => e.counterparty).join('、')} 欠你的份額` : ''}`, { kind: 'success' });
    };
    const skip = (p: PendingRecurring) => {
        const before = p.rule.lastDate;
        markHandled(p);
        notify(`已略過 ${p.rule.name}（${p.date}）`, {
            kind: 'info',
            duration: 6000,
            action: { label: '復原', onClick: () => setRecurring(prev => prev.map(r => (r.id === p.rule.id ? { ...r, lastDate: before } : r))) },
        });
    };

    const shown = compact ? pending.slice(0, 4) : pending;
    return (
        <Card
            title={`固定收支到期（${pending.length}）`}
            action={onManage && <button onClick={onManage} className={`text-sm ${LEDGER_ACCENT.text} hover:underline`}>管理固定收支 →</button>}
        >
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                {shown.map(p => {
                    const waiting = firstOfRule.get(p.rule.id) !== p.id;
                    const { shares, mine } = splitShares(p.rule, amountOf(p));
                    const account = p.rule.accountId ? accountById.get(p.rule.accountId) : undefined;
                    return (
                        <li key={p.id} className="py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
                            <CalendarClock size={16} className={p.rule.type === 'income' ? 'text-sky-500' : 'text-gray-500 dark:text-gray-400'} />
                            <div className="min-w-0 flex-1 basis-48">
                                <div className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                                    {p.rule.name}
                                    <span className={`ml-2 text-[11px] font-normal rounded px-1 ${p.rule.type === 'income' ? 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'}`}>{p.rule.type === 'income' ? '收入' : '支出'}</span>
                                </div>
                                <div className="text-xs text-gray-500 dark:text-gray-400">
                                    {p.date}（{weekdayOf(p.date)}）{account ? `・${account.name}` : '・未指定帳戶'}
                                    {shares.length > 0 && <>・自己 {amounts.money(mine, p.rule.currency)}，代付 {shares.map(s => `${s.name} ${amounts.money(s.amount, p.rule.currency)}`).join('、')}</>}
                                </div>
                            </div>
                            <label className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
                                {CURRENCY_SYMBOL[p.rule.currency]}
                                <AmountInput
                                    bare boxClassName="w-28" digits={currencyDigits(p.rule.currency)} aria-label={`${p.rule.name} 金額`}
                                    value={drafts[p.id] ?? String(p.rule.amount)}
                                    onChange={v => setDrafts(d => ({ ...d, [p.id]: v }))}
                                    disabled={waiting || amounts.hidden}
                                    className={`${inputClass} py-1 text-right tabular-nums ${amounts.hidden ? 'text-transparent' : ''}`}
                                />
                            </label>
                            <div className="flex gap-1.5">
                                <button onClick={() => record(p)} disabled={waiting} title={waiting ? '先處理這一項較早的那一期' : undefined}
                                    className={`px-3 py-1.5 rounded-md text-sm disabled:opacity-40 ${LEDGER_ACCENT.button}`}>記錄</button>
                                <button onClick={() => skip(p)} disabled={waiting}
                                    className="px-3 py-1.5 rounded-md text-sm border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 disabled:opacity-40">略過</button>
                            </div>
                        </li>
                    );
                })}
            </ul>
            {pending.length > shown.length && onManage && (
                <button onClick={onManage} className={`mt-2 text-xs ${LEDGER_ACCENT.text}`}>還有 {pending.length - shown.length} 筆 →</button>
            )}
        </Card>
    );
};
