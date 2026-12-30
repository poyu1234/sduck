import type { Market } from '../types';
import type { AccountType, EntryType, LedgerAccount, LedgerCurrency, LedgerEntry } from '../types/ledger';

// ------------------------------------------------------------
// Import from iCost's "Income&Expense Table" CSV export (pure).
//
// iCost writes every row as Expense or Income with a signed amount; the
// "Basic Category" says what it really is:
//   transfer / repay  → two rows at the same second (out of one account,
//                        into the other); the fee is taken from the
//                        sending side (−1,000 out, +990 in, fee 10)
//   Lend / Take Back  → lend / collect (Lender/Borrower = person or group)
//   Borrow / Return Back → borrow / repay
//   update balance / update arrears → balance corrections
//   anything else     → expense / income with that category
// Every entry gets a stable import key, so importing a newer export of
// the same ledger only adds what is new.
// ------------------------------------------------------------

export const ICOST_COLUMNS = [
    'Category', 'Time', 'Account', 'Ledger', 'Currency', 'Amount', 'Basic Category', 'Secondary Category', 'Tag', 'Remark',
    'Reimburse', 'Refund', 'Take Back', 'Return Back', 'Handling Fee', 'Waiting', 'Installment', 'Location',
    'Lender/Borrower', 'Multi-Person Bookkeeping', 'Exchange Rate',
] as const;

export interface ICostRow {
    line: number;
    kind: 'Expense' | 'Income';
    time: string;
    account: string;
    currency: LedgerCurrency;
    amount: number;          // signed, as exported
    basic: string;
    secondary: string;
    remark: string;
    fee: number;
    counterparty: string;
    exchangeRate?: number;
    extras: string[];        // Reimburse / Refund notes worth keeping
}

/** RFC 4180-ish CSV: quoted fields, doubled quotes, CRLF. */
export function parseCsv(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [], field = '', quoted = false;
    const t = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (quoted) {
            if (c === '"') {
                if (t[i + 1] === '"') { field += '"'; i++; } else quoted = false;
            } else field += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
        else if (c !== '\r') field += c;
    }
    if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(f => f.trim() !== ''));
}

const CURRENCY_OF: Record<string, LedgerCurrency> = { 'NT$': 'TWD', 'TWD': 'TWD', '$': 'USD', 'US$': 'USD', 'USD': 'USD', '円': 'JPY', '¥': 'JPY', 'JP¥': 'JPY', 'JPY': 'JPY' };
const TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/** Rows of an iCost export; throws when it isn't one. */
export function parseICostCsv(text: string): { rows: ICostRow[]; skipped: { line: number; reason: string }[] } {
    const table = parseCsv(text);
    const header = (table[0] ?? []).map(h => h.trim());
    const missing = ['Category', 'Time', 'Account', 'Currency', 'Amount', 'Basic Category'].filter(c => !header.includes(c));
    if (missing.length > 0) throw new Error(`不是 iCost 的收支明細匯出檔（缺少欄位：${missing.join('、')}）`);
    const col = (name: string) => header.indexOf(name);
    const get = (r: string[], name: string) => (col(name) >= 0 ? (r[col(name)] ?? '').trim() : '');
    const rows: ICostRow[] = [];
    const skipped: { line: number; reason: string }[] = [];
    table.slice(1).forEach((r, i) => {
        const line = i + 2;
        const kind = get(r, 'Category');
        const time = get(r, 'Time');
        const currency = CURRENCY_OF[get(r, 'Currency')];
        const amount = parseFloat(get(r, 'Amount').replace(/,/g, ''));
        if (kind !== 'Expense' && kind !== 'Income') return skipped.push({ line, reason: `未知的類別 ${kind || '（空白）'}` });
        if (!TIME.test(time)) return skipped.push({ line, reason: `時間格式不符：${time}` });
        if (!currency) return skipped.push({ line, reason: `未知的幣別 ${get(r, 'Currency')}` });
        if (!Number.isFinite(amount)) return skipped.push({ line, reason: '金額不是數字' });
        const rate = parseFloat(get(r, 'Exchange Rate'));
        const fee = parseFloat(get(r, 'Handling Fee'));
        const extras = [['Reimburse', '報銷'], ['Refund', '退款']]
            .map(([c, label]) => (get(r, c) ? `${label}：${get(r, c)}` : ''))
            .filter(Boolean);
        rows.push({
            line, kind, time, currency, amount,
            account: get(r, 'Account'),
            basic: get(r, 'Basic Category'),
            secondary: get(r, 'Secondary Category'),
            remark: get(r, 'Remark'),
            fee: Number.isFinite(fee) ? fee : 0,
            counterparty: get(r, 'Lender/Borrower') || get(r, 'Multi-Person Bookkeeping'),
            ...(currency !== 'TWD' && rate > 0 ? { exchangeRate: rate } : {}),
            extras,
        });
    });
    return { rows, skipped };
}

/** What an iCost account name probably is; the import preview lets the user correct it. */
export function guessAccount(name: string, rows: ICostRow[]): { type: AccountType; currency: LedgerCurrency; linkedMarket?: Market } {
    const mine = rows.filter(r => r.account === name);
    const counts = new Map<LedgerCurrency, number>();
    mine.forEach(r => counts.set(r.currency, (counts.get(r.currency) ?? 0) + 1));
    const currency = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'TWD';
    const market: Record<string, Market> = { '台股': 'TW', '美股': 'US', '日股': 'JP' };
    if (market[name]) return { type: 'investment', currency, linkedMarket: market[name] };
    if (/股|證券|broker/i.test(name)) return { type: 'investment', currency };
    if (/現金|cash/i.test(name)) return { type: 'cash', currency };
    // Cards are what a card payment (repay) goes into, or what has arrears
    if (mine.some(r => (r.basic === 'repay' && r.kind === 'Income') || r.basic === 'update arrears')) return { type: 'credit_card', currency };
    if (/pay|money|悠遊|ipass|suica|icash|學生證|vieshow/i.test(name)) return { type: 'e_wallet', currency };
    if (/活期|定存|銀行|郵局|存|bank|國泰|台新|玉山|中信|富邦|永豐|兆豐|聯邦|第一|華南|彰銀|合庫|土銀|將來|richart|line bank|樂天/i.test(name)) return { type: 'bank', currency };
    return { type: 'other', currency };
}

/** iCost's "/" means no account. */
export const importAccountName = (name: string) => (name === '/' || name === '' ? '未指定帳戶' : name);

export interface ImportAccount {
    name: string;
    type: AccountType;
    currency: LedgerCurrency;
    linkedMarket?: Market;
    rows: number;
    /** An account of this name already exists (entries go there) */
    existingId?: string;
}

/** Entry before ids: accounts are referenced by name. */
export type DraftEntry = Omit<LedgerEntry, 'id' | 'createdAt' | 'accountId' | 'toAccountId'> & { accountName?: string; toAccountName?: string };

export interface ImportPlan {
    accounts: ImportAccount[];
    entries: DraftEntry[];
    alreadyImported: number;
    /** Market-value corrections / P&L on stock accounts, left to the stock mode */
    stockValueRows: number;
    unpairedTransfers: number;
    skipped: { line: number; reason: string }[];
    byType: Partial<Record<EntryType, number>>;
    from: string;
    to: string;
}

const DEBT_TYPES: Record<string, EntryType> = { 'Lend': 'lend', 'Take Back': 'collect', 'Borrow': 'borrow', 'Return Back': 'repay' };

/** Turn parsed rows into entries, pairing transfers and skipping rows imported before. */
export function planICostImport(
    parsed: { rows: ICostRow[]; skipped: { line: number; reason: string }[] },
    existing: { accounts: (Pick<LedgerAccount, 'id' | 'name'> & Partial<Pick<LedgerAccount, 'type' | 'linkedMarket'>>)[]; importKeys: ReadonlySet<string> },
): ImportPlan {
    const { rows } = parsed;
    const skipped = [...parsed.skipped];
    const drafts: DraftEntry[] = [];
    const seenKeys = new Map<string, number>();
    const keyed = (base: string) => {
        const n = (seenKeys.get(base) ?? 0) + 1;
        seenKeys.set(base, n);
        return n === 1 ? base : `${base}#${n}`;
    };
    const note = (...parts: string[]) => parts.filter(Boolean).join('；');
    const base = (r: ICostRow) => ({
        currency: r.currency,
        ...(r.exchangeRate ? { exchangeRate: r.exchangeRate } : {}),
        excludeFromBudget: false,
        counterparty: '',
        category: '',
        subcategory: '',
    });

    // Transfers and card payments: one row out, one row in, same second
    const pairable = rows.filter(r => r.basic === 'transfer' || r.basic === 'repay');
    const groups = new Map<string, ICostRow[]>();
    for (const r of pairable) groups.set(`${r.time}|${r.basic}`, [...(groups.get(`${r.time}|${r.basic}`) ?? []), r]);
    const used = new Set<ICostRow>();
    for (const group of groups.values()) {
        const outs = group.filter(r => r.kind === 'Expense');
        const ins = group.filter(r => r.kind === 'Income');
        for (const out of outs) {
            const sent = Math.abs(out.amount);
            const match = ins.find(i => !used.has(i) && Math.abs(sent - out.fee - i.amount) < 0.005)
                ?? ins.find(i => !used.has(i));
            if (!match) continue;
            used.add(out); used.add(match);
            const toCurrency = match.currency !== out.currency ? { toCurrency: match.currency } : {};
            drafts.push({
                ...base(out),
                time: out.time,
                type: 'transfer',
                accountName: importAccountName(out.account),
                toAccountName: importAccountName(match.account),
                amount: sent,
                toAmount: match.amount,
                ...toCurrency,
                fee: Math.max(out.fee, 0),
                category: out.basic,
                note: note(out.remark, match.remark !== out.remark ? match.remark : ''),
                importKey: keyed(`icost|${out.time}|${out.account}>${match.account}|${out.amount}|${match.amount}`),
            });
        }
    }

    for (const r of rows) {
        if (used.has(r)) continue;
        const key = keyed(`icost|${r.time}|${r.account}|${r.amount}|${r.basic}|${r.secondary}|${r.counterparty}|${r.remark}`);
        const common = {
            ...base(r),
            time: r.time,
            accountName: importAccountName(r.account),
            fee: 0,
            note: note(r.remark, ...r.extras, r.fee ? `手續費 ${r.fee}` : ''),
            importKey: key,
        };
        const debt = DEBT_TYPES[r.basic];
        const noAccount = r.account === '/' || r.account === '';
        if (debt) {
            // A debt settled without an account ("/") moves no balance
            const { accountName: _drop, ...rest } = common;
            drafts.push({ ...(noAccount ? rest : common), type: debt, amount: Math.abs(r.amount), counterparty: r.counterparty || '未指定對象' });
        } else if (r.basic === 'update balance' || r.basic === 'update arrears') {
            if (r.amount === 0) { skipped.push({ line: r.line, reason: '金額為 0 的餘額調整' }); continue; }
            if (noAccount) { skipped.push({ line: r.line, reason: '沒有帳戶的餘額調整（對應不經帳戶的借貸）' }); continue; }
            drafts.push({ ...common, type: 'adjust', amount: r.amount, category: r.basic });
        } else {
            drafts.push({
                ...common,
                type: r.kind === 'Expense' ? 'expense' : 'income',
                amount: Math.abs(r.amount),
                category: r.basic,
                subcategory: r.secondary,
                counterparty: r.counterparty,
            });
        }
    }

    // Stock accounts (台股 / 美股 / 日股) are valued by the stock mode: iCost's market-value
    // corrections and P&L on them are dropped; transfers in and out of them are kept
    const linkedCache = new Map<string, boolean>();
    const isLinked = (name: string | undefined) => {
        if (!name) return false;
        if (!linkedCache.has(name)) {
            const known = existing.accounts.find(a => a.name === name);
            linkedCache.set(name, known ? known.type === 'investment' && !!known.linkedMarket : !!guessAccount(name, rows).linkedMarket);
        }
        return linkedCache.get(name)!;
    };
    let stockValueRows = 0;
    const kept = drafts.filter(d => {
        if (d.type === 'transfer' || !isLinked(d.accountName)) return true;
        stockValueRows++;
        return false;
    });
    const fresh = kept.filter(d => !existing.importKeys.has(d.importKey!)).sort((a, b) => a.time.localeCompare(b.time));
    const names = new Map<string, number>();
    for (const d of fresh) {
        for (const n of [d.accountName, d.toAccountName]) if (n) names.set(n, (names.get(n) ?? 0) + 1);
    }
    const accounts: ImportAccount[] = [...names].map(([name, count]) => {
        const existingId = existing.accounts.find(a => a.name === name)?.id;
        const guess = guessAccount(name === '未指定帳戶' ? '/' : name, rows);
        return { name, ...guess, ...(name === '未指定帳戶' ? { type: 'other' as const } : {}), rows: count, ...(existingId ? { existingId } : {}) };
    }).sort((a, b) => b.rows - a.rows);
    const byType: Partial<Record<EntryType, number>> = {};
    for (const d of fresh) byType[d.type] = (byType[d.type] ?? 0) + 1;
    return {
        accounts,
        entries: fresh,
        alreadyImported: kept.length - fresh.length,
        stockValueRows,
        unpairedTransfers: fresh.filter(d => (d.type === 'expense' || d.type === 'income') && (d.category === 'transfer' || d.category === 'repay')).length,
        skipped,
        byType,
        from: fresh[0]?.time.slice(0, 10) ?? '',
        to: fresh[fresh.length - 1]?.time.slice(0, 10) ?? '',
    };
}

/** New accounts and ready-to-save entries for a plan, with the account settings chosen in the preview. */
export function materializeImport(
    plan: ImportPlan,
    accounts: ImportAccount[],
    makeId: () => string,
    now: number,
    sortStart = 0,
): { accounts: LedgerAccount[]; entries: LedgerEntry[] } {
    const idOf = new Map<string, string>();
    const created: LedgerAccount[] = [];
    accounts.forEach((a, i) => {
        if (a.existingId) { idOf.set(a.name, a.existingId); return; }
        const id = makeId();
        idOf.set(a.name, id);
        created.push({
            id, name: a.name, type: a.type, currency: a.currency, openingBalance: 0,
            ...(a.type === 'investment' && a.linkedMarket ? { linkedMarket: a.linkedMarket } : {}),
            archived: false, sortOrder: sortStart + i, note: '從 iCost 匯入', createdAt: now,
        });
    });
    const entries = plan.entries.map((d, i): LedgerEntry => {
        const { accountName, toAccountName, ...rest } = d;
        return {
            ...rest,
            id: makeId(),
            ...(accountName ? { accountId: idOf.get(accountName) } : {}),
            ...(toAccountName ? { toAccountId: idOf.get(toAccountName) } : {}),
            createdAt: now + i,
        };
    });
    return { accounts: created, entries };
}
