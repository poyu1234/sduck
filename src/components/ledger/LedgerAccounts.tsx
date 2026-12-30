import React, { useMemo, useState } from 'react';
import { Archive, Pencil, Plus, Scale, X } from 'lucide-react';
import type { AccountType, LedgerAccount, LedgerCurrency } from '../../types/ledger';
import type { Market } from '../../types';
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABEL, LEDGER_CURRENCIES } from '../../types/ledger';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { AmountInput } from '../ui/AmountInput';
import { accountLedger, currentRate, localTime } from '../../utils/ledger';
import { generateId } from '../../utils/id';
import { notify } from '../../utils/notify';
import { EntryList } from './EntryList';
import { LEDGER_ACCENT, currencyDigits, inputClass, labelClass } from './ledgerUi';

const MARKET_LABEL: Record<Market, string> = { TW: '台股', US: '美股', JP: '日股' };

/** Accounts by kind with balances; one opens its history, edit and reconcile tools. */
export const LedgerAccounts: React.FC = () => {
    const { accounts, balances, fx, stock } = useLedger();
    const amounts = usePrivacy();
    const [selected, setSelected] = useState<string | null>(null);
    const [editing, setEditing] = useState<LedgerAccount | 'new' | null>(null);
    const [showArchived, setShowArchived] = useState(false);

    const groups = ACCOUNT_TYPES.map(type => {
        const list = accounts.filter(a => a.type === type && (showArchived || !a.archived));
        const total = list.reduce((s, a) => s + (a.type === 'investment' && a.linkedMarket ? 0 : (balances.get(a.id) ?? 0) * currentRate(a.currency, fx)), 0);
        return { type, list, total };
    }).filter(g => g.list.length > 0);
    const archivedCount = accounts.filter(a => a.archived).length;
    const current = selected ? accounts.find(a => a.id === selected) : undefined;

    return (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
            <div className="xl:col-span-2 space-y-4">
                <div className="flex items-center gap-2">
                    <Button size="sm" className={LEDGER_ACCENT.button} onClick={() => setEditing('new')}><Plus size={14} className="mr-1" />新增帳戶</Button>
                    {archivedCount > 0 && (
                        <label className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1 ml-auto">
                            <input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} className="accent-emerald-600" />顯示已封存（{archivedCount}）
                        </label>
                    )}
                </div>
                {groups.map(g => (
                    <Card key={g.type} title={`${ACCOUNT_TYPE_LABEL[g.type]}`} action={g.type !== 'investment' || g.list.some(a => !a.linkedMarket) ? <span className="text-sm tabular-nums text-gray-600 dark:text-gray-300">{amounts.money(g.total, 'TWD')}</span> : undefined}>
                        <div className="-my-3 divide-y divide-gray-100 dark:divide-gray-700/60">
                            {g.list.map(a => {
                                const balance = balances.get(a.id) ?? 0;
                                const linked = a.type === 'investment' && a.linkedMarket;
                                const used = a.type === 'credit_card' && a.creditLimit ? Math.max(-balance, 0) / a.creditLimit : null;
                                return (
                                    <button key={a.id} onClick={() => setSelected(a.id)} className={`w-full text-left py-3 px-1 flex items-center gap-3 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700/40 ${selected === a.id ? 'bg-emerald-50/60 dark:bg-emerald-900/20' : ''}`}>
                                        <div className="min-w-0 flex-1">
                                            <div className={`text-sm font-medium truncate ${a.archived ? 'text-gray-500 dark:text-gray-400 line-through' : 'text-gray-900 dark:text-gray-100'}`}>{a.name}</div>
                                            <div className="text-xs text-gray-500 dark:text-gray-400">
                                                {[a.currency !== 'TWD' ? a.currency : '', linked ? `以${MARKET_LABEL[a.linkedMarket!]}市值計` : a.type === 'credit_card' ? (balance < 0 ? '未繳' : '無欠款') : ''].filter(Boolean).join('・')}
                                            </div>
                                            {used !== null && (
                                                <div className="h-1 mt-1 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                                                    <div className={`h-full ${used > 0.8 ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(used, 1) * 100}%` }} />
                                                </div>
                                            )}
                                        </div>
                                        <div className="text-right">
                                            {linked ? (
                                                <div className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">{amounts.money(stock.byMarket[a.linkedMarket!] ?? 0, 'TWD')}</div>
                                            ) : (
                                                <div className={`text-sm font-semibold tabular-nums ${balance < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-gray-900 dark:text-gray-100'}`}>{amounts.money(balance, a.currency, currencyDigits(a.currency))}</div>
                                            )}
                                            {!linked && a.currency !== 'TWD' && <div className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">{amounts.money(balance * currentRate(a.currency, fx), 'TWD')}</div>}
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </Card>
                ))}
                {accounts.length === 0 && <Card><div className="text-sm text-gray-500 dark:text-gray-400">還沒有帳戶。可以新增，或從 iCost 匯入時自動建立。</div></Card>}
            </div>

            <div className="xl:col-span-3">
                {editing ? (
                    <AccountEditor account={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
                ) : current ? (
                    <AccountDetail account={current} onEdit={() => setEditing(current)} onClose={() => setSelected(null)} />
                ) : (
                    <Card><div className="text-sm text-gray-500 dark:text-gray-400 py-8 text-center">選一個帳戶看明細、校正餘額或修改設定</div></Card>
                )}
            </div>
        </div>
    );
};

const AccountDetail: React.FC<{ account: LedgerAccount; onEdit: () => void; onClose: () => void }> = ({ account, onEdit, onClose }) => {
    const { entries, balances, fx, saveEntries, stock } = useLedger();
    // A market-linked account is worth what the stock mode says; its own entries are only cash in and out
    const linked = account.type === 'investment' ? account.linkedMarket : undefined;
    const amounts = usePrivacy();
    const rows = useMemo(() => accountLedger(account, entries, fx), [account, entries, fx]);
    const running = useMemo(() => new Map(rows.map(r => [r.entry.id, r.balance])), [rows]);
    const balance = balances.get(account.id) ?? 0;
    const [actual, setActual] = useState('');
    const [limit, setLimit] = useState(200);

    const reconcile = () => {
        const v = parseFloat(actual);
        if (!Number.isFinite(v)) { notify('請輸入實際餘額', { kind: 'warning' }); return; }
        const diff = Math.round((v - balance) * 100) / 100;
        if (Math.abs(diff) < 0.005) { notify('餘額一致，不需要校正', { kind: 'info' }); return; }
        saveEntries([{
            id: generateId(), time: localTime(), type: 'adjust', accountId: account.id, amount: diff, fee: 0, currency: account.currency,
            ...(account.currency !== 'TWD' ? { exchangeRate: fx[account.currency] } : {}),
            category: 'update balance', subcategory: '', counterparty: '', note: `對帳：實際 ${v}`, excludeFromBudget: false, createdAt: Date.now(),
        }], `已校正 ${account.name}（${diff > 0 ? '+' : ''}${diff}）`);
        setActual('');
    };

    return (
        <Card title={account.name} action={
            <div className="flex items-center gap-1">
                <Button size="sm" variant="ghost" onClick={onEdit}><Pencil size={14} className="mr-1" />設定</Button>
                <button onClick={onClose} className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600" aria-label="關閉"><X size={16} /></button>
            </div>
        }>
            <div className="flex flex-wrap items-end gap-4 mb-4">
                {linked ? (
                    <div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">{MARKET_LABEL[linked]}持股市值（投資模式）</div>
                        <div className="text-2xl font-bold tabular-nums text-gray-900 dark:text-white">{amounts.money(stock.byMarket[linked] ?? 0, 'TWD')}</div>
                        <div className="text-xs text-gray-500 dark:text-gray-400 max-w-md">這個帳戶的價值以投資模式的持股與報價為準；下面只列出轉進轉出的金流，不計算餘額。</div>
                    </div>
                ) : (
                <div>
                    <div className="text-xs text-gray-500 dark:text-gray-400">{ACCOUNT_TYPE_LABEL[account.type]}・目前餘額</div>
                    <div className={`text-2xl font-bold tabular-nums ${balance < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-gray-900 dark:text-white'}`}>{amounts.money(balance, account.currency, currencyDigits(account.currency))}</div>
                    {account.creditLimit !== undefined && <div className="text-xs text-gray-500">額度 {amounts.money(account.creditLimit, account.currency)}・可用 {amounts.money(account.creditLimit + Math.min(balance, 0), account.currency)}</div>}
                </div>
                )}
                {!linked && <div className="flex items-end gap-2 ml-auto">
                    <div className="w-36"><AmountInput label="對帳：實際餘額" value={actual} onChange={setActual} digits={currencyDigits(account.currency)} /></div>
                    <Button variant="secondary" onClick={reconcile} title="以餘額校正補上差額"><Scale size={14} className="mr-1" />校正</Button>
                </div>}
            </div>
            <EntryList
                entries={rows.slice(0, limit).map(r => r.entry)}
                showTime={false}
                trailing={linked ? undefined : e => <span className="text-xs tabular-nums text-gray-500 dark:text-gray-400" title="這筆之後的餘額">{amounts.money(running.get(e.id) ?? 0, account.currency, currencyDigits(account.currency))}</span>}
                empty="這個帳戶還沒有紀錄"
            />
            {rows.length > limit && <button onClick={() => setLimit(l => l + 200)} className={`mt-3 text-sm ${LEDGER_ACCENT.text}`}>再顯示 200 筆（共 {rows.length} 筆）</button>}
        </Card>
    );
};

const AccountEditor: React.FC<{ account: LedgerAccount | null; onDone: () => void }> = ({ account, onDone }) => {
    const { accounts, entries, setAccounts } = useLedger();
    const [name, setName] = useState(account?.name ?? '');
    const [type, setType] = useState<AccountType>(account?.type ?? 'bank');
    const [currency, setCurrency] = useState<LedgerCurrency>(account?.currency ?? 'TWD');
    const [opening, setOpening] = useState(String(account?.openingBalance ?? 0));
    const [limit, setLimit] = useState(account?.creditLimit !== undefined ? String(account.creditLimit) : '');
    const [market, setMarket] = useState<Market | ''>(account?.linkedMarket ?? '');
    const [note, setNote] = useState(account?.note ?? '');
    const used = account ? entries.filter(e => e.accountId === account.id || e.toAccountId === account.id).length : 0;

    const save = () => {
        if (!name.trim()) { notify('請填寫帳戶名稱', { kind: 'warning' }); return; }
        if (accounts.some(a => a.name === name.trim() && a.id !== account?.id)) { notify('已有同名的帳戶', { kind: 'warning' }); return; }
        const next: LedgerAccount = {
            id: account?.id ?? generateId(),
            name: name.trim(),
            type,
            currency,
            openingBalance: parseFloat(opening) || 0,
            ...(type === 'credit_card' && parseFloat(limit) > 0 ? { creditLimit: parseFloat(limit) } : {}),
            ...(type === 'investment' && market ? { linkedMarket: market } : {}),
            archived: account?.archived ?? false,
            sortOrder: account?.sortOrder ?? accounts.length,
            note,
            createdAt: account?.createdAt ?? Date.now(),
        };
        setAccounts(prev => (account ? prev.map(a => (a.id === account.id ? next : a)) : [...prev, next]));
        notify(account ? '已更新帳戶' : `已新增帳戶 ${next.name}`, { kind: 'success' });
        onDone();
    };

    const toggleArchive = () => {
        if (!account) return;
        setAccounts(prev => prev.map(a => (a.id === account.id ? { ...a, archived: !a.archived } : a)));
        notify(account.archived ? '已取消封存' : '已封存（紀錄與餘額都保留）', { kind: 'info' });
        onDone();
    };

    const remove = () => {
        if (!account || used > 0) return;
        setAccounts(prev => prev.filter(a => a.id !== account.id));
        notify(`已刪除帳戶 ${account.name}`, { kind: 'info' });
        onDone();
    };

    return (
        <Card title={account ? `設定：${account.name}` : '新增帳戶'}>
            <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Input label="名稱" value={name} onChange={e => setName(e.target.value)} />
                    <div>
                        <label className={labelClass}>類型</label>
                        <select value={type} onChange={e => setType(e.target.value as AccountType)} className={inputClass}>
                            {ACCOUNT_TYPES.map(t => <option key={t} value={t}>{ACCOUNT_TYPE_LABEL[t]}</option>)}
                        </select>
                    </div>
                    <div>
                        <label className={labelClass}>幣別</label>
                        <select value={currency} onChange={e => setCurrency(e.target.value as LedgerCurrency)} className={inputClass}>
                            {LEDGER_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                    </div>
                    <AmountInput label="期初餘額" value={opening} onChange={setOpening} digits={currencyDigits(currency)} hint="第一筆紀錄之前的餘額；信用卡欠款請填負數" />
                    {type === 'credit_card' && <AmountInput label="信用額度" value={limit} onChange={setLimit} digits={currencyDigits(currency)} />}
                    {type === 'investment' && (
                        <div>
                            <label className={labelClass}>以股票模式的市值計算</label>
                            <select value={market} onChange={e => setMarket(e.target.value as Market | '')} className={inputClass}>
                                <option value="">不連結（用記帳餘額）</option>
                                {(['TW', 'US', 'JP'] as const).map(m => <option key={m} value={m}>{MARKET_LABEL[m]}持股市值</option>)}
                            </select>
                        </div>
                    )}
                </div>
                <Input label="備註" value={note} onChange={e => setNote(e.target.value)} />
                <div className="flex flex-wrap items-center gap-2">
                    {account && <Button variant="ghost" size="sm" onClick={toggleArchive}><Archive size={14} className="mr-1" />{account.archived ? '取消封存' : '封存'}</Button>}
                    {account && used === 0 && <Button variant="ghost" size="sm" className="text-red-600" onClick={remove}>刪除</Button>}
                    {account && used > 0 && <span className="text-xs text-gray-500 dark:text-gray-400">有 {used} 筆紀錄，只能封存</span>}
                    <div className="flex-1" />
                    <Button variant="secondary" onClick={onDone}>取消</Button>
                    <Button className={LEDGER_ACCENT.button} onClick={save}>儲存</Button>
                </div>
            </div>
        </Card>
    );
};
