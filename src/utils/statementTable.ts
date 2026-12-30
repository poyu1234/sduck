import type { Market } from '../types';
import { parseCsv } from './ledgerImport';
import { isValidTickerFormat } from './ticker';

// ------------------------------------------------------------
// Reads broker and bank tables without AI (pure): find the header row, know
// the columns by their titles, take the rows below. Returns null when the
// table isn't recognized; the caller then asks the model.
// ------------------------------------------------------------

export interface BankRow {
    date: string;
    description: string;
    /** Money that left the account */
    out: number;
    in: number;
    balance: number | null;
}

export interface HoldingRow {
    market: Market;
    ticker: string;
    name: string;
    quantity: number;
    avgCost: number | null;
    price: number | null;
    marketValue: number | null;
}

type Columns<K extends string> = Partial<Record<K, number>>;
/** In order: the first title that matches takes the column. */
type Titles<K extends string> = [K, RegExp][];

const BANK_TITLES: Titles<'balance' | 'out' | 'in' | 'date' | 'date2' | 'sign' | 'amount'> = [
    ['balance', /餘額|結餘|balance/i],
    ['sign', /借貸|收支|存提|支存/],
    ['out', /支出|提款|提出|提領|轉出|扣款|借方|withdraw|debit/i],
    ['in', /存入|存款|轉入|收入|貸方|deposit|credit/i],
    ['date', /^(交易|消費)(日期?|日期時間|時間)$|^日期|^date|transaction date/i],
    ['date2', /日期|(帳務|記帳|入帳|起息|作帳)日|date/i],
    ['amount', /金額|amount/i],
];
const BANK_TEXT = /摘要|說明|備註|附註|註記|交易(內容|類別|種類|資訊|項目)|對方|存摺|帳號|description|memo|detail/i;

const HOLDING_TITLES: Titles<'ticker' | 'name' | 'market' | 'currency' | 'avgCost' | 'marketValue' | 'price' | 'quantity' | 'quantity2'> = [
    ['ticker', /代號|代碼|股號|symbol|ticker|コード/i],
    ['currency', /幣別|幣種|currency|通貨/i],
    ['market', /^市場|交易所|市場別|exchange|^market$/i],
    ['avgCost', /均價|成本價|平均成本|平均買進|單位成本|avg|average|unit cost|取得単価/i],
    ['marketValue', /市值|現值|market value|評価額/i],
    ['price', /現價|市價|收盤|股價|成交價|參考價|price|現在値/i],
    ['quantity', /(庫存|集保|總|持有|保有).*(股|数|數|量|餘額|張)|庫存$|^股數|^數量|quantity|shares/i],
    // Not 可賣股數, 今日買進股數…
    ['quantity2', /^(?!.*[買賣可零]).*(股數|數量|餘額|張數)/],
    ['name', /名稱|股名|股票|商品|證券|標的|name|description|銘柄/i],
];

const compact = (s: string) => s.replace(/\s+/g, '').normalize('NFKC');
const ALL_TITLES = [...BANK_TITLES, ...HOLDING_TITLES].map(([, pattern]) => pattern);

/** A short cell that reads like a column title (used to line up PDF columns too). */
export const isColumnTitle = (s: string): boolean => {
    const t = compact(s);
    return t.length > 0 && t.length <= 18 && !/\d/.test(t) && (BANK_TEXT.test(t) || ALL_TITLES.some(p => p.test(t)));
};

/** "1,234.5", "(1,234)", "NT$1,234", "１２３" → number; anything else → null */
export function parseAmount(raw: string | undefined): number | null {
    let s = compact(raw ?? '').replace(/^(NT\$|US\$|TWD|USD|JPY|[$¥￥])|(元|円|股|張)$/gi, '').replace(/,/g, '');
    const negative = /^\(.*\)$/.test(s) || /^[-−－]/.test(s) || /-$/.test(s);
    s = s.replace(/^[-−－+(]+|[-)]+$/g, '').replace(/^(NT\$|US\$|[$¥￥])/i, '');
    if (!/^\d+(\.\d+)?$|^\.\d+$/.test(s)) return null;
    return negative ? -Number(s) : Number(s);
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Western and 民國 dates in the usual spellings; `year` completes 07/10. */
export function parseDate(raw: string | undefined, year?: number): string | null {
    const s = (raw ?? '').normalize('NFKC').trim();
    const make = (y: number, m: number, d: number) => {
        const full = y < 200 ? y + 1911 : y;
        if (full < 1950 || full > 2100 || m < 1 || m > 12 || d < 1 || d > new Date(full, m, 0).getDate()) return null;
        return `${full}-${pad(m)}-${pad(d)}`;
    };
    let m = /^(\d{2,4})\s*[/\-.年]\s*(\d{1,2})\s*[/\-.月]\s*(\d{1,2})(?!\d)/.exec(s);
    if (m) return m[1].length === 2 && Number(m[1]) < 80 ? null : make(+m[1], +m[2], +m[3]);
    m = /^(\d{4}|\d{3})(\d{2})(\d{2})(?!\d)/.exec(s);
    if (m) return make(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/.exec(s);
    if (m) return make(+m[3], +m[1], +m[2]);
    m = /^(\d{1,2})[/\-月](\d{1,2})(?!\d)/.exec(s);
    return m && year ? make(year, +m[1], +m[2]) : null;
}

/** Rows of cells: tabs, CSV, or columns set apart by spaces. */
export function splitTable(text: string): string[][] {
    const clean = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const count = (re: RegExp) => clean.match(re)?.length ?? 0;
    const lines = count(/\n/g) + 1;
    if (count(/\t/g) >= lines) return clean.split('\n').map(l => l.split('\t').map(c => c.trim()));
    if (count(/,/g) >= lines && clean.split('\n').some(l => l.split(',').filter(isColumnTitle).length >= 2)) {
        // ="2330" keeps leading zeros in Excel
        return parseCsv(clean).map(r => r.map(c => c.replace(/^="?|"$/g, '').trim()));
    }
    return clean.split('\n').map(l => l.trim().split(/\s*\|\s*|\s{2,}|\t/).map(c => c.trim()));
}

function readHeader<K extends string>(row: string[], titles: Titles<K>): Columns<K> {
    const found: Columns<K> = {};
    row.forEach((raw, i) => {
        const t = compact(raw);
        if (!t || t.length > 18 || /\d{3}|帳號|帳戶(?!餘額)|行庫/.test(t)) return;
        const hit = titles.find(([, pattern]) => pattern.test(t))?.[0];
        if (hit && found[hit] === undefined) found[hit] = i;
    });
    return found;
}

const yearIn = (rows: string[][]): number | undefined => {
    for (const row of rows) for (const c of row) {
        const m = /(20\d{2}|1[01]\d)\s*[/\-.年]\s*\d{1,2}/.exec(c.normalize('NFKC'));
        if (m) return m[1].length === 3 ? Number(m[1]) + 1911 : Number(m[1]);
    }
    return undefined;
};

export function parseBankTable(text: string): BankRow[] | null {
    const table = splitTable(text);
    const year = yearIn(table);
    let columns: ReturnType<typeof readHeader<typeof BANK_TITLES[number][0]>> | null = null;
    let textColumns: number[] = [];
    const rows: BankRow[] = [];
    for (const row of table) {
        const found = readHeader(row, BANK_TITLES);
        if ((found.date ?? found.date2) !== undefined && (found.amount !== undefined || (found.in !== undefined && found.out !== undefined))) {
            columns = found;
            const used = new Set(Object.values(found));
            textColumns = row.flatMap((c, i) => (!used.has(i) && BANK_TEXT.test(compact(c)) && !/帳號/.test(c) ? [i] : []));
            continue;
        }
        if (!columns) continue;
        const date = parseDate(row[columns.date ?? columns.date2!], year);
        const description = textColumns.map(i => row[i]).filter(c => c && c !== '-').join(' ');
        if (!date) {
            // A long note wrapped onto its own line belongs to the row above
            const last = rows.at(-1);
            if (last && description && row.filter(Boolean).length <= textColumns.length && row.every((c, i) => !c || textColumns.includes(i))) last.description += ` ${description}`;
            continue;
        }
        let out = Math.abs(parseAmount(row[columns.out ?? -1]) ?? 0);
        let into = Math.abs(parseAmount(row[columns.in ?? -1]) ?? 0);
        if (columns.amount !== undefined && !out && !into) {
            const value = parseAmount(row[columns.amount]) ?? 0;
            const sign = compact(row[columns.sign ?? -1] ?? '');
            if (/支|借|提|出|^[-−]|^D/i.test(sign) || (!sign && value < 0)) out = Math.abs(value);
            else into = Math.abs(value);
        }
        if (!out && !into) continue; // 承上頁, 上期結餘
        rows.push({ date, description, out, in: into, balance: parseAmount(row[columns.balance ?? -1]) });
    }
    return rows.length > 0 ? rows : null;
}

const MARKET_WORDS: [Market, RegExp][] = [
    ['JP', /JP|日本|日股|東証|東證|TSE|円|JPY|日圓|日幣/i],
    ['US', /US|美國|美股|NYSE|NASDAQ|AMEX|ARCA|美元|美金/i],
    ['TW', /TW|台灣|臺灣|台股|上市|上櫃|興櫃|集中|櫃買|台幣|臺幣/i],
];

export function parseHoldingsTable(text: string, fallbackMarket: Market = 'TW'): HoldingRow[] | null {
    let columns: ReturnType<typeof readHeader<typeof HOLDING_TITLES[number][0]>> | null = null;
    let lots = 1;
    const rows: HoldingRow[] = [];
    for (const row of splitTable(text)) {
        const found = readHeader(row, HOLDING_TITLES);
        const quantityAt = found.quantity ?? found.quantity2;
        if (quantityAt !== undefined && (found.ticker !== undefined || found.name !== undefined) && Object.keys(found).length >= 3) {
            columns = { ...found, quantity: quantityAt };
            lots = /張/.test(row[quantityAt]) ? 1000 : 1;
            continue;
        }
        if (!columns) continue;
        const quantity = parseAmount(row[columns.quantity!]);
        if (!quantity || quantity < 0) continue;
        // 代號 and 名稱 often share a cell: 2330 台積電, 台積電(2330)
        const both = compact(`${row[columns.ticker ?? -1] ?? ''} ${row[columns.name ?? -1] ?? ''}`);
        if (/合計|總計|小計|total/i.test(both)) continue;
        const own = compact(row[columns.ticker ?? -1] ?? '').toUpperCase();
        const ticker = /^[A-Z0-9.]{1,10}$/.test(own) ? own : (/(?<![A-Z0-9])(\d{4,6}[A-Z]?|[A-Z]{1,5}(?:\.[A-Z])?)(?![A-Z0-9])/.exec((own || both).toUpperCase())?.[1] ?? '');
        const name = (row[columns.name ?? -1] || row[columns.ticker ?? -1] || '').replace(new RegExp(`[（(]?${ticker.replace('.', '\\.') || '^$'}[）)]?`, 'i'), '').trim();
        if (!ticker && !name) continue;
        const said = `${row[columns.market ?? -1] ?? ''} ${row[columns.currency ?? -1] ?? ''}`;
        const market = MARKET_WORDS.find(([, words]) => words.test(said))?.[0]
            ?? (/^[A-Z]/.test(ticker) ? 'US' : /^\d{5,6}[A-Z]?$/.test(ticker) || !isValidTickerFormat(fallbackMarket, ticker) ? 'TW' : fallbackMarket);
        rows.push({
            market, ticker, name, quantity: quantity * lots,
            avgCost: parseAmount(row[columns.avgCost ?? -1]),
            price: parseAmount(row[columns.price ?? -1]),
            marketValue: parseAmount(row[columns.marketValue ?? -1]),
        });
    }
    return rows.length > 0 ? rows : null;
}

/** Hides account, card and ID numbers before a statement goes to a model. */
export const maskIdentifiers = (text: string): string => text
    .replace(/(?<![A-Za-z0-9])[A-Z][1289]\d{8}(?!\d)/g, 'A*********')
    .replace(/(?<![\d,.])\d{10,19}(?![\d,.]*\d)/g, m => (/^(19|20)\d{12}$/.test(m) ? m : '*'.repeat(m.length - 4) + m.slice(-4)))
    .replace(/(?<![\d,./-])\d{2,6}(?:-\d{2,8}){1,4}(?![\d-])/g, m => (m.replace(/-/g, '').length >= 10 ? m.replace(/\d(?=(?:-?\d){4})/g, '*') : m));
