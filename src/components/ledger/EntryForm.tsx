import React, { useEffect, useMemo, useState } from 'react';
import { Trash2, UserPlus, X } from 'lucide-react';
import type { EntryType, LedgerCurrency, LedgerEntry } from '../../types/ledger';
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABEL, ENTRY_TYPE_LABEL, LEDGER_CURRENCIES } from '../../types/ledger';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { Input } from '../ui/Input';
import { AmountInput } from '../ui/AmountInput';
import { Button } from '../ui/Button';
import { categoryOptions, debtsByCounterparty, localTime } from '../../utils/ledger';
import { generateId } from '../../utils/id';
import { notify } from '../../utils/notify';
import { fetchHistoricalExchangeRate } from '../../services/api';
import { fxSymbolFor } from '../../utils/fx';
import { LEDGER_ACCENT, currencyDigits, inputClass, labelClass } from './ledgerUi';

type Kind = EntryType | 'split';
const NEW_KINDS: Kind[] = ['expense', 'income', 'transfer', 'split', 'lend', 'collect', 'borrow', 'repay'];
const KIND_LABEL: Record<Kind, string> = { ...ENTRY_TYPE_LABEL, split: '分帳' };
const KIND_HINT: Partial<Record<Kind, string>> = {
    lend: '幫別人付錢或借錢給對方，對方之後要還你。',
    collect: '對方把欠你的錢還給你。',
    borrow: '別人幫你付錢或借你錢，你之後要還。',
    repay: '你把欠對方的錢還給他。',
    split: '你先付了全部，記下自己的份額為支出，其他人的份額記為借出。',
    writeoff: '不經過帳戶結清借貸：正數把對方欠你的轉為自己的支出，負數把你欠對方的轉為收入。',
    adjust: '直接修正帳戶餘額（正數增加、負數減少）。',
    save: '放進存錢筒的金額（負數為取出），不影響帳戶餘額。',
};

/** Creation time of new entries (module level: impure, so not computed during render). */
const nowStamp = () => Date.now();
const nowParts = () => { const t = localTime(); return { date: t.slice(0, 10), time: t.slice(11, 16) }; };
const marketOf = (c: LedgerCurrency) => (c === 'USD' ? 'US' : 'JP') as 'US' | 'JP';

interface Participant { name: string; amount: string }

export const EntryForm: React.FC<{ initial: Partial<LedgerEntry> & { split?: boolean }; onClose: () => void }> = ({ initial, onClose }) => {
    const { accounts, accountById, entries, contacts, piggyBanks, fx, saveEntries, deleteEntries } = useLedger();
    const amounts = usePrivacy();
    const existing = initial.id ? entries.find(e => e.id === initial.id) : undefined;
    const [kind, setKind] = useState<Kind>(initial.split ? 'split' : initial.type ?? 'expense');

    // The account last used for this kind of entry is the default
    const lastAccount = (k: Kind) => [...entries].reverse().find(e => e.type === (k === 'split' ? 'expense' : k) && e.accountId && accountById.get(e.accountId) && !accountById.get(e.accountId)!.archived)?.accountId;
    const activeAccounts = accounts.filter(a => !a.archived);
    const start = nowParts();
    const [accountId, setAccountId] = useState(initial.accountId ?? lastAccount(kind) ?? activeAccounts[0]?.id ?? '');
    const [toAccountId, setToAccountId] = useState(initial.toAccountId ?? '');
    const [amount, setAmount] = useState(initial.amount !== undefined ? String(initial.amount) : '');
    const [currency, setCurrency] = useState<LedgerCurrency>(initial.currency ?? accountById.get(accountId)?.currency ?? 'TWD');
    const [rate, setRate] = useState(initial.exchangeRate !== undefined ? String(initial.exchangeRate) : '');
    const [rateTouched, setRateTouched] = useState(initial.exchangeRate !== undefined);
    const [fee, setFee] = useState(initial.fee ? String(initial.fee) : '');
    const [toAmount, setToAmount] = useState(initial.toAmount !== undefined ? String(initial.toAmount) : '');
    const [category, setCategory] = useState(initial.category ?? '');
    const [subcategory, setSubcategory] = useState(initial.subcategory ?? '');
    const [counterparty, setCounterparty] = useState(initial.counterparty ?? '');
    const [piggyBankId, setPiggyBankId] = useState(initial.piggyBankId ?? piggyBanks.find(p => !p.archived)?.id ?? '');
    const [date, setDate] = useState(initial.time?.slice(0, 10) ?? start.date);
    const [time, setTime] = useState(initial.time?.slice(11, 16) ?? start.time);
    const [note, setNote] = useState(initial.note ?? '');
    const [excludeFromBudget, setExcludeFromBudget] = useState(initial.excludeFromBudget ?? false);
    const [participants, setParticipants] = useState<Participant[]>([]);
    const [equalSplit, setEqualSplit] = useState(true);
    const [asGroup, setAsGroup] = useState('');

    const account = accountById.get(accountId);
    const toAccount = accountById.get(toAccountId);
    const needsAccount = ['expense', 'income', 'transfer', 'adjust', 'split'].includes(kind);
    const optionalAccount = ['lend', 'collect', 'borrow', 'repay'].includes(kind);
    const isDebt = ['lend', 'collect', 'borrow', 'repay', 'writeoff'].includes(kind);
    const catKind = kind === 'income' ? 'income' : 'expense';
    const cats = useMemo(() => categoryOptions(entries, catKind), [entries, catKind]);
    const subs = cats.find(c => c.category === category)?.subcategories ?? [];
    const people = useMemo(() => {
        const names = new Set([...contacts.filter(c => !c.archived).map(c => c.name), ...debtsByCounterparty(entries, fx).map(d => d.name)]);
        return [...names];
    }, [contacts, entries, fx]);
    const debt = useMemo(() => (counterparty ? debtsByCounterparty(entries, fx).find(d => d.name === counterparty) : undefined), [counterparty, entries, fx]);

    // A new entry follows the account's currency
    const chooseAccount = (id: string) => {
        setAccountId(id);
        const a = accountById.get(id);
        if (!existing && a) { setCurrency(a.currency); setRateTouched(false); }
    };

    // Foreign amounts: today's rate, or the historical one for older dates, until the user types one
    const [historical, setHistorical] = useState<{ key: string; rate: number } | null>(null);
    const rateKey = `${currency}|${date}`;
    useEffect(() => {
        if (currency === 'TWD') return;
        const daysAgo = (Date.parse(localTime().slice(0, 10)) - Date.parse(date)) / 86400000;
        if (!(daysAgo > 3)) return;
        let cancelled = false;
        fetchHistoricalExchangeRate(date, fxSymbolFor(marketOf(currency)))
            .then(r => { if (!cancelled && r) setHistorical({ key: `${currency}|${date}`, rate: Number(r.toFixed(4)) }); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, [currency, date]);
    const autoRate = currency === 'TWD' ? 1 : historical?.key === rateKey ? historical.rate : fx[currency];
    const rateValue = rateTouched ? rate : String(autoRate);

    const amountNum = parseFloat(amount);
    const feeNum = parseFloat(fee) || 0;
    const rateNum = parseFloat(rateValue);
    const crossCurrency = kind === 'transfer' && !!toAccount && toAccount.currency !== currency;
    const others = participants.filter(p => p.name.trim());
    const shareOf = (i: number) => {
        if (!equalSplit) return parseFloat(others[i]?.amount) || 0;
        // Whole units, cents for USD; the remainder stays with me
        const unit = currency === 'USD' ? 100 : 1;
        return Math.floor((amountNum || 0) * unit / (others.length + 1)) / unit;
    };
    const othersTotal = others.reduce((s, _, i) => s + shareOf(i), 0);
    const myShare = (amountNum || 0) - othersTotal;

    const timeStr = () => {
        const seconds = existing && existing.time.slice(0, 16) === `${date} ${time}` ? existing.time.slice(16) : ':00';
        return `${date} ${time}${seconds}`;
    };

    /** The entries to save, or what is missing; `stamp` is the creation time of new ones. */
    const build = (stamp: number): LedgerEntry[] | string => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return '請填寫日期與時間';
        const signed = ['adjust', 'save', 'writeoff'].includes(kind);
        if (!Number.isFinite(amountNum) || (signed ? amountNum === 0 : amountNum <= 0)) return '請填寫金額';
        if (needsAccount && !account) return '請選擇帳戶';
        if (kind === 'transfer' && (!toAccount || toAccountId === accountId)) return '請選擇不同的轉入帳戶';
        if (isDebt && !counterparty.trim()) return '請填寫對象';
        if (kind === 'save' && !piggyBankId) return '請選擇存錢筒';
        if (currency !== 'TWD' && !(rateNum > 0)) return '請填寫匯率';
        if (crossCurrency && !(parseFloat(toAmount) > 0)) return `請填寫轉入的 ${toAccount!.currency} 金額`;
        if (kind === 'transfer' && feeNum >= amountNum) return '手續費不能大於轉出金額';
        const base = {
            time: timeStr(),
            currency,
            ...(currency !== 'TWD' ? { exchangeRate: rateNum } : {}),
            fee: 0,
            category: '',
            subcategory: '',
            counterparty: '',
            note: note.trim(),
            excludeFromBudget: false,
        };
        if (kind === 'split') {
            if (others.length === 0) return '請加入一起分帳的人';
            if (myShare < 0) return '其他人的份額加起來超過總金額';
            const out: LedgerEntry[] = [];
            const label = `分帳：${others.map(p => p.name.trim()).join('、')}`;
            const splitNote = [note.trim(), label].filter(Boolean).join('；');
            if (myShare > 0) {
                out.push({ ...base, id: generateId(), createdAt: stamp, type: 'expense', accountId, amount: myShare, category: category.trim(), subcategory: subcategory.trim(), note: splitNote, excludeFromBudget });
            }
            if (asGroup.trim()) {
                out.push({ ...base, id: generateId(), createdAt: stamp + 1, type: 'lend', accountId, amount: othersTotal, counterparty: asGroup.trim(), category: category.trim(), note: splitNote });
            } else {
                others.forEach((p, i) => {
                    const share = shareOf(i);
                    if (share > 0) out.push({ ...base, id: generateId(), createdAt: stamp + 1 + i, type: 'lend', accountId, amount: share, counterparty: p.name.trim(), category: category.trim(), note: splitNote });
                });
            }
            return out;
        }
        const entry: LedgerEntry = {
            ...base,
            id: existing?.id ?? generateId(),
            createdAt: existing?.createdAt ?? stamp,
            type: kind,
            amount: amountNum,
            ...(needsAccount || (optionalAccount && accountId) ? { accountId } : {}),
            ...(kind === 'transfer' ? {
                toAccountId,
                fee: feeNum,
                toAmount: crossCurrency ? parseFloat(toAmount) : amountNum - feeNum,
                ...(crossCurrency ? { toCurrency: toAccount!.currency } : {}),
                category: existing?.category ?? (toAccount?.type === 'credit_card' ? 'repay' : 'transfer'),
            } : {}),
            ...(['expense', 'income', 'writeoff'].includes(kind) ? { category: category.trim(), subcategory: subcategory.trim() } : {}),
            ...(isDebt ? { counterparty: counterparty.trim() } : {}),
            ...(kind === 'save' ? { piggyBankId } : {}),
            ...(kind === 'expense' ? { excludeFromBudget } : {}),
            ...(existing ? (existing.importKey ? { importKey: existing.importKey } : {}) : initial.importKey ? { importKey: initial.importKey } : {}),
        };
        return [entry];
    };

    const save = () => {
        const result = build(nowStamp());
        if (typeof result === 'string') { notify(result, { kind: 'warning' }); return; }
        saveEntries(result, existing ? '已更新紀錄' : kind === 'split' ? `已記錄分帳（${result.length} 筆）` : `已記一筆${KIND_LABEL[kind]}`);
        onClose();
    };

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const accountSelect = (value: string, onChange: (v: string) => void, label: string, allowNone = false) => (
        <div>
            <label className={labelClass}>{label}</label>
            <select value={value} onChange={e => onChange(e.target.value)} className={inputClass}>
                {(allowNone || !value) && <option value="">{allowNone ? '（不經過帳戶）' : '請選擇'}</option>}
                {ACCOUNT_TYPES.map(type => {
                    const list = accounts.filter(a => a.type === type && (!a.archived || a.id === value));
                    return list.length === 0 ? null : (
                        <optgroup key={type} label={ACCOUNT_TYPE_LABEL[type]}>
                            {list.map(a => <option key={a.id} value={a.id}>{a.name}{a.currency !== 'TWD' ? `（${a.currency}）` : ''}</option>)}
                        </optgroup>
                    );
                })}
            </select>
        </div>
    );

    const kinds: Kind[] = existing ? [existing.type] : NEW_KINDS;

    return (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onClose}>
            <div
                role="dialog"
                aria-modal="true"
                aria-label={existing ? '編輯紀錄' : '記一筆'}
                onClick={e => e.stopPropagation()}
                className="w-full sm:max-w-lg max-h-[92vh] flex flex-col bg-white dark:bg-gray-800 rounded-t-2xl sm:rounded-2xl shadow-2xl border border-gray-200 dark:border-gray-700"
            >
                <div className="flex items-center justify-between px-5 pt-4 pb-2">
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{existing ? `編輯${KIND_LABEL[existing.type]}` : '記一筆'}</h2>
                    <button onClick={onClose} className="text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200" aria-label="關閉"><X size={20} /></button>
                </div>
                {!existing && (
                    <div className="px-5 pb-2 flex gap-1 overflow-x-auto">
                        {kinds.map(k => (
                            <button
                                key={k}
                                type="button"
                                onClick={() => setKind(k)}
                                aria-pressed={kind === k}
                                className={`px-3 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition-colors ${kind === k ? 'bg-emerald-600 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'}`}
                            >
                                {KIND_LABEL[k]}
                            </button>
                        ))}
                    </div>
                )}

                <div className="flex-1 overflow-y-auto px-5 py-3 space-y-4">
                    {KIND_HINT[kind] && <p className="text-xs text-gray-500 dark:text-gray-400">{KIND_HINT[kind]}</p>}

                    <div className="grid grid-cols-3 gap-3">
                        <div className="col-span-2">
                            <AmountInput
                                label={kind === 'transfer' ? '轉出金額（含手續費）' : kind === 'split' ? '總金額（你付的）' : '金額'}
                                autoFocus placeholder="可輸入算式，如 120+85"
                                value={amount} onChange={setAmount} digits={currencyDigits(currency)}
                                className="text-lg font-semibold placeholder:text-sm placeholder:font-normal"
                            />
                        </div>
                        <div>
                            <label className={labelClass}>幣別</label>
                            <select value={currency} onChange={e => { setCurrency(e.target.value as LedgerCurrency); setRateTouched(false); }} className={inputClass}>
                                {LEDGER_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                        </div>
                    </div>
                    {currency !== 'TWD' && (
                        <Input
                            label={`匯率（1 ${currency} = ? TWD）`} type="number" step="any" value={rateValue}
                            onChange={e => { setRate(e.target.value); setRateTouched(true); }}
                            hint={amountNum > 0 && rateNum > 0 ? `約 NT$${Math.round(amountNum * rateNum).toLocaleString()}` : undefined}
                        />
                    )}

                    {(needsAccount || optionalAccount) && kind !== 'transfer' && accountSelect(accountId, chooseAccount, kind === 'income' || kind === 'collect' || kind === 'borrow' ? '存入帳戶' : kind === 'adjust' ? '帳戶' : '付款帳戶', optionalAccount)}
                    {kind === 'transfer' && (
                        <div className="space-y-3">
                            <div className="grid grid-cols-2 gap-3">
                                {accountSelect(accountId, chooseAccount, '轉出帳戶')}
                                {accountSelect(toAccountId, setToAccountId, '轉入帳戶')}
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <AmountInput label="手續費" value={fee} onChange={setFee} digits={currencyDigits(currency)} />
                                {crossCurrency ? (
                                    <AmountInput label={`轉入金額（${toAccount!.currency}）`} value={toAmount} onChange={setToAmount} digits={currencyDigits(toAccount!.currency)} />
                                ) : (
                                    <div className="text-sm text-gray-500 dark:text-gray-400 self-end pb-2">
                                        對方收到 {amountNum > 0 ? amounts.money(amountNum - feeNum, currency, currency === 'USD' ? 2 : 0) : '-'}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {kind === 'save' && (
                        <div>
                            <label className={labelClass}>存錢筒</label>
                            <select value={piggyBankId} onChange={e => setPiggyBankId(e.target.value)} className={inputClass}>
                                {piggyBanks.filter(p => !p.archived || p.id === piggyBankId).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>
                        </div>
                    )}

                    {(['expense', 'income', 'split', 'writeoff'] as Kind[]).includes(kind) && (
                        <div className="space-y-2">
                            <label className={labelClass}>分類</label>
                            <div className="flex flex-wrap gap-1.5">
                                {cats.slice(0, 10).map(c => (
                                    <button
                                        key={c.category}
                                        type="button"
                                        onClick={() => { setCategory(c.category); setSubcategory(''); }}
                                        className={`px-2.5 py-1 rounded-md text-xs border transition-colors ${category === c.category ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:border-gray-400'}`}
                                    >
                                        {c.category}
                                    </button>
                                ))}
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <input list="ledger-categories" value={category} onChange={e => setCategory(e.target.value)} placeholder="分類" aria-label="分類" className={inputClass} />
                                <input list="ledger-subcategories" value={subcategory} onChange={e => setSubcategory(e.target.value)} placeholder="子分類（選填）" aria-label="子分類" className={inputClass} />
                            </div>
                            <datalist id="ledger-categories">{cats.map(c => <option key={c.category} value={c.category} />)}</datalist>
                            <datalist id="ledger-subcategories">{subs.map(s => <option key={s} value={s} />)}</datalist>
                            {subs.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                    {subs.slice(0, 8).map(s => (
                                        <button key={s} type="button" onClick={() => setSubcategory(s)} className={`px-2 py-0.5 rounded text-[11px] ${subcategory === s ? 'bg-emerald-600 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}>{s}</button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {isDebt && (
                        <div>
                            <Input label="對象（個人或團體）" list="ledger-people" value={counterparty} onChange={e => setCounterparty(e.target.value)} placeholder="名字或團體，例如 日本旅行" />
                            <datalist id="ledger-people">{people.map(p => <option key={p} value={p} />)}</datalist>
                            {debt && Math.abs(debt.balance) >= 1 && (
                                <div className="text-xs text-gray-500 dark:text-gray-400 mt-1 flex items-center gap-2">
                                    {debt.balance > 0 ? `${debt.name} 目前欠你 ${amounts.money(debt.balance, 'TWD')}` : `你目前欠 ${debt.name} ${amounts.money(-debt.balance, 'TWD')}`}
                                    {!amount && (kind === 'collect' || kind === 'repay' || kind === 'writeoff') && (
                                        <button type="button" className={LEDGER_ACCENT.text} onClick={() => setAmount(String(Math.round(Math.abs(debt.balance))))}>帶入</button>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    {kind === 'split' && (
                        <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 space-y-2">
                            <div className="flex items-center justify-between">
                                <span className="text-sm font-medium text-gray-700 dark:text-gray-300">一起分帳的人</span>
                                <label className="text-xs text-gray-500 flex items-center gap-1">
                                    <input type="checkbox" checked={equalSplit} onChange={e => setEqualSplit(e.target.checked)} className="accent-emerald-600" /> 平均分攤
                                </label>
                            </div>
                            {participants.map((p, i) => (
                                <div key={i} className="flex items-center gap-2">
                                    <input list="ledger-people" value={p.name} onChange={e => setParticipants(ps => ps.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder="名字" aria-label={`第 ${i + 1} 人`} autoFocus={i === participants.length - 1 && !p.name} className={inputClass} />
                                    {equalSplit
                                        ? <span className="w-24 text-right text-sm tabular-nums text-gray-600 dark:text-gray-300">{p.name.trim() ? amounts.money(shareOf(others.indexOf(p)), currency) : '-'}</span>
                                        : <AmountInput bare boxClassName="w-24 shrink-0" value={p.amount} onChange={v => setParticipants(ps => ps.map((x, j) => (j === i ? { ...x, amount: v } : x)))} digits={currencyDigits(currency)} placeholder="份額" aria-label={`第 ${i + 1} 人的份額`} className={inputClass} />}
                                    <button type="button" onClick={() => setParticipants(ps => ps.filter((_, j) => j !== i))} className="text-gray-500 dark:text-gray-400 hover:text-red-500" aria-label="移除"><Trash2 size={14} /></button>
                                </div>
                            ))}
                            <div className="flex flex-wrap items-center gap-2">
                                <button type="button" onClick={() => setParticipants(ps => [...ps, { name: '', amount: '' }])} className={`text-sm flex items-center gap-1 ${LEDGER_ACCENT.text}`}><UserPlus size={14} /> 加一個人</button>
                                {contacts.filter(c => c.kind === 'group' && c.members.length > 0).map(g => (
                                    <button key={g.id} type="button" onClick={() => setParticipants(g.members.map(m => ({ name: m, amount: '' })))} className="text-xs px-2 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">帶入「{g.name}」成員</button>
                                ))}
                            </div>
                            <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                                <span>記在團體名下（選填）</span>
                                <input list="ledger-people" value={asGroup} onChange={e => setAsGroup(e.target.value)} placeholder="例如 日本旅行" aria-label="團體名稱" className={`${inputClass} py-1 text-xs flex-1`} />
                            </div>
                            <div className="text-sm text-gray-700 dark:text-gray-200 tabular-nums">
                                你的份額 <span className="font-semibold">{amounts.money(myShare, currency)}</span>
                                ，借出 {amounts.money(othersTotal, currency)}{asGroup.trim() ? `（給 ${asGroup.trim()}）` : ''}
                            </div>
                        </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                        <Input label="日期" type="date" value={date} onChange={e => setDate(e.target.value)} />
                        <Input label="時間" type="time" value={time} onChange={e => setTime(e.target.value)} />
                    </div>
                    <Input label="備註" value={note} onChange={e => setNote(e.target.value)} placeholder="店家、用途…" />
                    {(kind === 'expense' || kind === 'split') && (
                        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                            <input type="checkbox" checked={excludeFromBudget} onChange={e => setExcludeFromBudget(e.target.checked)} className="accent-emerald-600" />
                            不計入預算（房租、學費、一次性大額支出）
                        </label>
                    )}
                    {existing?.importKey && !/^(bank|recurring):/.test(existing.importKey) && <p className="text-[11px] text-gray-500 dark:text-gray-400">這筆是從 iCost 匯入的；修改後再次匯入同一份檔案不會覆蓋它。</p>}
                </div>

                <div className="flex items-center gap-2 px-5 py-3 border-t border-gray-100 dark:border-gray-700">
                    {existing && (
                        <Button variant="ghost" size="sm" className="text-red-600 dark:text-red-400" onClick={() => { deleteEntries([existing.id]); onClose(); }}>
                            <Trash2 size={14} className="mr-1" /> 刪除
                        </Button>
                    )}
                    <div className="flex-1" />
                    <Button variant="secondary" onClick={onClose}>取消</Button>
                    <Button className={LEDGER_ACCENT.button} onClick={save}>儲存</Button>
                </div>
            </div>
        </div>
    );
};
