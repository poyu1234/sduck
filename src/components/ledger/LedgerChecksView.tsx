import React, { useEffect, useMemo, useState } from 'react';
import { AlertOctagon, AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Info } from 'lucide-react';
import { useLedger } from '../../hooks/useLedger';
import { useKept } from '../../hooks/useKept';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { ledgerChecks, type IssueSeverity, type LedgerIssue } from '../../utils/ledgerChecks';
import { localTime, sortEntries } from '../../utils/ledger';
import { Segmented } from '../ui/Segmented';
import { EntryList } from './EntryList';
import { HoldingsCheckView } from './HoldingsCheckView';
import { BankCheckView } from './BankCheckView';
import { onRequestCheck, type CheckTab } from './ledgerUi';

const ICON: Record<IssueSeverity, React.ReactNode> = {
    error: <AlertOctagon size={16} className="text-rose-500 shrink-0" />,
    warning: <AlertTriangle size={16} className="text-amber-500 shrink-0" />,
    info: <Info size={16} className="text-sky-500 shrink-0" />,
};
const LABEL: Record<IssueSeverity, string> = { error: '錯誤', warning: '注意', info: '提示' };

const TABS: { value: CheckTab; label: string }[] = [
    { value: 'auto', label: '自動檢查' },
    { value: 'holdings', label: '庫存對帳' },
    { value: 'bank', label: '存摺對帳' },
];

/** 帳務檢查: what the ledger can tell by itself, and against the broker's and the bank's own records. */
export const LedgerChecksView: React.FC<{ onNavigate: (view: string) => void }> = ({ onNavigate }) => {
    const [tab, setTab] = useKept<CheckTab>('check:tab', 'auto');
    useEffect(() => onRequestCheck(setTab), [setTab]);
    return (
        <div className="space-y-4 max-w-4xl">
            <Segmented value={tab} options={TABS} onChange={setTab} label="檢查方式" size="md" />
            {tab === 'auto' && <AutoChecks onNavigate={onNavigate} />}
            {tab === 'holdings' && <HoldingsCheckView />}
            {tab === 'bank' && <BankCheckView />}
        </div>
    );
};

/** 帳務合理性檢查: issues with the entries involved, fixable in place. */
const AutoChecks: React.FC<{ onNavigate: (view: string) => void }> = ({ onNavigate }) => {
    const { accounts, entries, budgets, fx } = useLedger();
    const issues = useMemo(() => ledgerChecks({ accounts, entries, budgets, fx, now: localTime() }), [accounts, entries, budgets, fx]);
    const [open, setOpen] = useState<string | null>(null);
    const counts = { error: 0, warning: 0, info: 0 };
    issues.forEach(i => { counts[i.severity]++; });

    return (
        <div className="space-y-4">
            <Card>
                <div className="flex flex-wrap items-center gap-4 text-sm">
                    {issues.length === 0
                        ? <span className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400"><CheckCircle2 size={18} />沒有發現問題</span>
                        : (['error', 'warning', 'info'] as const).map(s => <span key={s} className="flex items-center gap-1.5">{ICON[s]}{LABEL[s]} {counts[s]}</span>)}
                    <span className="text-xs text-gray-500 dark:text-gray-400 ml-auto">檢查帳戶餘額、重複、未結清借貸、匯率、異常金額、預算進度</span>
                </div>
            </Card>
            {issues.map(issue => (
                <IssueCard key={issue.id} issue={issue} expanded={open === issue.id} onToggle={() => setOpen(open === issue.id ? null : issue.id)} onNavigate={onNavigate} />
            ))}
        </div>
    );
};

const IssueCard: React.FC<{ issue: LedgerIssue; expanded: boolean; onToggle: () => void; onNavigate: (view: string) => void }> = ({ issue, expanded, onToggle, onNavigate }) => {
    const { entries, deleteEntries } = useLedger();
    const byId = useMemo(() => new Map(entries.map(e => [e.id, e])), [entries]);
    const involved = useMemo(() => sortEntries((issue.entryIds ?? []).map(id => byId.get(id)).filter(e => e !== undefined)).reverse(), [issue, byId]);
    const hasDetail = involved.length > 0 || issue.groups;

    return (
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
            <button onClick={hasDetail ? onToggle : undefined} className="w-full flex items-start gap-3 p-4 text-left" aria-expanded={hasDetail ? expanded : undefined}>
                {ICON[issue.severity]}
                <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-gray-900 dark:text-gray-100">{issue.title}</div>
                    <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{issue.detail}</div>
                </div>
                {hasDetail && (expanded ? <ChevronUp size={16} className="text-gray-500 dark:text-gray-400" /> : <ChevronDown size={16} className="text-gray-500 dark:text-gray-400" />)}
            </button>
            {(issue.accountId || issue.counterparty) && !expanded && (
                <div className="px-4 pb-3 -mt-2">
                    <button onClick={() => onNavigate(issue.accountId ? 'ledger_accounts' : 'ledger_debts')} className="text-xs text-emerald-600 dark:text-emerald-400">
                        {issue.accountId ? '到帳戶頁對帳 →' : '到借貸頁處理 →'}
                    </button>
                </div>
            )}
            {expanded && (
                <div className="px-4 pb-4">
                    {issue.groups ? (
                        <div className="space-y-3">
                            {issue.groups.slice(0, 50).map(group => {
                                const list = group.map(id => byId.get(id)).filter(e => e !== undefined);
                                if (list.length < 2) return null;
                                return (
                                    <div key={group[0]} className="rounded-md border border-gray-100 dark:border-gray-700 p-2">
                                        <EntryList entries={list} showTime={false} />
                                        <div className="flex justify-end mt-1">
                                            {issue.kind === 'trade_double'
                                                ? <Button size="sm" variant="ghost" onClick={() => deleteEntries(list.filter(e => !e.tradeId).map(e => e.id))}>刪除手動記的那筆</Button>
                                                : <Button size="sm" variant="ghost" onClick={() => deleteEntries(list.slice(1).map(e => e.id))}>保留一筆，刪除其餘 {list.length - 1} 筆</Button>}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <EntryList entries={involved.slice(0, 200)} showTime={false} />
                    )}
                </div>
            )}
        </div>
    );
};
