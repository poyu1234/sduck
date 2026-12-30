import React, { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Pencil, Trash2 } from 'lucide-react';
import type { LedgerAccount, LedgerEntry } from '../../types/ledger';
import { ACCOUNT_TYPE_LABEL, ENTRY_TYPE_LABEL } from '../../types/ledger';
import { useLedger } from '../../hooks/useLedger';
import { useKept } from '../../hooks/useKept';
import { usePrivacy } from '../../hooks/usePrivacy';
import { parseBankWithAI } from '../../services/ai';
import { categoryOptions, dayOf } from '../../utils/ledger';
import { notify } from '../../utils/notify';
import { generateId } from '../../utils/id';
import { bankEntry, checkBankStatement, suggestBankEntry, type BankDraft, type BankLine, type LedgerOnly } from '../../utils/bankCheck';
import { parseBankTable, type BankRow } from '../../utils/statementTable';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { StatementReader } from './StatementReader';
import { currencyDigits, fieldClass, LEDGER_ACCENT } from './ledgerUi';

const CHECKABLE: LedgerAccount['type'][] = ['bank', 'e_wallet', 'credit_card'];
const nowStamp = () => Date.now();

const REASON: Record<LedgerOnly['reason'], string> = {
    duplicate: '可能重複記了',
    pending: '可能還沒入帳',
    adjust: '餘額校正：把漏記的補上後，這筆通常就該刪掉',
    unknown: '存摺上找不到，可能記錯金額、日期或帳戶',
};

interface Choice { include?: boolean; draft?: Partial<BankDraft> }

/** 存摺對帳: a bank's transaction list against one account, line by line. */
export const BankCheckView: React.FC = () => {
    const { accounts, accountById, entries, fx, saveEntries, deleteEntries, openEntry, openTrade, deleteTrade } = useLedger();
    const amounts = usePrivacy();
    const options = useMemo(() => accounts.filter(a => !a.archived && CHECKABLE.includes(a.type)), [accounts]);
    const [accountId, setAccountId] = useKept('check:bank:account', '');
    const account = accountById.get(accountId) ?? options[0];
    const [rows, setRows] = useKept<BankRow[] | null>('check:bank', null);
    const [choices, setChoices] = useKept<Record<string, Choice>>('check:bank:choices', {});
    const [showMatched, setShowMatched] = useState(false);

    const check = useMemo(() => (rows && account ? checkBankStatement({ account, rows, entries, fx }) : null), [rows, account, entries, fx]);
    const cats = useMemo(() => ({ expense: categoryOptions(entries, 'expense'), income: categoryOptions(entries, 'income') }), [entries]);
    const missing = useMemo(() => (check && account ? check.bankOnly.map(line => {
        const key = `${account.id}:${line.index}`;
        const choice = choices[key] ?? {};
        const { draft, invest } = suggestBankEntry(line, account, accounts, entries);
        return { key, line, invest, draft: { ...draft, ...choice.draft }, include: choice.include ?? !invest };
    }) : []), [check, account, choices, accounts, entries]);

    if (!account) return <Card><p className="text-sm text-gray-600 dark:text-gray-300">還沒有可以對帳的帳戶。先到「帳戶」新增銀行帳戶、電子票證或信用卡。</p></Card>;

    const money = (v: number) => amounts.money(v, account.currency, currencyDigits(account.currency));
    const signed = (v: number) => amounts.signedMoney(v, account.currency, currencyDigits(account.currency));
    const choose = (key: string, next: Choice) => setChoices(prev => ({ ...prev, [key]: { ...prev[key], ...next, draft: { ...prev[key]?.draft, ...next.draft } } }));
    const flip = (list: BankRow[]) => list.map(r => ({ ...r, in: r.out, out: r.in }));
    const read = (list: BankRow[]) => {
        // A card bill lists purchases as plain positive amounts
        const purchases = account.type === 'credit_card' && list.every(r => r.balance === null) && list.filter(r => r.in > 0).length > list.length / 2;
        setChoices({});
        setRows(purchases ? flip(list) : list);
    };
    const toAdd = missing.filter(m => m.include);
    const makeEntry = (m: typeof missing[number], i: number): LedgerEntry => bankEntry(m.line, check!.bankOnly, account, m.draft, fx, { id: generateId(), createdAt: nowStamp() + i });
    const addAll = () => {
        const added = toAdd.map(makeEntry);
        saveEntries(added);
        notify(`已補記 ${added.length} 筆到 ${account.name}`, { kind: 'success', duration: 8000, action: { label: '復原', onClick: () => deleteEntries(added.map(e => e.id)) } });
        setChoices({});
    };
    const differs = check?.matches.filter(m => m.kind === 'amount_differs') ?? [];
    const matchedLines = check ? check.matches.reduce((s, m) => s + m.bank.length, 0) - differs.length : 0;
    const gap = check?.closing ? Math.round((check.closing.ledger - check.closing.bank) * 100) / 100 : null;
    const startGap = check?.opening ? Math.round((check.opening.ledger - check.opening.bank) * 100) / 100 : null;
    const clean = !!check && missing.length === 0 && differs.length === 0 && check.ledgerOnly.length === 0;

    return (
        <div className="space-y-4">
            <Card title="存摺或帳戶明細">
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                    從網路銀行複製交易明細貼上，或上傳 CSV、Excel、PDF、存摺照片。檔案在這台電腦上讀取，逐筆和這個帳戶的紀錄比對；你按下補記或刪除之前，不會改動任何資料。
                </p>
                <label className="flex items-center gap-2 mb-3 text-sm text-gray-700 dark:text-gray-300">對帳帳戶
                    <select value={account.id} onChange={e => { setAccountId(e.target.value); setRows(null); setChoices({}); }} className={`${fieldClass} py-1.5`}>
                        {options.map(a => <option key={a.id} value={a.id}>{a.name}（{ACCOUNT_TYPE_LABEL[a.type]}{a.currency !== 'TWD' ? `・${a.currency}` : ''}）</option>)}
                    </select>
                </label>
                <StatementReader
                    label="存摺明細內容"
                    placeholder={'交易日期\t摘要\t支出金額\t存入金額\t餘額\n2026/12/01\t轉帳\t1,015\t\t…'}
                    parse={parseBankTable}
                    parseWithAI={parseBankWithAI}
                    onRead={read}
                    action={rows ? '換這份' : '開始比對'}
                />
            </Card>

            {check && (
                <Card title="比對結果" action={(
                    <span className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                        {check.from} 到 {check.to}・{rows!.length} 筆
                        {!check.closing && <button onClick={() => { setChoices({}); setRows(prev => prev && flip(prev)); }} className="text-emerald-700 dark:text-emerald-400">收支方向相反</button>}
                    </span>
                )}>
                    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                        {([['對上', matchedLines], ['存摺有、帳上沒有', missing.length], ['金額不同', differs.length], ['帳上有、存摺沒有', check.ledgerOnly.length]] as const).map(([label, n]) => (
                            <div key={label}><dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt><dd className="text-lg font-semibold tabular-nums text-gray-900 dark:text-white">{n} 筆</dd></div>
                        ))}
                    </dl>
                    {check.closing && gap !== null && startGap !== null && (
                        <div className="mt-3 pt-3 border-t border-gray-100 dark:border-gray-700/60 text-sm text-gray-700 dark:text-gray-300">
                            {gap === 0
                                ? <p className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400"><CheckCircle2 size={16} />{check.to} 的餘額一致：{money(check.closing.bank)}</p>
                                : <p>{check.to} 餘額：存摺 {money(check.closing.bank)}，帳上 {money(check.closing.ledger)}，相差 <strong className="font-semibold whitespace-nowrap text-gray-900 dark:text-white">{signed(gap)}</strong></p>}
                            {startGap !== 0 && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">其中 {signed(startGap)} 在 {check.from} 之前就有了，要用更早的明細才找得到原因。</p>}
                        </div>
                    )}
                    {check.breaks.length > 0 && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">存摺有 {check.breaks.length} 處餘額接不起來（{check.breaks.slice(0, 3).map(i => check.matches.flatMap(m => m.bank).concat(check.bankOnly).find(b => b.index === i)?.date).join('、')}），可能少貼了幾列或有數字讀錯。</p>}
                    {clean && <p className="mt-3 flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400"><CheckCircle2 size={18} />每一筆都對得上</p>}
                </Card>
            )}

            {missing.length > 0 && (
                <Card title={`存摺有、帳上沒有（${missing.length}）`} action={<Button size="sm" className={LEDGER_ACCENT.button} disabled={toAdd.length === 0} onClick={addAll}>補記勾選的 {toAdd.length} 筆</Button>}>
                    <datalist id="bank-expense">{cats.expense.map(c => <option key={c.category} value={c.category} />)}</datalist>
                    <datalist id="bank-income">{cats.income.map(c => <option key={c.category} value={c.category} />)}</datalist>
                    <div className="divide-y divide-gray-100 dark:divide-gray-700/60">
                        {missing.map((m, i) => (
                            <div key={m.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
                                <label className="flex items-center gap-3 min-w-0 flex-1 basis-56 cursor-pointer">
                                    <input type="checkbox" className="accent-emerald-600 shrink-0" checked={m.include} disabled={!!m.invest} onChange={e => choose(m.key, { include: e.target.checked })} />
                                    <LineText line={m.line} />
                                </label>
                                {m.invest
                                    ? <span className="basis-full sm:basis-64 text-xs text-gray-600 dark:text-gray-300">{m.invest}</span>
                                    : m.draft.type === 'transfer'
                                        ? <span className="flex items-center gap-1 w-36 text-xs text-gray-600 dark:text-gray-300 truncate">{m.draft.fromAccountId ? <>{accountById.get(m.draft.fromAccountId)?.name}<ArrowRight size={11} />這裡</> : <>轉到<ArrowRight size={11} />{accountById.get(m.draft.toAccountId ?? '')?.name}</>}</span>
                                        : <input list={m.draft.type === 'income' ? 'bank-income' : 'bank-expense'} value={m.draft.category} placeholder="分類" aria-label={`${m.line.date} ${m.line.description} 的分類`}
                                            onChange={e => choose(m.key, { draft: { category: e.target.value, subcategory: '' } })} className={`${fieldClass} w-36 py-1 px-2 text-xs`} />}
                                <span className="ml-auto flex items-center justify-end gap-2">
                                <span className="min-w-24 text-right text-sm font-medium tabular-nums text-gray-900 dark:text-gray-100">{signed(m.line.amount)}</span>
                                {m.invest
                                    ? <button onClick={() => openTrade({ type: /股息|股利|配息|除息|債息/.test(m.line.description) ? 'DIVIDEND' : m.line.amount < 0 ? 'BUY' : 'SELL', market: account.currency === 'USD' ? 'US' : account.currency === 'JPY' ? 'JP' : 'TW', ticker: '', quantity: 0, date: m.line.date })} className="text-xs text-blue-600 dark:text-blue-400">補交易</button>
                                    : <button onClick={() => { const { id: _id, createdAt: _at, ...draft } = makeEntry(m, i); openEntry(draft); }} aria-label={`編輯後補記 ${m.line.date} ${m.line.description}`} title="編輯後補記" className="p-1 text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"><Pencil size={14} /></button>}
                                </span>
                            </div>
                        ))}
                    </div>
                </Card>
            )}

            {differs.length > 0 && (
                <Card title={`金額不同（${differs.length}）`}>
                    <div className="divide-y divide-gray-100 dark:divide-gray-700/60">
                        {differs.map(m => (
                            <div key={m.bank[0].index} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                                <span className="min-w-0 flex-1 basis-56"><LineText line={m.bank[0]} /></span>
                                <span className="ml-auto tabular-nums text-gray-700 dark:text-gray-300">存摺 {signed(m.bank[0].amount)}・帳上 {signed(m.ledger[0].amount)}</span>
                                <EntryActions entry={m.ledger[0].entry} />
                            </div>
                        ))}
                    </div>
                </Card>
            )}

            {check && check.ledgerOnly.length > 0 && (
                <Card title={`帳上有、存摺沒有（${check.ledgerOnly.length}）`}>
                    <div className="divide-y divide-gray-100 dark:divide-gray-700/60">
                        {check.ledgerOnly.map(l => (
                            <div key={l.entry.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                                <span className="min-w-0 flex-1 basis-56">
                                    <span className="block truncate text-gray-900 dark:text-gray-100"><span className="mr-2 tabular-nums text-gray-500 dark:text-gray-400">{dayOf(l.entry.time)}</span>{entryTitle(l.entry)}</span>
                                    <span className="block text-xs text-gray-500 dark:text-gray-400">{REASON[l.reason]}{l.twin && `（另一筆：${dayOf(l.twin.time)} ${entryTitle(l.twin)}）`}</span>
                                </span>
                                <span className="ml-auto min-w-24 text-right font-medium tabular-nums text-gray-900 dark:text-gray-100">{signed(l.amount)}</span>
                                <EntryActions entry={l.entry} onDelete={() => (l.entry.tradeId ? deleteTrade(l.entry.tradeId) : deleteEntries([l.entry.id]))} />
                            </div>
                        ))}
                    </div>
                </Card>
            )}

            {check && matchedLines > 0 && (
                <Card>
                    <button onClick={() => setShowMatched(v => !v)} aria-expanded={showMatched} className="text-sm text-emerald-700 dark:text-emerald-400">{showMatched ? '收起' : '顯示'}對上的 {matchedLines} 筆</button>
                    {showMatched && (
                        <div className="mt-2 divide-y divide-gray-100 dark:divide-gray-700/60 text-sm">
                            {check.matches.filter(m => m.kind !== 'amount_differs').map(m => (
                                <div key={m.bank[0].index} className="grid sm:grid-cols-2 gap-x-6 gap-y-1 py-1.5">
                                    <div>{m.bank.map(b => <div key={b.index} className="flex justify-between gap-2"><LineText line={b} /><span className="tabular-nums shrink-0">{signed(b.amount)}</span></div>)}</div>
                                    <div className="text-gray-600 dark:text-gray-300">{m.ledger.map(l => <div key={l.entry.id} className="flex justify-between gap-2"><span className="truncate"><span className="mr-2 tabular-nums text-gray-500 dark:text-gray-400">{dayOf(l.entry.time)}</span>{entryTitle(l.entry)}</span><span className="tabular-nums shrink-0">{signed(l.amount)}</span></div>)}</div>
                                </div>
                            ))}
                        </div>
                    )}
                </Card>
            )}
        </div>
    );
};

const entryTitle = (e: LedgerEntry) => (e.tradeId ? e.note
    : [e.type === 'expense' || e.type === 'income' ? e.category : `${ENTRY_TYPE_LABEL[e.type]}${e.counterparty ? `・${e.counterparty}` : ''}`, e.subcategory].filter(Boolean).join('・') || '未分類');

const LineText: React.FC<{ line: BankLine }> = ({ line }) => (
    <span className="block min-w-0 truncate text-sm text-gray-900 dark:text-gray-100" title={line.description}>
        <span className="mr-2 tabular-nums text-gray-500 dark:text-gray-400">{line.date}</span><span className="privacy-blur">{line.description || '（沒有摘要）'}</span>
    </span>
);

const EntryActions: React.FC<{ entry: LedgerEntry; onDelete?: () => void }> = ({ entry, onDelete }) => {
    const { openEntry, openTrade } = useLedger();
    return (
        <span className="flex items-center shrink-0">
            <button onClick={() => (entry.tradeId ? openTrade({ id: entry.tradeId }) : openEntry(entry))} aria-label={`編輯 ${dayOf(entry.time)} ${entryTitle(entry)}`} title={entry.tradeId ? '到交易紀錄修改' : '編輯'} className="p-1 text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"><Pencil size={14} /></button>
            {onDelete && <button onClick={onDelete} aria-label={`刪除 ${dayOf(entry.time)} ${entryTitle(entry)}`} title="刪除（可復原）" className="p-1 text-gray-500 hover:text-red-600 dark:hover:text-red-400"><Trash2 size={14} /></button>}
        </span>
    );
};
