import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Plus, Users } from 'lucide-react';
import type { LedgerContact } from '../../types/ledger';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { AmountInput } from '../ui/AmountInput';
import { debtsByCounterparty, localTime, sortEntries, type DebtSummary } from '../../utils/ledger';
import { generateId } from '../../utils/id';
import { notify } from '../../utils/notify';
import { EntryList } from './EntryList';
import { LEDGER_ACCENT, inputClass, fieldClass } from './ledgerUi';

const DAY_MS = 86400000;

/** What each person or group owes me and what I owe them. */
export const LedgerDebts: React.FC = () => {
    const { entries, contacts, fx, today, openEntry, setContacts } = useLedger();
    const amounts = usePrivacy();
    const [showSettled, setShowSettled] = useState(false);
    const [open, setOpen] = useState<string | null>(null);
    const debts = useMemo(() => debtsByCounterparty(entries, fx), [entries, fx]);
    const contactOf = new Map(contacts.map(c => [c.name, c]));
    const shown = debts.filter(d => (showSettled || Math.abs(d.balance) >= 1) && !(contactOf.get(d.name)?.archived && Math.abs(d.balance) < 1));
    const owedToMe = debts.filter(d => d.balance > 0).reduce((s, d) => s + d.balance, 0);
    const iOwe = -debts.filter(d => d.balance < 0).reduce((s, d) => s + d.balance, 0);

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Summary label="別人欠我" value={amounts.money(owedToMe, 'TWD')} sub={`${debts.filter(d => d.balance >= 1).length} 個對象`} />
                <Summary label="我欠別人" value={amounts.money(iOwe, 'TWD')} sub={`${debts.filter(d => d.balance <= -1).length} 個對象`} />
                <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 flex flex-col gap-2 justify-center">
                    <Button className={LEDGER_ACCENT.button} onClick={() => openEntry({ type: 'lend' })}><Plus size={14} className="mr-1" />記借出／借入</Button>
                    <Button variant="secondary" onClick={() => openEntry({ split: true })}><Users size={14} className="mr-1" />分帳</Button>
                </div>
            </div>

            <Card title="借貸對象" action={
                <label className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1">
                    <input type="checkbox" checked={showSettled} onChange={e => setShowSettled(e.target.checked)} className="accent-emerald-600" />顯示已結清
                </label>
            }>
                {shown.length === 0 ? <div className="text-sm text-gray-500 dark:text-gray-400">{debts.length === 0 ? '還沒有借貸紀錄' : '目前沒有未結清的借貸'}</div> : (
                    <div className="-my-2 divide-y divide-gray-100 dark:divide-gray-700/60">
                        {shown.map(d => (
                            <DebtRow
                                key={d.name}
                                debt={d}
                                contact={contactOf.get(d.name)}
                                expanded={open === d.name}
                                onToggle={() => setOpen(open === d.name ? null : d.name)}
                                daysIdle={Math.round((Date.parse(today) - Date.parse(d.lastTime.slice(0, 10))) / DAY_MS)}
                                onSaveContact={c => setContacts(prev => [...prev.filter(x => x.id !== c.id && x.name !== c.name), c])}
                            />
                        ))}
                    </div>
                )}
            </Card>
        </div>
    );
};

const Summary: React.FC<{ label: string; value: string; sub: string }> = ({ label, value, sub }) => (
    <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4">
        <div className="text-xs text-gray-500 dark:text-gray-400">{label}</div>
        <div className="text-2xl font-bold tabular-nums text-gray-900 dark:text-white">{value}</div>
        <div className="text-xs text-gray-500 dark:text-gray-400">{sub}</div>
    </div>
);

const DebtRow: React.FC<{
    debt: DebtSummary;
    contact?: LedgerContact;
    expanded: boolean;
    onToggle: () => void;
    daysIdle: number;
    onSaveContact: (c: LedgerContact) => void;
}> = ({ debt: d, contact, expanded, onToggle, daysIdle, onSaveContact }) => {
    const { entries, openEntry, saveEntries } = useLedger();
    const amounts = usePrivacy();
    const history = useMemo(() => sortEntries(entries.filter(e => e.counterparty === d.name && ['lend', 'collect', 'borrow', 'repay', 'writeoff'].includes(e.type))).reverse(), [entries, d.name]);
    const [writeoff, setWriteoff] = useState<{ amount: string; category: string } | null>(null);
    const [members, setMembers] = useState(contact?.members.join('、') ?? '');
    const owesMe = d.balance > 0;
    const settled = Math.abs(d.balance) < 1;
    const amount = Math.round(Math.abs(d.balance));

    const saveWriteoff = () => {
        const v = parseFloat(writeoff?.amount ?? '');
        if (!(v > 0)) { notify('請填寫金額', { kind: 'warning' }); return; }
        saveEntries([{
            id: generateId(), time: localTime(), type: 'writeoff', amount: owesMe ? v : -v, fee: 0, currency: 'TWD',
            category: owesMe ? writeoff!.category.trim() : '', subcategory: '', counterparty: d.name,
            note: owesMe ? '自己負擔的部分' : '對方不用還', excludeFromBudget: false, createdAt: Date.now(),
        }], owesMe ? `已把 ${v} 轉為自己的支出` : `已把 ${v} 轉為收入`);
        setWriteoff(null);
    };

    const saveContact = (patch: Partial<LedgerContact>) => onSaveContact({
        id: contact?.id ?? generateId(), name: d.name, kind: contact?.kind ?? 'person',
        members: contact?.members ?? [], archived: contact?.archived ?? false, note: contact?.note ?? '', createdAt: contact?.createdAt ?? Date.now(), ...patch,
    });

    return (
        <div className="py-3">
            <div className="flex items-center gap-3">
                <button onClick={onToggle} className="flex items-center gap-2 min-w-0 flex-1 text-left" aria-expanded={expanded}>
                    {expanded ? <ChevronUp size={14} className="text-gray-500 dark:text-gray-400 shrink-0" /> : <ChevronDown size={14} className="text-gray-500 dark:text-gray-400 shrink-0" />}
                    <div className="min-w-0">
                        <div className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                            {d.name}
                            {contact?.kind === 'group' && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300">團體</span>}
                        </div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">
                            最後往來 {d.lastTime.slice(0, 10)}{daysIdle >= 90 && !settled ? `（${daysIdle} 天前）` : ''}・{d.count} 筆
                        </div>
                    </div>
                </button>
                <div className="text-right shrink-0">
                    <div className={`text-sm font-semibold tabular-nums ${settled ? 'text-gray-500 dark:text-gray-400' : owesMe ? 'text-amber-600 dark:text-amber-400' : 'text-orange-600 dark:text-orange-400'}`}>
                        {settled ? '已結清' : `${owesMe ? '欠我' : '我欠'} ${amounts.money(Math.abs(d.balance), 'TWD')}`}
                    </div>
                </div>
                {!settled && (
                    <div className="flex gap-1 shrink-0">
                        <Button size="sm" variant="secondary" onClick={() => openEntry({ type: owesMe ? 'collect' : 'repay', counterparty: d.name, amount })}>{owesMe ? '收回' : '還款'}</Button>
                        <Button size="sm" variant="ghost" onClick={() => setWriteoff(writeoff ? null : { amount: String(amount), category: '' })} title={owesMe ? '對方不用還：轉為自己的支出' : '不用還了：轉為收入'}>結清</Button>
                    </div>
                )}
            </div>

            {writeoff && (
                <div className="mt-2 ml-6 rounded-md bg-gray-50 dark:bg-gray-700/40 p-3 text-sm space-y-2">
                    <div className="text-xs text-gray-500 dark:text-gray-400">
                        {owesMe ? '把對方不用還的部分（例如自己的份額）轉為自己的支出，會計入當月支出與預算。' : '對方表示不用還：轉為收入。'}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <AmountInput bare boxClassName="w-28" digits={0} value={writeoff.amount} onChange={v => setWriteoff({ ...writeoff, amount: v })} aria-label="結清金額" className={inputClass} />
                        {owesMe && <input value={writeoff.category} onChange={e => setWriteoff({ ...writeoff, category: e.target.value })} placeholder="支出分類，例如 travel" aria-label="支出分類" className={`${fieldClass} w-44`} list="ledger-categories" />}
                        <Button size="sm" className={LEDGER_ACCENT.button} onClick={saveWriteoff}>確定</Button>
                        <Button size="sm" variant="ghost" onClick={() => setWriteoff(null)}>取消</Button>
                    </div>
                </div>
            )}

            {expanded && (
                <div className="mt-3 ml-6 space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-gray-500 dark:text-gray-400">
                        <span>借出 <b className="tabular-nums text-gray-700 dark:text-gray-200">{amounts.money(d.lent, 'TWD')}</b></span>
                        <span>收回 <b className="tabular-nums text-gray-700 dark:text-gray-200">{amounts.money(d.collected, 'TWD')}</b></span>
                        <span>借入 <b className="tabular-nums text-gray-700 dark:text-gray-200">{amounts.money(d.borrowed, 'TWD')}</b></span>
                        <span>還款 <b className="tabular-nums text-gray-700 dark:text-gray-200">{amounts.money(d.repaid, 'TWD')}</b></span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                        <label className="flex items-center gap-1 text-gray-600 dark:text-gray-300">
                            <input type="checkbox" checked={contact?.kind === 'group'} onChange={e => saveContact({ kind: e.target.checked ? 'group' : 'person' })} className="accent-emerald-600" />這是團體（旅行、社團、合租…）
                        </label>
                        {contact?.kind === 'group' && (
                            <>
                                <input value={members} onChange={e => setMembers(e.target.value)} onBlur={() => saveContact({ members: members.split(/[、,，\s]+/).map(s => s.trim()).filter(Boolean) })} placeholder="成員，用頓號分隔" aria-label="團體成員" className={`${inputClass} py-1 text-xs flex-1 min-w-[10rem]`} />
                            </>
                        )}
                        {settled && (
                            <button onClick={() => saveContact({ archived: !contact?.archived })} className="text-gray-500 hover:text-gray-700 underline">{contact?.archived ? '取消隱藏' : '已結清，從列表隱藏'}</button>
                        )}
                    </div>
                    <EntryList entries={history} showTime={false} />
                </div>
            )}
        </div>
    );
};
