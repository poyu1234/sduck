import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useLedger } from '../../hooks/useLedger';
import { usePrivacy } from '../../hooks/usePrivacy';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { AmountInput } from '../ui/AmountInput';
import { addMonths, budgetLines, categoryOptions, daysInMonth, monthOf, monthStats } from '../../utils/ledger';
import { generateId } from '../../utils/id';
import { notify } from '../../utils/notify';
import { LEDGER_ACCENT, fieldClass, inputClass } from './ledgerUi';

/** Monthly overall and per-category budgets, with this month's progress and past averages. */
export const LedgerBudgets: React.FC = () => {
    const { entries, budgets, fx, today, setBudgets } = useLedger();
    const amounts = usePrivacy();
    const [month, setMonth] = useState(monthOf(today));
    const stats = useMemo(() => monthStats(entries, fx, month), [entries, fx, month]);
    const lines = useMemo(() => budgetLines(budgets, stats), [budgets, stats]);
    // Average budget-counted spending of the three months before, as a guide
    const averages = useMemo(() => {
        const sums = new Map<string, number>();
        let total = 0;
        for (let i = 1; i <= 3; i++) {
            const m = monthStats(entries, fx, addMonths(monthOf(today), -i));
            total += m.budgetSpent;
            for (const c of m.byCategory) sums.set(c.category, (sums.get(c.category) ?? 0) + c.budgetSpent);
        }
        return { total: total / 3, byCategory: new Map([...sums].map(([k, v]) => [k, v / 3])) };
    }, [entries, fx, today]);
    const cats = useMemo(() => categoryOptions(entries, 'expense').map(c => c.category), [entries]);
    const [newCat, setNewCat] = useState('');
    const [newAmount, setNewAmount] = useState('');
    const isCurrent = month === monthOf(today);
    const dayShare = isCurrent ? Number(today.slice(8, 10)) / daysInMonth(month) : month < monthOf(today) ? 1 : 0;

    const setBudget = (category: string, amount: number) => setBudgets(prev => {
        const existing = prev.find(b => b.category === category);
        if (amount <= 0) return prev.filter(b => b.category !== category);
        return existing ? prev.map(b => (b.category === category ? { ...b, amount } : b)) : [...prev, { id: generateId(), category, amount, createdAt: Date.now() }];
    });
    const overall = budgets.find(b => b.category === '');

    return (
        <div className="space-y-6 max-w-3xl">
            <Card title="每月預算" action={
                <div className="flex items-center gap-1">
                    <button onClick={() => setMonth(m => addMonths(m, -1))} className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="上個月"><ChevronLeft size={16} /></button>
                    <span className="text-sm font-medium tabular-nums w-20 text-center">{month}</span>
                    <button onClick={() => setMonth(m => addMonths(m, 1))} className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="下個月"><ChevronRight size={16} /></button>
                </div>
            }>
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
                    預算每月套用；標記「不計入預算」的支出不算在內。月曆的每日預算 = 月預算 ÷ 當月天數，「今天還能花」= 剩餘預算 ÷ 剩餘天數。
                </p>
                <BudgetRow
                    label="總預算"
                    budget={overall?.amount ?? 0}
                    spent={stats.budgetSpent}
                    average={averages.total}
                    dayShare={dayShare}
                    onChange={v => setBudget('', v)}
                />
                <div className="mt-4 space-y-3">
                    {lines.filter(l => l.category !== '').map(l => (
                        <BudgetRow key={l.category} label={l.category} budget={l.budget} spent={l.spent} average={averages.byCategory.get(l.category) ?? 0} dayShare={dayShare}
                            onChange={v => setBudget(l.category, v)} onRemove={() => setBudget(l.category, 0)} />
                    ))}
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                    <input list="budget-categories" value={newCat} onChange={e => setNewCat(e.target.value)} placeholder="分類" aria-label="預算分類" className={`${fieldClass} w-40`} />
                    <datalist id="budget-categories">{cats.filter(c => !budgets.some(b => b.category === c)).map(c => <option key={c} value={c} />)}</datalist>
                    <AmountInput bare boxClassName="w-44" digits={0} value={newAmount} onChange={setNewAmount} placeholder={newCat && averages.byCategory.get(newCat) ? `近 3 月平均 ${Math.round(averages.byCategory.get(newCat)!)}` : '每月金額'} aria-label="預算金額" className={inputClass} />
                    <Button size="sm" className={LEDGER_ACCENT.button} onClick={() => {
                        const v = parseFloat(newAmount);
                        if (!newCat.trim() || !(v > 0)) { notify('請填寫分類與金額', { kind: 'warning' }); return; }
                        setBudget(newCat.trim(), v);
                        setNewCat(''); setNewAmount('');
                    }}><Plus size={14} className="mr-1" />加入分類預算</Button>
                </div>
            </Card>

            <Card title={`${month} 未設預算的分類`}>
                <div className="space-y-1.5 text-sm">
                    {stats.byCategory.filter(c => !budgets.some(b => b.category === c.category)).map(c => (
                        <div key={c.category} className="flex justify-between gap-2">
                            <span className="text-gray-700 dark:text-gray-200">{c.category}</span>
                            <span className="tabular-nums text-gray-600 dark:text-gray-300">
                                {amounts.money(c.budgetSpent, 'TWD')}
                                {averages.byCategory.get(c.category) ? <span className="text-xs text-gray-500 dark:text-gray-400 ml-2">平均 {amounts.money(averages.byCategory.get(c.category)!, 'TWD')}</span> : null}
                            </span>
                        </div>
                    ))}
                    {stats.byCategory.length === 0 && <div className="text-gray-500 dark:text-gray-400">這個月沒有支出</div>}
                </div>
            </Card>
        </div>
    );
};

const BudgetRow: React.FC<{ label: string; budget: number; spent: number; average: number; dayShare: number; onChange: (v: number) => void; onRemove?: () => void }> = ({ label, budget, spent, average, dayShare, onChange, onRemove }) => {
    const amounts = usePrivacy();
    const [draft, setDraft] = useState<string | null>(null);
    const ratio = budget > 0 ? spent / budget : 0;
    const commit = (value: string) => {
        if (draft !== null) { const v = parseFloat(value); onChange(Number.isFinite(v) ? v : 0); }
        setDraft(null);
    };
    return (
        <div className="text-sm">
            <div className="flex flex-wrap items-center gap-2">
                <span className={`font-medium ${label === '總預算' ? 'text-gray-900 dark:text-white' : 'text-gray-700 dark:text-gray-200'} min-w-[5rem]`}>{label}</span>
                <AmountInput
                    bare boxClassName="w-32" digits={0}
                    value={draft ?? (budget ? String(budget) : '')}
                    placeholder={average > 0 ? `平均 ${Math.round(average)}` : '未設定'}
                    onChange={setDraft} onCommit={commit}
                    aria-label={`${label}金額`}
                    className={`${inputClass} py-1`}
                />
                <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                    已花 {amounts.money(spent, 'TWD')}{budget > 0 && `（${Math.round(ratio * 100)}%）`}{average > 0 && `・近 3 月平均 ${amounts.money(average, 'TWD')}`}
                </span>
                {onRemove && <button onClick={onRemove} className="ml-auto text-gray-500 dark:text-gray-400 hover:text-red-500" aria-label={`移除 ${label} 預算`}><Trash2 size={14} /></button>}
            </div>
            {budget > 0 && (
                <div className="relative h-2 mt-1.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                    <div className={`h-full ${ratio > 1 ? 'bg-rose-500' : ratio > dayShare + 0.1 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(ratio, 1) * 100}%` }} />
                    {dayShare > 0 && dayShare < 1 && <div className="absolute top-0 h-full w-0.5 bg-gray-400" style={{ left: `${dayShare * 100}%` }} />}
                </div>
            )}
        </div>
    );
};
