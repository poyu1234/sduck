import type { LedgerAccount, LedgerBudget, LedgerEntry } from '../types/ledger';
import { isStockAccountId } from './ledgerTrades';
import {
    accountDeltas, budgetLines, dayOf, daysInMonth, debtsByCounterparty, entryTWD, monthOf, monthStats, sortEntries,
    type FxRates,
} from './ledger';

// ------------------------------------------------------------
// 帳務合理性檢查 (pure): things in the ledger that are probably wrong or
// worth a look — impossible balances, likely duplicates, stale debts,
// missing exchange rates, outliers, frequent balance corrections.
// ------------------------------------------------------------

export type IssueSeverity = 'error' | 'warning' | 'info';

export interface LedgerIssue {
    id: string;
    severity: IssueSeverity;
    kind: string;
    title: string;
    detail: string;
    entryIds?: string[];
    /** Several sets of related entries (e.g. each set of likely duplicates) */
    groups?: string[][];
    accountId?: string;
    counterparty?: string;
}

const DAY_MS = 86400000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DAY_MS);
const fmt = (v: number) => Math.round(v).toLocaleString();

export function ledgerChecks({ accounts, entries, budgets, fx, now }: {
    accounts: readonly LedgerAccount[];
    entries: readonly LedgerEntry[];
    budgets: readonly LedgerBudget[];
    fx: FxRates;
    /** Local time "YYYY-MM-DD HH:MM:SS" */
    now: string;
}): LedgerIssue[] {
    const issues: LedgerIssue[] = [];
    const byId = new Map(accounts.map(a => [a.id, a]));
    const sorted = sortEntries(entries);

    // Accounts that point nowhere
    // (stock:<market> is the stock side of a settled trade, not a ledger account)
    const missing = (id?: string) => !!id && !byId.has(id) && !isStockAccountId(id);
    const orphans = sorted.filter(e => missing(e.accountId) || missing(e.toAccountId));
    if (orphans.length > 0) {
        issues.push({ id: 'orphan', severity: 'error', kind: 'orphan', title: `${orphans.length} 筆紀錄的帳戶已不存在`, detail: '這些紀錄不會計入任何帳戶餘額，請改到現有帳戶或刪除。', entryIds: orphans.map(e => e.id) });
    }

    // Balances that can't happen: cash and stored value below zero
    const running = new Map(accounts.map(a => [a.id, a.openingBalance]));
    const lowest = new Map<string, { value: number; time: string; entryId: string }>();
    for (const e of sorted) {
        for (const [id, d] of accountDeltas(e, byId, fx)) {
            const b = (running.get(id) ?? 0) + d;
            running.set(id, b);
            const low = lowest.get(id);
            if (b < -1 && (!low || b < low.value)) lowest.set(id, { value: b, time: e.time, entryId: e.id });
        }
    }
    for (const a of accounts) {
        const balance = running.get(a.id) ?? 0;
        if (['cash', 'e_wallet', 'bank'].includes(a.type)) {
            const low = lowest.get(a.id);
            if (balance < -1) {
                issues.push({ id: `negative:${a.id}`, severity: a.type === 'bank' ? 'warning' : 'error', kind: 'negative_balance', accountId: a.id,
                    title: `${a.name} 餘額為負（${fmt(balance)} ${a.currency}）`, detail: '現金、銀行和儲值帳戶不會是負的，可能漏記收入或轉入，或某筆支出記錯帳戶。' });
            } else if (low) {
                issues.push({ id: `negative-history:${a.id}`, severity: 'info', kind: 'negative_history', accountId: a.id, entryIds: [low.entryId],
                    title: `${a.name} 曾在 ${dayOf(low.time)} 變成負數（最低 ${fmt(low.value)}）`, detail: '目前餘額正常，但當時之前可能漏記一筆轉入，之後才用餘額校正補回。' });
            }
        }
        if (a.type === 'credit_card') {
            if (balance > 1) {
                issues.push({ id: `card-credit:${a.id}`, severity: 'info', kind: 'card_overpaid', accountId: a.id,
                    title: `${a.name} 有溢繳 ${fmt(balance)}`, detail: '信用卡餘額為正，代表繳款多於消費；若不是退款或溢繳，可能漏記了刷卡支出。' });
            }
            if (a.creditLimit && -balance > a.creditLimit) {
                issues.push({ id: `card-limit:${a.id}`, severity: 'warning', kind: 'card_over_limit', accountId: a.id,
                    title: `${a.name} 未繳金額 ${fmt(-balance)} 超過額度 ${fmt(a.creditLimit)}`, detail: '可能漏記了繳卡費的轉帳。' });
            }
        }
    }

    // Likely duplicates: same second, account, amount, category and note. Loans and
    // repayments are left out: collecting the same share from several people at once is normal
    const dupes = new Map<string, LedgerEntry[]>();
    for (const e of sorted) {
        if (!['expense', 'income', 'transfer'].includes(e.type) || e.tradeId) continue;
        const key = [e.time, e.type, e.accountId, e.toAccountId, e.amount, e.currency, e.category, e.subcategory, e.counterparty, e.note].join('|');
        dupes.set(key, [...(dupes.get(key) ?? []), e]);
    }
    const dupGroups = [...dupes.values()].filter(g => g.length > 1);
    if (dupGroups.length > 0) {
        issues.push({ id: 'duplicates', severity: 'warning', kind: 'duplicate',
            groups: dupGroups.map(g => g.map(e => e.id)), entryIds: dupGroups.flat().map(e => e.id),
            title: `${dupGroups.length} 組可能重複的紀錄`,
            detail: '同一秒、同帳戶、同金額、同分類與備註；若是同時買了兩份，可以忽略。' });
    }

    // Future entries
    // Entries from trades carry the trade date at noon: only their date counts
    const future = sorted.filter(e => (e.tradeId ? dayOf(e.time) > dayOf(now) : e.time > now));
    if (future.length > 0) {
        issues.push({ id: 'future', severity: 'warning', kind: 'future', entryIds: future.map(e => e.id),
            title: `${future.length} 筆紀錄的時間在未來`, detail: '可能是日期打錯；預先記的帳也會提早算進餘額與預算。' });
    }

    // Transfers that grow in the middle
    const growing = sorted.filter(e => e.type === 'transfer' && e.toAmount !== undefined && (e.toCurrency ?? e.currency) === e.currency && e.toAmount > e.amount + 0.005);
    if (growing.length > 0) {
        issues.push({ id: 'transfer-grow', severity: 'warning', kind: 'transfer_mismatch', entryIds: growing.map(e => e.id),
            title: `${growing.length} 筆轉帳的轉入金額大於轉出`, detail: '同幣別轉帳轉入應等於轉出減手續費。' });
    }

    // A settled trade whose cash was also recorded by hand (e.g. an iCost transfer into the
    // stock account): the settlement account is debited / credited twice
    const doubled: string[][] = [];
    const usedManual = new Set<string>();
    const isStockSide = (id?: string) => isStockAccountId(id) || byId.get(id ?? '')?.type === 'investment';
    for (const t of sorted) {
        if (!t.tradeId || t.type !== 'transfer') continue;
        // A buy leaves the settlement account; a sell comes into it
        const leaving = !isStockSide(t.accountId);
        const cashAccount = leaving ? t.accountId : t.toAccountId;
        const value = entryTWD(t, fx);
        const match = sorted.find(m => !m.tradeId && m.investment && !usedManual.has(m.id)
            && Math.abs(daysBetween(m.time, t.time)) <= 3
            && Math.abs(entryTWD(m, fx) - value) <= Math.max(5, value * 0.01)
            && (leaving
                ? (m.type === 'transfer' || m.type === 'expense') && m.accountId === cashAccount
                : (m.type === 'transfer' && m.toAccountId === cashAccount) || (m.type === 'income' && m.accountId === cashAccount)));
        if (match) {
            usedManual.add(match.id);
            doubled.push([match.id, t.id]);
        }
    }
    if (doubled.length > 0) {
        issues.push({ id: 'trade-double', severity: 'warning', kind: 'trade_double', groups: doubled, entryIds: doubled.flat(),
            title: `${doubled.length} 筆股票交易的款項可能記了兩次`,
            detail: '投資模式的交易已設定交割帳戶，同一筆款項又另外記成轉帳或收支（例如從 iCost 匯入），帳戶餘額會被扣兩次。刪掉手動記的那筆即可。' });
    }

    // Foreign entries without their own rate
    const noRate = sorted.filter(e => e.currency !== 'TWD' && !e.exchangeRate);
    if (noRate.length > 0) {
        issues.push({ id: 'no-rate', severity: 'info', kind: 'missing_rate', entryIds: noRate.map(e => e.id),
            title: `${noRate.length} 筆外幣紀錄沒有匯率`, detail: '換算台幣時用的是今天的匯率，金額會隨匯率變動。' });
    }

    // Debts left open for a long time
    for (const d of debtsByCounterparty(sorted, fx)) {
        if (Math.abs(d.balance) < 1 || daysBetween(d.lastTime, now) < 90) continue;
        issues.push({ id: `stale-debt:${d.name}`, severity: 'warning', kind: 'stale_debt', counterparty: d.name,
            title: d.balance > 0 ? `${d.name} 還欠你 ${fmt(d.balance)}，已 ${daysBetween(d.lastTime, now)} 天沒有往來` : `你還欠 ${d.name} ${fmt(-d.balance)}，已 ${daysBetween(d.lastTime, now)} 天沒有往來`,
            detail: '確認是否已經收回／還清但沒記帳，或把自己負擔的部分記為結清。' });
    }

    // Frequent or large balance corrections usually hide unrecorded spending
    // Market-linked investment accounts are valued by the stock mode; their corrections don't matter
    const recent = sorted.filter(e => e.type === 'adjust' && !e.investment && daysBetween(e.time, now) <= 90);
    const perAccount = new Map<string, LedgerEntry[]>();
    recent.forEach(e => perAccount.set(e.accountId!, [...(perAccount.get(e.accountId!) ?? []), e]));
    for (const [id, list] of perAccount) {
        const net = list.reduce((s, e) => s + entryTWD(e, fx), 0);
        if (list.length < 3 && Math.abs(net) < 1000) continue;
        issues.push({ id: `adjust:${id}`, severity: 'info', kind: 'frequent_adjust', accountId: id, entryIds: list.map(e => e.id),
            title: `${byId.get(id)?.name ?? '帳戶'} 近 90 天校正餘額 ${list.length} 次，合計 ${net >= 0 ? '+' : ''}${fmt(net)}`,
            detail: net < 0 ? '校正多為減少，可能有沒記到的支出。' : '校正多為增加，可能有沒記到的收入或轉入。' });
    }

    // Unusually large expenses for their category
    const byCategory = new Map<string, number[]>();
    for (const e of sorted) if (e.type === 'expense') byCategory.set(e.category, [...(byCategory.get(e.category) ?? []), entryTWD(e, fx)]);
    const outliers: LedgerEntry[] = [];
    for (const e of sorted) {
        if (e.type !== 'expense' || e.investment || daysBetween(e.time, now) > 90) continue;
        const values = byCategory.get(e.category) ?? [];
        if (values.length < 10) continue;
        const median = [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
        const v = entryTWD(e, fx);
        if (v > Math.max(median * 10, 3000)) outliers.push(e);
    }
    if (outliers.length > 0) {
        issues.push({ id: 'outliers', severity: 'info', kind: 'outlier', entryIds: outliers.map(e => e.id),
            title: `近 90 天有 ${outliers.length} 筆支出遠高於同分類的平常金額`, detail: '確認金額沒有多打一個 0，或是否該勾選「不計入預算」。' });
    }

    // Uncategorized spending
    const uncategorized = sorted.filter(e => e.type === 'expense' && !e.category && !e.investment);
    if (uncategorized.length > 0) {
        issues.push({ id: 'uncategorized', severity: 'info', kind: 'uncategorized', entryIds: uncategorized.map(e => e.id),
            title: `${uncategorized.length} 筆支出沒有分類`, detail: '分類後預算與分析才準。' });
    }

    // Budgets this month
    const month = monthOf(now);
    const lines = budgetLines(budgets, monthStats(sorted, fx, month));
    const dayShare = Number(now.slice(8, 10)) / daysInMonth(month);
    for (const l of lines) {
        const label = l.category === '' ? '本月總預算' : `「${l.category}」預算`;
        if (l.remaining < 0) {
            issues.push({ id: `budget:${l.category}`, severity: 'warning', kind: 'budget_over', title: `${label}已超支 ${fmt(-l.remaining)}`, detail: `預算 ${fmt(l.budget)}，已花 ${fmt(l.spent)}。` });
        } else if (l.category === '' && l.ratio > dayShare + 0.15) {
            issues.push({ id: 'budget-pace', severity: 'info', kind: 'budget_pace', title: `本月已用掉 ${Math.round(l.ratio * 100)}% 預算，但月份只過了 ${Math.round(dayShare * 100)}%`, detail: '照目前速度月底會超支。' });
        }
    }

    const rank: Record<IssueSeverity, number> = { error: 0, warning: 1, info: 2 };
    return issues.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
