import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Market, Transaction } from '../types';
import { Card } from './ui/Card';
import { generateId } from '../utils/id';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { parseStatementText, type ParsedTransaction } from '../services/ai';
import { fetchHistoricalExchangeRate, fetchTWListing, lookupSymbol } from '../services/api';
import { fxSymbolFor, isPlausibleFxRate } from '../utils/fx';
import { isValidTickerFormat, looksLikeName, matchTWName, type SymbolMatch } from '../utils/ticker';
import { Sparkles, Check, X } from 'lucide-react';
import { usePrivacy } from '../hooks/usePrivacy';
import { matchStatement, type RowStatus } from '../utils/statementMatch';
import { StatementInput } from './ui/StatementInput';
import { onOpenTradeImport } from './tradeImportBus';
import { useSetting } from '../services/dataStore';
import type { Settlement } from '../types';

interface StatementImportProps {
    /** Existing records, used to flag duplicates. Import only ever appends. */
    existingTransactions: Transaction[];
    onImportTransactions: (txs: Transaction[]) => void;
}


/** Where a preview row's FX rate came from — statements rarely print one, so
 *  most foreign rows are filled from a historical quote or typed by hand. */
type RateSource = 'statement' | 'history' | 'manual' | 'unknown';

/** Where a preview row's ticker came from — statements often print only the
 *  company name, which has to be looked up before it can be stored. */
type TickerSource = 'statement' | 'lookup' | 'manual' | 'unknown';

type PreviewRow = Omit<ParsedTransaction, 'exchangeRate'> & {
    rate: string;
    rateSource: RateSource;
    tickerSource: TickerSource;
    /** Name of the security the looked-up ticker belongs to, for eyeballing. */
    matchedName: string;
    /** The user's own choice; otherwise only new rows are imported */
    include?: boolean;
};

const STATUS_LABEL: Record<Exclude<RowStatus, 'new'>, string> = { duplicate: '已存在', likely: '可能已記過', repeated: '單內重複' };
const STATUS_CLASS: Record<Exclude<RowStatus, 'new'>, string> = {
    duplicate: 'text-gray-500 dark:text-gray-400',
    likely: 'text-amber-700 dark:text-amber-400',
    repeated: 'text-amber-700 dark:text-amber-400',
};

const RATE_LABEL: Record<RateSource, string> = {
    statement: '單',
    history: '史',
    manual: '手',
    unknown: '?',
};

const RATE_HINT: Record<RateSource, string> = {
    statement: '對帳單載明',
    history: '交易日歷史匯率',
    manual: '手動填入',
    unknown: '查無匯率，請手動填入',
};

const TICKER_LABEL: Record<TickerSource, string> = {
    statement: '單',
    lookup: '查',
    manual: '手',
    unknown: '?',
};

const TICKER_HINT: Record<TickerSource, string> = {
    statement: '對帳單載明',
    lookup: '由名稱查到的代號',
    manual: '手動填入',
    unknown: '查無代號，請手動填入',
};

/** A parsed row whose ticker has been resolved, before FX resolution. */
type Resolved = ParsedTransaction & { tickerSource: TickerSource; matchedName: string };

export const StatementImport: React.FC<StatementImportProps> = ({ existingTransactions, onImportTransactions }) => {
    const amounts = usePrivacy();
    const section = useRef<HTMLDivElement>(null);
    useEffect(() => onOpenTradeImport(() => {
        section.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        section.current?.querySelector('textarea')?.focus({ preventScroll: true });
    }), []);
    // Statements are usually all one settlement; imported history never moves cash
    const [lastSettlement] = useSetting('last_settlement');
    const [importSettlement, setImportSettlement] = useState<Settlement>(lastSettlement);
    const [text, setText] = useState('');
    const [parsing, setParsing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [preview, setPreview] = useState<PreviewRow[] | null>(null);
    const [fxProgress, setFxProgress] = useState<{ done: number; total: number } | null>(null);
    const [lookupProgress, setLookupProgress] = useState<{ done: number; total: number } | null>(null);
    const MAX_CHARS = 100_000;

    // Against what is recorded now, so a trade added or deleted meanwhile counts
    const rows = useMemo(() => {
        const matches = matchStatement(preview ?? [], existingTransactions);
        return (preview ?? []).map((p, i) => ({ ...p, ...matches[i], included: p.include ?? matches[i].status === 'new' }));
    }, [preview, existingTransactions]);
    const newItems = rows.filter(p => p.included);
    const countOf = (status: RowStatus) => rows.filter(p => p.status === status).length;
    const skipped = (['duplicate', 'likely', 'repeated'] as const).filter(s => countOf(s) > 0);
    // A wrong rate silently distorts cost and P&L, and a name stored as a ticker
    // becomes a holding no price source can resolve. Rows we can't pin down
    // block the import until they're filled in by hand.
    const isRowUsable = (p: PreviewRow) =>
        isPlausibleFxRate(p.market, p.rate) && isValidTickerFormat(p.market, p.ticker);
    const blockedCount = newItems.filter(p => !isRowUsable(p)).length;

    /** Turn company names into tickers. Runs before dedup/FX because `tradeKey`
     *  includes the ticker — resolving later would compare 台積電 against 2330. */
    const resolveTickers = async (parsed: ParsedTransaction[]): Promise<Resolved[]> => {
        const needsLookup = (p: ParsedTransaction) =>
            // US names can be shaped exactly like symbols (APPLE), so every US
            // row is verified; TW/JP codes are numeric and self-evident.
            !p.ticker || !isValidTickerFormat(p.market, p.ticker) || p.market === 'US';

        // A code-shaped ticker is queried as-is so an exact hit can confirm it
        // (BRK.B stays BRK.B); only when it isn't code-shaped do we search the name.
        const queryFor = (p: ParsedTransaction) =>
            isValidTickerFormat(p.market, p.ticker) ? p.ticker : (p.name || p.ticker);

        const queries = new Map<string, { market: Market; query: string }>();
        for (const p of parsed) {
            if (!needsLookup(p)) continue;
            const query = queryFor(p);
            if (query) queries.set(`${p.market}|${query.toLowerCase()}`, { market: p.market, query });
        }

        const resolved = new Map<string, SymbolMatch | null>();
        if (queries.size > 0) {
            setLookupProgress({ done: 0, total: queries.size });
            const twListing = [...queries.values()].some(q => q.market === 'TW')
                ? await fetchTWListing()
                : null;
            let done = 0;
            for (const [key, { market, query }] of queries) {
                resolved.set(key, market === 'TW'
                    ? matchTWName(twListing, query)
                    // `undefined` (lookup unavailable) collapses to null here; the
                    // fallback below keeps code-shaped tickers rather than blocking.
                    : (await lookupSymbol(market, query)) ?? null);
                setLookupProgress({ done: ++done, total: queries.size });
            }
            setLookupProgress(null);
        }

        return parsed.map(p => {
            if (!needsLookup(p)) return { ...p, tickerSource: 'statement' as TickerSource, matchedName: p.name };
            const hit = resolved.get(`${p.market}|${queryFor(p).toLowerCase()}`);
            if (hit) {
                return {
                    ...p,
                    ticker: hit.symbol,
                    // Only call it a lookup when it actually changed something.
                    tickerSource: (hit.symbol === p.ticker ? 'statement' : 'lookup') as TickerSource,
                    matchedName: hit.description || p.name,
                };
            }
            // A lookup miss on something that already looks like a code (Finnhub
            // down, or a symbol it doesn't cover) shouldn't block the import.
            const keepable = p.ticker && isValidTickerFormat(p.market, p.ticker) && !looksLikeName(p.ticker);
            return {
                ...p,
                tickerSource: (keepable ? 'statement' : 'unknown') as TickerSource,
                matchedName: p.name,
            };
        });
    };

    /** Fill missing rates from the trade date's historical quote. Sequential on
     *  purpose: Yahoo rate-limits bursts, and dates repeat across rows anyway. */
    const resolveRates = async (parsed: Resolved[]): Promise<PreviewRow[]> => {
        const pending = new Map<string, { date: string; symbol: string }>();
        for (const p of parsed) {
            if (p.market === 'TW' || p.exchangeRate !== null) continue;
            const symbol = fxSymbolFor(p.market);
            pending.set(`${p.date}|${symbol}`, { date: p.date, symbol });
        }

        const fetched = new Map<string, number>();
        if (pending.size > 0) {
            setFxProgress({ done: 0, total: pending.size });
            let done = 0;
            for (const [key, { date, symbol }] of pending) {
                const rate = await fetchHistoricalExchangeRate(date, symbol);
                if (rate) fetched.set(key, rate);
                setFxProgress({ done: ++done, total: pending.size });
            }
            setFxProgress(null);
        }

        return parsed.map(p => {
            if (p.market === 'TW') return { ...p, rate: '1', rateSource: 'statement' as RateSource };
            if (p.exchangeRate !== null) return { ...p, rate: String(p.exchangeRate), rateSource: 'statement' as RateSource };
            const hit = fetched.get(`${p.date}|${fxSymbolFor(p.market)}`);
            return hit
                ? { ...p, rate: String(Number(hit.toFixed(4))), rateSource: 'history' as RateSource }
                : { ...p, rate: '', rateSource: 'unknown' as RateSource };
        });
    };

    const handleParse = async () => {
        if (!text.trim()) return;
        setParsing(true);
        setError(null);
        setPreview(null);
        try {
            const parsed = await parseStatementText(text.slice(0, MAX_CHARS));
            if (text.length > MAX_CHARS) setError(`內容過長，只解析了前 ${MAX_CHARS.toLocaleString()} 字，剩下的請分批匯入。`);
            if (parsed.length === 0) {
                setError('沒有解析出任何交易，請確認貼上的內容包含日期、代號、價格與股數。');
            } else {
                setPreview(await resolveRates(await resolveTickers(parsed)));
            }
        } catch (e: any) {
            setError(e.message || '解析失敗');
        } finally {
            setFxProgress(null);
            setLookupProgress(null);
            setParsing(false);
        }
    };

    const handleTickerChange = (index: number, value: string) => {
        const ticker = value.toUpperCase();
        setPreview(prev => prev?.map((row, i) => (
            i === index ? { ...row, ticker, tickerSource: 'manual', matchedName: '' } : row
        )) ?? prev);
    };

    const setIncluded = (index: number, include: boolean) => {
        setPreview(prev => prev?.map((row, i) => (i === index ? { ...row, include } : row)) ?? prev);
    };

    const handleRateChange = (index: number, value: string) => {
        setPreview(prev => prev?.map((row, i) => (
            i === index ? { ...row, rate: value, rateSource: 'manual' } : row
        )) ?? prev);
    };

    const handleConfirm = () => {
        // Only appends new records; existing data is never modified or removed
        if (newItems.length === 0 || blockedCount > 0) return;
        const now = Date.now();
        const txs: Transaction[] = newItems.map(({
            status: _status, matches: _matches, included: _included, include: _include, rate, rateSource: _src, name: _name, tickerSource: _tsrc, matchedName: _mname, ...p
        }, i) => ({
            id: generateId(),
            createdAt: now + i,
            ...p,
            exchangeRate: Number(rate),
            ...(p.market !== 'TW' ? { settlement: importSettlement } : {}),
            cashApplied: false,
        }));
        onImportTransactions(txs);
        setPreview(null);
        setText('');
    };

    return (
        <div ref={section} className="scroll-mt-20">
        <Card title="匯入股票交易紀錄">
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
                貼上券商對帳單、成交回報或交易明細，或上傳 CSV、Excel、PDF（可開有密碼的）。AI 解析後先讓你確認；帳號會先遮掉再送出。
                已經記過的會自動略過，包括日期差幾天、均價有小數差、或分批成交合記成一筆的情況。匯入只會新增，不會修改既有紀錄。
            </p>
            <StatementInput
                text={text}
                onText={setText}
                label="對帳單內容"
                disabled={parsing}
                placeholder={'例如：\n2026/07/10 現股買進 2330 台積電 1,000股 成交價2,400 手續費342\n07/12 買 AAPL 5股 @210.5 USD'}
            >
                <Button onClick={handleParse} disabled={parsing || !text.trim()} className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4" />
                    {lookupProgress ? `查代號中… (${lookupProgress.done}/${lookupProgress.total})`
                        : fxProgress ? `補匯率中… (${fxProgress.done}/${fxProgress.total})`
                        : parsing ? 'AI 解析中…' : 'AI 解析'}
                </Button>
            </StatementInput>
            {error && <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>}

            {preview && (
                <div className="mt-4 border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-gray-50 dark:bg-gray-700/50 text-xs font-medium text-gray-600 dark:text-gray-300 flex justify-between items-center gap-2 flex-wrap">
                        <span>
                            解析出 {rows.length} 筆交易，將匯入 {newItems.length} 筆
                            {skipped.length > 0 && (
                                <span className="block font-normal text-amber-700 dark:text-amber-400">
                                    預設略過：{skipped.map(s => `${STATUS_LABEL[s]} ${countOf(s)} 筆`).join('、')}。真的是另一筆就勾起來。
                                </span>
                            )}
                            {blockedCount > 0 && <span className="block text-red-500">{blockedCount} 筆的代號或匯率無法確認（紅框處），請手動填入後再匯入</span>}
                            {newItems.some(p => p.market !== 'TW') && (
                                <span className="flex items-center gap-1.5 mt-1 font-normal">
                                    外幣交易交割方式
                                    <select
                                        value={importSettlement}
                                        onChange={e => setImportSettlement(e.target.value === 'TWD' ? 'TWD' : 'FOREIGN')}
                                        className="text-xs rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-1 py-0.5"
                                    >
                                        <option value="TWD">台幣交割</option>
                                        <option value="FOREIGN">外幣交割</option>
                                    </select>
                                    <span className="text-gray-500 dark:text-gray-400">（匯入的歷史交易不會變動現金餘額）</span>
                                </span>
                            )}
                        </span>
                        <div className="flex gap-2">
                            <Button size="sm" onClick={handleConfirm} disabled={newItems.length === 0 || blockedCount > 0} className="flex items-center gap-1">
                                <Check className="w-3.5 h-3.5" /> 匯入 {newItems.length} 筆
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => setPreview(null)} className="flex items-center gap-1">
                                <X className="w-3.5 h-3.5" /> 取消
                            </Button>
                        </div>
                    </div>
                    <div className="max-h-96 overflow-auto">
                        <table className="w-full text-xs">
                            <thead className="text-gray-500 dark:text-gray-400">
                                <tr className="border-b border-gray-100 dark:border-gray-700">
                                    <th className="pl-3 py-1.5"><span className="sr-only">匯入</span></th>
                                    <th className="text-left px-2 py-1.5 font-medium">日期</th>
                                    <th className="text-left px-2 py-1.5 font-medium">類型</th>
                                    <th className="text-left px-2 py-1.5 font-medium">代號</th>
                                    <th className="text-right px-2 py-1.5 font-medium">價格</th>
                                    <th className="text-right px-2 py-1.5 font-medium">股數</th>
                                    <th className="text-right px-2 py-1.5 font-medium">費用</th>
                                    <th className="text-right px-3 py-1.5 font-medium">匯率</th>
                                </tr>
                            </thead>
                            <tbody className="text-gray-700 dark:text-gray-300">
                                {rows.map((p, i) => (
                                    <React.Fragment key={i}>
                                    <tr className={p.included ? '' : 'bg-gray-50 dark:bg-gray-900/40'}>
                                        <td className="pl-3 py-1.5 align-top"><input type="checkbox" className="accent-blue-600 mt-0.5" checked={p.included} onChange={e => setIncluded(i, e.target.checked)} aria-label={`匯入 ${p.date} ${p.ticker || p.name}`} /></td>
                                        <td className="px-2 py-1.5 whitespace-nowrap">{p.date}</td>
                                        <td className="px-2 py-1.5">
                                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                                p.type === 'BUY' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                                                : p.type === 'SELL' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                                                : 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                                            }`}>{p.type}</span>
                                        </td>
                                        <td className="px-2 py-1.5">
                                            <div className="flex items-center gap-1">
                                                <span className="text-gray-500 dark:text-gray-400">{p.market}</span>
                                                <span
                                                    title={TICKER_HINT[p.tickerSource]}
                                                    className={`text-[9px] px-1 rounded ${
                                                        isValidTickerFormat(p.market, p.ticker)
                                                            ? 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'
                                                            : 'bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-300'
                                                    }`}
                                                >{TICKER_LABEL[p.tickerSource]}</span>
                                                <div className="w-24">
                                                    <Input
                                                        value={p.ticker}
                                                        onChange={e => handleTickerChange(i, e.target.value)}
                                                        placeholder="代號"
                                                        className={`!px-1.5 !py-0.5 text-xs font-medium ${
                                                            isValidTickerFormat(p.market, p.ticker) ? '' : '!border-red-500'
                                                        }`}
                                                    />
                                                </div>
                                            </div>
                                            {(p.matchedName || p.name) && (
                                                <div className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 truncate max-w-[10rem]" title={p.matchedName || p.name}>
                                                    {p.matchedName || p.name}
                                                </div>
                                            )}
                                        </td>
                                        <td className="px-2 py-1.5 text-right tabular-nums">{p.price}</td>
                                        <td className="px-2 py-1.5 text-right tabular-nums">{amounts.qty(p.quantity)}</td>
                                        <td className="px-2 py-1.5 text-right tabular-nums">{p.fee + p.tax || '-'}</td>
                                        <td className="px-3 py-1.5 text-right tabular-nums">
                                            {p.market === 'TW' ? (
                                                <span className="text-gray-500 dark:text-gray-400">1</span>
                                            ) : (
                                                <div className="flex items-center justify-end gap-1">
                                                    <span
                                                        title={RATE_HINT[p.rateSource]}
                                                        className={`text-[9px] px-1 rounded ${
                                                            isPlausibleFxRate(p.market, p.rate)
                                                                ? 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'
                                                                : 'bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-300'
                                                        }`}
                                                    >{RATE_LABEL[p.rateSource]}</span>
                                                    <div className="w-24">
                                                        <Input
                                                            type="number"
                                                            step="0.0001"
                                                            value={p.rate}
                                                            onChange={e => handleRateChange(i, e.target.value)}
                                                            placeholder="匯率"
                                                            className={`!pl-1.5 !pr-6 !py-0.5 text-xs text-right tabular-nums ${
                                                                isPlausibleFxRate(p.market, p.rate) ? '' : '!border-red-500'
                                                            }`}
                                                        />
                                                    </div>
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                    <tr className={`border-b border-gray-100 dark:border-gray-700/50 ${p.included ? '' : 'bg-gray-50 dark:bg-gray-900/40'}`}>
                                        <td />
                                        <td colSpan={6} className={p.status === 'new' ? '' : `px-2 pb-1.5 text-[11px] ${STATUS_CLASS[p.status]}`}>
                                            {p.status !== 'new' && STATUS_LABEL[p.status]}
                                            {p.status === 'likely' && `，帳上：${p.matches.map(m => `${m.date} ${amounts.qty(m.quantity)} @ ${m.price}`).join('、')}`}
                                        </td>
                                    </tr>
                                    </React.Fragment>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </Card>
        </div>
    );
};
