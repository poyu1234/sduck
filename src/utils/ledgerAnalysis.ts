import type { LedgerBudget, LedgerEntry } from '../types/ledger';
import {
    addMonths, budgetLines, monthOf, monthSeries, monthStats, spendingCategory, spentTWD,
    type BudgetLine, type FxRates, type MonthStats,
} from './ledger';

// ------------------------------------------------------------
// Monthly income / spending analysis (pure), shared by the 收支分析 page
// and the MCP ledger_month tool. Same rules as monthStats: spending =
// expenses + transfer fees + positive writeoffs, investment flows left
// out, TWD at each entry's rate; excludeFromBudget entries still count
// as spending, only the budget comparison leaves them out.
// ------------------------------------------------------------

export interface SubcategoryStat { subcategory: string; spent: number; count: number }

export interface CategoryTrend {
    category: string;
    spent: number;
    /** Part that counts toward the budget */
    budgetSpent: number;
    count: number;
    /** Share of the month's spending (0..1) */
    share: number;
    previousMonth: number;
    avgOfPrevious3Months: number;
    /** '' = no subcategory; largest first */
    subcategories: SubcategoryStat[];
}

export interface CategoryChange {
    category: string;
    spent: number;
    previousMonth: number;
    avgOfPrevious3Months: number;
    /** spent − average of the 3 months before */
    delta: number;
    /** spent ÷ that average − 1; null when the category is new */
    ratio: number | null;
}

/** The three months before `month`, nearest first. */
export const previousMonthsStats = (entries: readonly LedgerEntry[], fx: FxRates, month: string, count = 3): MonthStats[] =>
    Array.from({ length: count }, (_, i) => monthStats(entries, fx, addMonths(month, -(i + 1))));

/** Average spending per category over the given months (missing months count as 0). */
function categoryAverages(prior: readonly MonthStats[]): Map<string, number> {
    const avg = new Map<string, number>();
    for (const m of prior) for (const c of m.byCategory) avg.set(c.category, (avg.get(c.category) ?? 0) + c.spent / prior.length);
    return avg;
}

/** This month's spending categories with subcategories, compared with last month and the 3 months before. */
export function categoryTrends(
    entries: readonly LedgerEntry[],
    fx: FxRates,
    month: string,
    stats: MonthStats = monthStats(entries, fx, month),
    prior: readonly MonthStats[] = previousMonthsStats(entries, fx, month),
): CategoryTrend[] {
    const subs = new Map<string, Map<string, SubcategoryStat>>();
    for (const e of entries) {
        if (monthOf(e.time) !== month) continue;
        const s = spentTWD(e, fx);
        if (s <= 0) continue;
        const cat = spendingCategory(e);
        const sub = e.type === 'transfer' ? '' : e.subcategory;
        const map = subs.get(cat) ?? new Map<string, SubcategoryStat>();
        const row = map.get(sub) ?? { subcategory: sub, spent: 0, count: 0 };
        row.spent += s;
        row.count++;
        map.set(sub, row);
        subs.set(cat, map);
    }
    const prev = prior[0];
    const avg = categoryAverages(prior);
    return stats.byCategory.map(c => ({
        category: c.category,
        spent: c.spent,
        budgetSpent: c.budgetSpent,
        count: c.count,
        share: stats.spent > 0 ? c.spent / stats.spent : 0,
        previousMonth: prev?.byCategory.find(p => p.category === c.category)?.spent ?? 0,
        avgOfPrevious3Months: avg.get(c.category) ?? 0,
        subcategories: [...(subs.get(c.category)?.values() ?? [])].sort((a, b) => b.spent - a.spent),
    }));
}

/** Categories that moved most against the 3-month average, including ones that dropped to nothing.
 *  Empty when the 3 months before have no spending (nothing to compare with). */
export function biggestCategoryChanges(stats: MonthStats, prior: readonly MonthStats[], limit = 5): CategoryChange[] {
    if (!prior.some(m => m.spent > 0)) return [];
    const avg = categoryAverages(prior);
    const prev = prior[0];
    const names = new Set([...stats.byCategory.map(c => c.category), ...avg.keys()]);
    return [...names].map(category => {
        const spent = stats.byCategory.find(c => c.category === category)?.spent ?? 0;
        const base = avg.get(category) ?? 0;
        return {
            category, spent,
            previousMonth: prev?.byCategory.find(p => p.category === category)?.spent ?? 0,
            avgOfPrevious3Months: base,
            delta: spent - base,
            ratio: base > 0 ? spent / base - 1 : null,
        };
    })
        .filter(c => Math.abs(c.delta) >= 1)
        .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.category.localeCompare(b.category))
        .slice(0, limit);
}

/** The month's largest spending entries (by TWD spent; a transfer counts its fee). */
export function biggestExpenses(entries: readonly LedgerEntry[], fx: FxRates, month: string, limit = 10): { entry: LedgerEntry; spentTWD: number }[] {
    return entries
        .filter(e => monthOf(e.time) === month && spentTWD(e, fx) > 0)
        .map(entry => ({ entry, spentTWD: spentTWD(entry, fx) }))
        .sort((a, b) => b.spentTWD - a.spentTWD)
        .slice(0, limit);
}

export interface MonthAnalysis {
    month: string;
    stats: MonthStats;
    income: number;
    spent: number;
    /** income − spent */
    net: number;
    /** net ÷ income; null without income */
    savingRate: number | null;
    /** Spending marked 不計入預算 */
    excludedFromBudget: number;
    previous: { month: string; income: number; spent: number; net: number };
    average3: { income: number; spent: number };
    categories: CategoryTrend[];
    incomeCategories: { category: string; income: number; share: number }[];
    changes: CategoryChange[];
    biggest: { entry: LedgerEntry; spentTWD: number }[];
    budgets: BudgetLine[];
    /** The `trendMonths` months ending at `month`, oldest first */
    trend: { month: string; income: number; spent: number; net: number }[];
}

export function monthAnalysis(
    entries: readonly LedgerEntry[],
    fx: FxRates,
    month: string,
    budgets: readonly LedgerBudget[] = [],
    { biggestLimit = 8, changesLimit = 5, trendMonths = 12 }: { biggestLimit?: number; changesLimit?: number; trendMonths?: number } = {},
): MonthAnalysis {
    const stats = monthStats(entries, fx, month);
    const prior = previousMonthsStats(entries, fx, month);
    const prev = prior[0];
    return {
        month,
        stats,
        income: stats.income,
        spent: stats.spent,
        net: stats.income - stats.spent,
        savingRate: stats.income > 0 ? (stats.income - stats.spent) / stats.income : null,
        excludedFromBudget: stats.spent - stats.budgetSpent,
        previous: { month: prev.month, income: prev.income, spent: prev.spent, net: prev.income - prev.spent },
        average3: {
            income: prior.reduce((s, m) => s + m.income, 0) / prior.length,
            spent: prior.reduce((s, m) => s + m.spent, 0) / prior.length,
        },
        categories: categoryTrends(entries, fx, month, stats, prior),
        incomeCategories: stats.incomeByCategory.map(c => ({ ...c, share: stats.income > 0 ? c.income / stats.income : 0 })),
        changes: biggestCategoryChanges(stats, prior, changesLimit),
        biggest: biggestExpenses(entries, fx, month, biggestLimit),
        budgets: budgetLines(budgets, stats),
        trend: monthSeries(entries, fx, month, trendMonths).map(r => ({ ...r, net: r.income - r.spent })),
    };
}
