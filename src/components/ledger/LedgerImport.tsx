import React, { useState } from 'react';
import { FileUp, Trash2 } from 'lucide-react';
import type { AccountType, LedgerCurrency } from '../../types/ledger';
import type { Market } from '../../types';
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABEL, ENTRY_TYPE_LABEL, LEDGER_CURRENCIES } from '../../types/ledger';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { materializeImport, parseICostCsv, planICostImport, type ImportAccount, type ImportPlan } from '../../utils/ledgerImport';
import { isCashOrBankAccount } from '../../utils/ledgerTrades';
import { generateId } from '../../utils/id';
import { notify } from '../../utils/notify';
import { LEDGER_ACCENT } from './ledgerUi';

const cellSelect = 'text-xs rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-1.5 py-1 focus:outline-none focus:ring-1 focus:ring-emerald-500';

/** iCost CSV import (append-only, by import key) and ledger settings. */
export const LedgerImport: React.FC = () => {
    const { accounts, entries, stock, setAccounts, saveEntries, deleteEntries } = useLedger();
    const amounts = usePrivacy();
    const [plan, setPlan] = useState<ImportPlan | null>(null);
    const [draftAccounts, setDraftAccounts] = useState<ImportAccount[]>([]);
    const [fileName, setFileName] = useState('');
    const [busy, setBusy] = useState(false);

    const onFile = async (file: File) => {
        try {
            const text = await file.text();
            const parsed = parseICostCsv(text);
            const next = planICostImport(parsed, {
                accounts,
                importKeys: new Set(entries.map(e => e.importKey).filter((k): k is string => !!k)),
            });
            setPlan(next);
            setDraftAccounts(next.accounts);
            setFileName(file.name);
        } catch (error) {
            notify(error instanceof Error ? error.message : '讀取失敗', { kind: 'error' });
        }
    };

    const runImport = () => {
        if (!plan) return;
        setBusy(true);
        try {
            const result = materializeImport(plan, draftAccounts, generateId, Date.now(), accounts.length);
            if (result.accounts.length > 0) setAccounts(prev => [...prev, ...result.accounts]);
            saveEntries(result.entries, `已匯入 ${result.entries.length} 筆${result.accounts.length > 0 ? `，新增 ${result.accounts.length} 個帳戶` : ''}`);
            setPlan(null);
        } finally {
            setBusy(false);
        }
    };

    const patch = (name: string, p: Partial<ImportAccount>) => setDraftAccounts(list => list.map(a => (a.name === name ? { ...a, ...p } : a)));
    const imported = entries.filter(e => e.importKey).length;

    return (
        <div className="space-y-6 max-w-4xl">
            <Card title="從 iCost 匯入">
                <div className="space-y-3 text-sm text-gray-600 dark:text-gray-300">
                    <p>在 iCost 匯出「收支明細表」CSV（All Ledger_…_Income&amp;Expense Table.csv）後選擇檔案。轉帳與繳卡費會配成一筆轉帳，借出／收回／借入／還款會整理到借貸，餘額調整變成「餘額校正」。</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">只會新增：之前匯入過的紀錄（包括已在這裡修改過的）會略過，所以可以定期匯出最新檔案再匯入一次。{imported > 0 && `目前有 ${imported} 筆來自 iCost。`}</p>
                    <label className={`inline-flex items-center gap-2 px-4 py-2 rounded-md cursor-pointer text-sm font-medium ${LEDGER_ACCENT.button}`}>
                        <FileUp size={16} /> 選擇 CSV 檔
                        <input type="file" accept=".csv,text/csv" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
                    </label>
                </div>

                {plan && (
                    <div className="mt-5 space-y-4">
                        <div className="rounded-lg bg-gray-50 dark:bg-gray-700/40 p-4 text-sm space-y-1">
                            <div className="font-medium text-gray-900 dark:text-white">{fileName}</div>
                            {plan.entries.length === 0 ? (
                                <div>沒有新的紀錄（{plan.alreadyImported} 筆之前已匯入）。</div>
                            ) : (
                                <>
                                    <div>將匯入 <b>{plan.entries.length}</b> 筆（{plan.from} ～ {plan.to}）{plan.alreadyImported > 0 && `，略過已匯入的 ${plan.alreadyImported} 筆`}</div>
                                    <div className="text-xs text-gray-500 dark:text-gray-400">
                                        {Object.entries(plan.byType).map(([t, n]) => `${ENTRY_TYPE_LABEL[t as keyof typeof ENTRY_TYPE_LABEL]} ${n}`).join('・')}
                                    </div>
                                </>
                            )}
                            {plan.stockValueRows > 0 && <div className="text-xs text-gray-500 dark:text-gray-400">略過 {plan.stockValueRows} 筆股票帳戶的市值調整與損益（股票價值以投資模式為準；轉進轉出股票帳戶的金流照樣匯入）</div>}
                            {plan.unpairedTransfers > 0 && <div className="text-xs text-amber-600">{plan.unpairedTransfers} 筆轉帳找不到另一半，會先記成支出／收入（分類 transfer）</div>}
                            {plan.skipped.length > 0 && (
                                <details className="text-xs text-gray-500">
                                    <summary className="cursor-pointer">略過 {plan.skipped.length} 列</summary>
                                    <ul className="mt-1 space-y-0.5">{plan.skipped.slice(0, 50).map(s => <li key={s.line}>第 {s.line} 列：{s.reason}</li>)}</ul>
                                </details>
                            )}
                        </div>

                        {draftAccounts.length > 0 && plan.entries.length > 0 && (
                            <div>
                                <div className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">帳戶（新帳戶可先調整類型）</div>
                                <div className="overflow-x-auto">
                                    <table className="min-w-full text-sm">
                                        <thead><tr className="text-xs text-gray-500 dark:text-gray-400 text-left">
                                            <th className="py-1 pr-3 font-medium">名稱</th><th className="py-1 pr-3 font-medium">筆數</th><th className="py-1 pr-3 font-medium">類型</th><th className="py-1 pr-3 font-medium">幣別</th><th className="py-1 font-medium">股票市值</th>
                                        </tr></thead>
                                        <tbody className="divide-y divide-gray-100 dark:divide-gray-700/60">
                                            {draftAccounts.map(a => (
                                                <tr key={a.name}>
                                                    <td className="py-1.5 pr-3 whitespace-nowrap">{a.name}{a.existingId && <span className="ml-1 text-[10px] text-gray-500 dark:text-gray-400">已存在</span>}</td>
                                                    <td className="py-1.5 pr-3 tabular-nums text-gray-500">{a.rows}</td>
                                                    <td className="py-1.5 pr-3">
                                                        <select disabled={!!a.existingId} value={a.type} onChange={e => patch(a.name, { type: e.target.value as AccountType })} className={cellSelect} aria-label={`${a.name} 類型`}>
                                                            {ACCOUNT_TYPES.map(t => <option key={t} value={t}>{ACCOUNT_TYPE_LABEL[t]}</option>)}
                                                        </select>
                                                    </td>
                                                    <td className="py-1.5 pr-3">
                                                        <select disabled={!!a.existingId} value={a.currency} onChange={e => patch(a.name, { currency: e.target.value as LedgerCurrency })} className={cellSelect} aria-label={`${a.name} 幣別`}>
                                                            {LEDGER_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                                                        </select>
                                                    </td>
                                                    <td className="py-1.5">
                                                        {a.type === 'investment' && !a.existingId && (
                                                            <select value={a.linkedMarket ?? ''} onChange={e => patch(a.name, { linkedMarket: (e.target.value || undefined) as Market | undefined })} className={cellSelect} aria-label={`${a.name} 連結市場`}>
                                                                <option value="">不連結</option><option value="TW">台股</option><option value="US">美股</option><option value="JP">日股</option>
                                                            </select>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">連結到股票市值的投資帳戶，總資產改用投資模式的持股市值，不用 iCost 裡的餘額；記在 stock 子分類的買賣、以及進出股票帳戶的金流，會影響銀行餘額但不算生活收支。</p>
                            </div>
                        )}

                        <div className="flex gap-2">
                            <Button className={LEDGER_ACCENT.button} disabled={busy || plan.entries.length === 0} onClick={runImport}>匯入 {plan.entries.length} 筆</Button>
                            <Button variant="secondary" onClick={() => setPlan(null)}>取消</Button>
                        </div>
                    </div>
                )}
            </Card>

            <Card title="總資產與現金同步">
                {accounts.some(isCashOrBankAccount) ? (
                    <p className="text-sm text-gray-600 dark:text-gray-300">
                        投資模式的現金已自動以記帳模式的「現金＋銀行帳戶」餘額為準，新增投資交易或更新記帳餘額都會雙向同步，總資產不會重複計入。
                    </p>
                ) : (
                    <p className="text-sm text-gray-600 dark:text-gray-300">
                        記帳模式還沒有現金或銀行帳戶，總資產暫時用投資模式的現金（目前 {amounts.money(stock.cashTWD, 'TWD')}）。建立現金或銀行帳戶後，投資模式的現金會改由這些帳戶的餘額計算。
                    </p>
                )}
            </Card>

            {entries.length > 0 && (
                <Card title="清除記帳資料">
                    <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600 dark:text-gray-300">
                        <span>刪除所有記帳紀錄（{entries.length} 筆）。帳戶、預算與存錢筒會保留；刪除後可在提示中復原。</span>
                        <Button variant="danger" size="sm" onClick={() => {
                            if (window.confirm(`確定刪除全部 ${entries.length} 筆記帳紀錄？`)) deleteEntries(entries.map(e => e.id));
                        }}><Trash2 size={14} className="mr-1" />全部刪除</Button>
                    </div>
                </Card>
            )}
        </div>
    );
};
