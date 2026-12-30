import type { LedgerAccount, LedgerBudget, LedgerEntry } from '../types/ledger';
import {
    accountBalances, addMonths, budgetLines, currentRate, debtsByCounterparty, monthOf, monthStats, type FxRates,
} from './ledger';

// Compact 生活記帳 summary for the Gemini advisor (Claude reads the ledger through MCP tools instead).

const nt = (v: number) => `NT$${Math.round(v).toLocaleString()}`;

export function ledgerPromptContext({ accounts, entries, budgets, fx, today }: {
    accounts: readonly LedgerAccount[];
    entries: readonly LedgerEntry[];
    budgets: readonly LedgerBudget[];
    fx: FxRates;
    today: string;
}): string {
    if (entries.length === 0) return '生活記帳：尚無資料。';
    const month = monthOf(today);
    const lines: string[] = ['## 生活記帳'];
    for (let i = 0; i < 3; i++) {
        const m = addMonths(month, -i);
        const s = monthStats(entries, fx, m);
        lines.push(`${m}${i === 0 ? '（本月，至今）' : ''}：支出 ${nt(s.spent)}、收入 ${nt(s.income)}；分類 ${s.byCategory.slice(0, 8).map(c => `${c.category} ${nt(c.spent)}`).join('、') || '無'}`);
    }
    const budget = budgetLines(budgets, monthStats(entries, fx, month));
    if (budget.length > 0) lines.push(`本月預算：${budget.map(b => `${b.category || '總預算'} ${nt(b.spent)}/${nt(b.budget)}`).join('、')}`);
    const balances = accountBalances(accounts, entries, fx);
    lines.push(`帳戶：${accounts.filter(a => !a.archived).map(a => `${a.name} ${nt((balances.get(a.id) ?? 0) * currentRate(a.currency, fx))}`).join('、')}`);
    const debts = debtsByCounterparty(entries, fx).filter(d => Math.abs(d.balance) >= 1);
    if (debts.length > 0) lines.push(`借貸（正數為對方欠我）：${debts.map(d => `${d.name} ${nt(d.balance)}`).join('、')}`);
    return lines.join('\n');
}
