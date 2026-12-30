import React, { useMemo, useState } from 'react';
import { Archive, PiggyBank as PiggyIcon, Plus } from 'lucide-react';
import type { LedgerCurrency, PiggyBank } from '../../types/ledger';
import { LEDGER_CURRENCIES } from '../../types/ledger';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { AmountInput } from '../ui/AmountInput';
import { localTime, piggyProgress, sortEntries } from '../../utils/ledger';
import { generateId } from '../../utils/id';
import { notify } from '../../utils/notify';
import { EntryList } from './EntryList';
import { LEDGER_ACCENT, currencyDigits, inputClass, labelClass } from './ledgerUi';

/** Savings goals: money set aside (save entries) or a dedicated account's balance. */
export const PiggyBanks: React.FC = () => {
    const { piggyBanks } = useLedger();
    const [editing, setEditing] = useState<PiggyBank | 'new' | null>(null);
    const [showArchived, setShowArchived] = useState(false);
    const list = piggyBanks.filter(p => showArchived || !p.archived);

    return (
        <div className="space-y-6">
            <div className="flex items-center gap-2">
                <Button size="sm" className={LEDGER_ACCENT.button} onClick={() => setEditing('new')}><Plus size={14} className="mr-1" />新增存錢筒</Button>
                {piggyBanks.some(p => p.archived) && (
                    <label className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1 ml-auto">
                        <input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} className="accent-emerald-600" />顯示已封存
                    </label>
                )}
            </div>
            {editing && <PiggyEditor piggy={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
            {list.length === 0 && !editing && (
                <Card><div className="text-sm text-gray-500 dark:text-gray-400">
                    存錢筒是為某個目標（旅行、換電腦、緊急預備金）預留的錢。可以從帳戶「存入」金額（錢還在原帳戶，只是被標記起來），或直接指定一個專用帳戶，存錢筒金額就是它的餘額。
                </div></Card>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
                {list.map(p => <PiggyCard key={p.id} piggy={p} onEdit={() => setEditing(p)} />)}
            </div>
        </div>
    );
};

const PiggyCard: React.FC<{ piggy: PiggyBank; onEdit: () => void }> = ({ piggy, onEdit }) => {
    const { entries, balances, accounts, fx, today, saveEntries } = useLedger();
    const amounts = usePrivacy();
    const progress = useMemo(() => piggyProgress(piggy, entries, balances, accounts, fx, today), [piggy, entries, balances, accounts, fx, today]);
    const linked = piggy.accountId ? accounts.find(a => a.id === piggy.accountId) : undefined;
    const history = useMemo(() => sortEntries(entries.filter(e => e.type === 'save' && e.piggyBankId === piggy.id)).reverse(), [entries, piggy.id]);
    const [amount, setAmount] = useState('');
    const [showHistory, setShowHistory] = useState(false);
    const digits = currencyDigits(piggy.currency);

    const move = (sign: 1 | -1) => {
        const v = parseFloat(amount);
        if (!(v > 0)) { notify('請填寫金額', { kind: 'warning' }); return; }
        saveEntries([{
            id: generateId(), time: localTime(), type: 'save', piggyBankId: piggy.id, amount: sign * v, fee: 0, currency: piggy.currency,
            ...(piggy.currency !== 'TWD' ? { exchangeRate: fx[piggy.currency] } : {}),
            category: '', subcategory: '', counterparty: '', note: '', excludeFromBudget: false, createdAt: Date.now(),
        }], `${sign > 0 ? '存入' : '取出'} ${piggy.name} ${v}`);
        setAmount('');
    };

    return (
        <Card className={piggy.archived ? 'opacity-60' : ''}>
            <div className="flex items-start gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${LEDGER_ACCENT.soft}`}><PiggyIcon size={20} /></div>
                <div className="min-w-0 flex-1">
                    <div className="font-semibold text-gray-900 dark:text-white truncate">{piggy.name}</div>
                    <div className="text-xs text-gray-500 dark:text-gray-400">
                        目標 {amounts.money(piggy.target, piggy.currency, digits)}{piggy.targetDate && `・${piggy.targetDate} 前`}
                        {linked && `・跟著「${linked.name}」餘額`}
                    </div>
                </div>
                <button onClick={onEdit} className="text-xs text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">編輯</button>
            </div>
            <div className="mt-4">
                <div className="flex items-baseline justify-between">
                    <span className="text-2xl font-bold tabular-nums text-gray-900 dark:text-white">{amounts.money(progress.saved, piggy.currency, digits)}</span>
                    <span className="text-sm tabular-nums text-gray-500">{Math.round(progress.ratio * 100)}%</span>
                </div>
                <div className="h-2.5 mt-1.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                    <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.min(progress.ratio, 1) * 100}%` }} />
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mt-1.5">
                    {progress.remaining <= 0 ? '已達成目標' : <>還差 {amounts.money(progress.remaining, piggy.currency, digits)}{progress.perMonth !== null && `，每月需存 ${amounts.money(progress.perMonth, piggy.currency, digits)}`}</>}
                </div>
            </div>
            {!linked && !piggy.archived && (
                <div className="mt-4 flex items-center gap-2">
                    <AmountInput bare boxClassName="flex-1 min-w-0" digits={digits} value={amount} onChange={setAmount} placeholder={`金額（${piggy.currency}）`} aria-label={`${piggy.name} 金額`} className={`${inputClass} py-1.5`} />
                    <Button size="sm" className={LEDGER_ACCENT.button} onClick={() => move(1)}>存入</Button>
                    <Button size="sm" variant="secondary" onClick={() => move(-1)}>取出</Button>
                </div>
            )}
            {history.length > 0 && (
                <div className="mt-3">
                    <button onClick={() => setShowHistory(s => !s)} className={`text-xs ${LEDGER_ACCENT.text}`}>{showHistory ? '收起紀錄' : `存取紀錄（${history.length}）`}</button>
                    {showHistory && <EntryList entries={history} showTime={false} />}
                </div>
            )}
        </Card>
    );
};

const PiggyEditor: React.FC<{ piggy: PiggyBank | null; onDone: () => void }> = ({ piggy, onDone }) => {
    const { accounts, setPiggyBanks } = useLedger();
    const [name, setName] = useState(piggy?.name ?? '');
    const [target, setTarget] = useState(piggy ? String(piggy.target) : '');
    const [currency, setCurrency] = useState<LedgerCurrency>(piggy?.currency ?? 'TWD');
    const [targetDate, setTargetDate] = useState(piggy?.targetDate ?? '');
    const [accountId, setAccountId] = useState(piggy?.accountId ?? '');
    const [note, setNote] = useState(piggy?.note ?? '');

    const save = () => {
        const t = parseFloat(target);
        if (!name.trim() || !(t > 0)) { notify('請填寫名稱與目標金額', { kind: 'warning' }); return; }
        const next: PiggyBank = {
            id: piggy?.id ?? generateId(), name: name.trim(), target: t, currency,
            ...(targetDate ? { targetDate } : {}), ...(accountId ? { accountId } : {}),
            archived: piggy?.archived ?? false, note, createdAt: piggy?.createdAt ?? Date.now(),
        };
        setPiggyBanks(prev => (piggy ? prev.map(p => (p.id === piggy.id ? next : p)) : [...prev, next]));
        notify(piggy ? '已更新存錢筒' : `已新增存錢筒 ${next.name}`, { kind: 'success' });
        onDone();
    };

    return (
        <Card title={piggy ? `編輯：${piggy.name}` : '新增存錢筒'}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input label="名稱" value={name} onChange={e => setName(e.target.value)} placeholder="例如 2027 日本旅行" />
                <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2"><AmountInput label="目標金額" value={target} onChange={setTarget} digits={currencyDigits(currency)} /></div>
                    <div>
                        <label className={labelClass}>幣別</label>
                        <select value={currency} onChange={e => setCurrency(e.target.value as LedgerCurrency)} className={inputClass}>
                            {LEDGER_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                    </div>
                </div>
                <Input label="目標日期（選填）" type="date" value={targetDate} onChange={e => setTargetDate(e.target.value)} />
                <div>
                    <label className={labelClass}>專用帳戶（選填）</label>
                    <select value={accountId} onChange={e => setAccountId(e.target.value)} className={inputClass}>
                        <option value="">不指定：用「存入／取出」記錄</option>
                        {accounts.filter(a => !a.archived || a.id === accountId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                </div>
                <div className="sm:col-span-2"><Input label="備註" value={note} onChange={e => setNote(e.target.value)} /></div>
            </div>
            <div className="flex items-center gap-2 mt-4">
                {piggy && (
                    <Button variant="ghost" size="sm" onClick={() => { setPiggyBanks(prev => prev.map(p => (p.id === piggy.id ? { ...p, archived: !p.archived } : p))); onDone(); }}>
                        <Archive size={14} className="mr-1" />{piggy.archived ? '取消封存' : '封存'}
                    </Button>
                )}
                <div className="flex-1" />
                <Button variant="secondary" onClick={onDone}>取消</Button>
                <Button className={LEDGER_ACCENT.button} onClick={save}>儲存</Button>
            </div>
        </Card>
    );
};
