import React, { useEffect, useMemo, useState } from 'react';
import type { Market, Transaction } from '../types';
import { Card } from './ui/Card';
import { Button } from './ui/Button';
import { fetchHistoricalExchangeRate, fetchTWListing, lookupSymbol } from '../services/api';
import { fxSymbolFor, isPlausibleFxRate } from '../utils/fx';
import { isValidTickerFormat, matchTWName, type SymbolMatch } from '../utils/ticker';
import { Wrench, Check, Trash2 } from 'lucide-react';
import { findDuplicateGroups } from '../utils/duplicates';
import { findLikelyDuplicates } from '../utils/statementMatch';
import { usePrivacy } from '../hooks/usePrivacy';
import { useCollection } from '../services/dataStore';
import { detectSplits, type DetectedSplit } from '../services/splitDetection';
import { formatRatio } from '../utils/splits';
import { generateId } from '../utils/id';
import { notify } from '../utils/notify';

interface DataRepairProps {
    transactions: Transaction[];
    onUpdateTransactions: (txs: Transaction[]) => void;
    /** Delete one trade (undoable from the toast) */
    onDeleteTransaction?: (id: string) => void;
}

const TYPE_LABEL: Record<Transaction['type'], string> = { BUY: '買入', SELL: '賣出', DIVIDEND: '股利', DEPOSIT: '入金', WITHDRAW: '出金' };

interface RateSuggestion {
    tx: Transaction;
    /** null = no historical quote available, so this row can't be repaired. */
    rate: number | null;
    selected: boolean;
}

interface TickerSuggestion {
    /** Every transaction sharing this market+ticker — they must move together,
     *  or one position turns into two. */
    txs: Transaction[];
    market: Market;
    current: string;
    ticker: string | null;
    name: string;
    selected: boolean;
}

export const DataRepair: React.FC<DataRepairProps> = ({ transactions, onUpdateTransactions, onDeleteTransaction }) => {
    const amounts = usePrivacy();
    // Identical trades — usually the same trade entered twice
    const duplicateGroups = useMemo(() => findDuplicateGroups(transactions), [transactions]);
    // Close, not identical: a statement's settlement date, a rounded price
    const likelyPairs = useMemo(() => findLikelyDuplicates(transactions), [transactions]);
    // ---- stock splits ----
    const [splits, setSplits] = useCollection('splits');
    const [detected, setDetected] = useState<DetectedSplit[] | null>(null);
    const [splitForm, setSplitForm] = useState({ market: 'TW' as Market, ticker: '', date: '', before: '1', after: '' });

    useEffect(() => {
        let cancelled = false;
        detectSplits(transactions, splits).then(found => { if (!cancelled) setDetected(found); }).catch(() => { if (!cancelled) setDetected([]); });
        return () => { cancelled = true; };
    }, [transactions, splits]);

    const addSplit = (input: { market: Market; ticker: string; date: string; ratio: number; note: string }) => {
        const ticker = input.ticker.trim().toUpperCase();
        if (splits.some(x => x.market === input.market && x.ticker === ticker && x.date === input.date)) {
            notify('這筆分割已經記錄過了', { kind: 'warning' });
            return;
        }
        // Shares affected, for the confirmation toast
        const before = transactions.filter(t => t.market === input.market && t.ticker === ticker && t.date < input.date);
        setSplits(prev => [...prev, { id: generateId(), ...input, ticker, createdAt: Date.now() }]);
        notify(`已記錄 ${ticker} 於 ${input.date} 分割 ${formatRatio(input.ratio)}，${before.length} 筆分割前的交易改以新股數計算`, { kind: 'success' });
    };

    const handleManualSplit = () => {
        const before = parseFloat(splitForm.before);
        const after = parseFloat(splitForm.after);
        const ticker = splitForm.ticker.trim().toUpperCase();
        if (!ticker || !/^\d{4}-\d{2}-\d{2}$/.test(splitForm.date) || !(before > 0) || !(after > 0) || before === after) {
            notify('請填寫代號、生效日，以及分割前後的股數（例如 1 → 4）', { kind: 'warning' });
            return;
        }
        addSplit({ market: splitForm.market, ticker, date: splitForm.date, ratio: after / before, note: '手動輸入' });
        setSplitForm(f => ({ ...f, ticker: '', date: '', before: '1', after: '' }));
    };

    // Foreign trades recorded before the settlement option existed (counted as TWD)
    const unsettled = useMemo(() => transactions.filter(t => t.market !== 'TW' && !t.settlement && t.ticker !== 'CASH'), [transactions]);
    const [rateProgress, setRateProgress] = useState<{ done: number; total: number } | null>(null);
    const [rateSuggestions, setRateSuggestions] = useState<RateSuggestion[] | null>(null);
    const [rateError, setRateError] = useState<string | null>(null);

    const [tickerProgress, setTickerProgress] = useState<{ done: number; total: number } | null>(null);
    const [tickerSuggestions, setTickerSuggestions] = useState<TickerSuggestion[] | null>(null);
    const [tickerError, setTickerError] = useState<string | null>(null);

    // Foreign trades whose stored rate can't be right — chiefly the 1s that
    // older imports filled in when the statement didn't state a rate.
    const rateSuspects = useMemo(
        () => transactions.filter(t => t.market !== 'TW' && !isPlausibleFxRate(t.market, t.exchangeRate)),
        [transactions]
    );

    // Securities whose "ticker" is really a company name — these never resolve
    // to a price. Grouped by market+ticker so a fix covers all their trades.
    const tickerSuspects = useMemo(() => {
        const groups = new Map<string, Transaction[]>();
        for (const t of transactions) {
            if (t.type === 'DEPOSIT' || t.type === 'WITHDRAW' || t.ticker === 'CASH') continue;
            if (isValidTickerFormat(t.market, t.ticker)) continue;
            const key = `${t.market}|${t.ticker}`;
            const group = groups.get(key);
            if (group) group.push(t);
            else groups.set(key, [t]);
        }
        return groups;
    }, [transactions]);

    const handleCheckRates = async () => {
        setRateError(null);
        setRateSuggestions(null);
        const pending = new Map<string, { date: string; symbol: string }>();
        for (const t of rateSuspects) {
            const symbol = fxSymbolFor(t.market);
            pending.set(`${t.date}|${symbol}`, { date: t.date, symbol });
        }

        const fetched = new Map<string, number>();
        setRateProgress({ done: 0, total: pending.size });
        let done = 0;
        // Sequential: Yahoo rate-limits bursts and dates repeat across trades.
        for (const [key, { date, symbol }] of pending) {
            const rate = await fetchHistoricalExchangeRate(date, symbol);
            if (rate) fetched.set(key, rate);
            setRateProgress({ done: ++done, total: pending.size });
        }
        setRateProgress(null);

        const rows = rateSuspects.map(tx => {
            const hit = fetched.get(`${tx.date}|${fxSymbolFor(tx.market)}`);
            const rate = hit ? Number(hit.toFixed(4)) : null;
            return { tx, rate, selected: rate !== null };
        });
        if (rows.every(r => r.rate === null)) {
            setRateError('無法取得任何歷史匯率，可能是 Yahoo 暫時擋住，稍後再試一次。');
        }
        setRateSuggestions(rows);
    };

    const handleCheckTickers = async () => {
        setTickerError(null);
        setTickerSuggestions(null);
        const groups = [...tickerSuspects.values()];
        setTickerProgress({ done: 0, total: groups.length });

        // One listing fetch covers every TW row; US/JP need a search each.
        const listing = groups.some(txs => txs[0].market === 'TW') ? await fetchTWListing() : null;

        const rows: TickerSuggestion[] = [];
        let done = 0;
        for (const txs of groups) {
            const { market, ticker } = txs[0];
            const match: SymbolMatch | null = market === 'TW'
                ? matchTWName(listing, ticker)
                : (await lookupSymbol(market, ticker)) ?? null;

            rows.push({
                txs,
                market,
                current: ticker,
                ticker: match?.symbol ?? null,
                name: match?.description ?? '',
                selected: match !== null,
            });
            setTickerProgress({ done: ++done, total: groups.length });
        }
        setTickerProgress(null);

        if (rows.every(r => r.ticker === null)) {
            setTickerError('查不到對應代號，可能是興櫃股票或查詢服務暫時無法使用，請到交易列表手動修改。');
        }
        setTickerSuggestions(rows);
    };

    const applicableRates = (rateSuggestions ?? []).filter(s => s.selected && s.rate !== null);
    const applicableTickers = (tickerSuggestions ?? []).filter(s => s.selected && s.ticker !== null);

    const handleApplyRates = () => {
        if (applicableRates.length === 0) return;
        onUpdateTransactions(applicableRates.map(s => ({ ...s.tx, exchangeRate: s.rate as number })));
        setRateSuggestions(null);
    };

    const handleApplyTickers = () => {
        if (applicableTickers.length === 0) return;
        onUpdateTransactions(
            applicableTickers.flatMap(s => s.txs.map(tx => ({ ...tx, ticker: s.ticker as string })))
        );
        setTickerSuggestions(null);
    };

    const sectionHeader = 'text-sm font-medium text-gray-700 dark:text-gray-200 mb-1';
    const sectionNote = 'text-xs text-gray-500 dark:text-gray-400 mb-3';

    return (
        <Card title="資料修復">
            {/* ---------------- stock splits ---------------- */}
            <h4 className={sectionHeader}>股票分割</h4>
            <p className={sectionNote}>
                分割後報價會變成新股數的價格，但分割前記的交易還是舊股數。記錄分割後，分割前的交易會自動以「股數 × 比例、價格 ÷ 比例」計算（金額不變），不需要改舊交易。日股會從 Yahoo!ファイナンス 自動偵測，美股、台股請手動輸入。
            </p>
            {detected === null ? (
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">正在檢查日股是否有分割…</p>
            ) : detected.length > 0 && (
                <div className="mb-3 border border-amber-200 dark:border-amber-800/60 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-amber-50 dark:bg-amber-900/20 text-xs font-medium text-amber-700 dark:text-amber-300">偵測到尚未套用的分割</div>
                    {detected.map(d => {
                        const affected = transactions.filter(t => t.market === d.market && t.ticker === d.ticker && t.date < d.date && (t.type === 'BUY' || t.type === 'SELL'));
                        return (
                            <div key={`${d.ticker}|${d.date}`} className="px-3 py-2 text-xs flex items-center gap-2 flex-wrap border-t border-amber-100 dark:border-amber-900/40 first:border-t-0">
                                <span className="font-medium text-gray-700 dark:text-gray-200">{d.market}:{d.ticker}</span>
                                <span className="text-gray-500 dark:text-gray-400">{d.date} 起 {formatRatio(d.ratio)}，影響 {affected.length} 筆分割前的交易</span>
                                <span className="flex-1" />
                                <Button size="sm" onClick={() => addSplit({ ...d, note: '自動偵測（Yahoo!ファイナンス）' })} className="flex items-center gap-1">
                                    <Check className="w-3.5 h-3.5" /> 套用
                                </Button>
                            </div>
                        );
                    })}
                </div>
            )}
            {splits.length > 0 && (
                <div className="mb-3 text-xs space-y-1">
                    {splits.map(x => {
                        const before = transactions.filter(t => t.market === x.market && t.ticker === x.ticker && t.date < x.date && (t.type === 'BUY' || t.type === 'SELL'));
                        return (
                            <div key={x.id} className="flex items-center gap-2 text-gray-600 dark:text-gray-300">
                                <span className="font-medium">{x.market}:{x.ticker}</span>
                                <span>{x.date} 起 {formatRatio(x.ratio)}</span>
                                <span className="text-gray-500 dark:text-gray-400">{before.length} 筆交易以新股數計算{x.note ? `・${x.note}` : ''}</span>
                                <span className="flex-1" />
                                <button
                                    onClick={() => {
                                        if (window.confirm(`刪除 ${x.ticker} 的分割紀錄？分割前的交易會恢復以原股數計算。`)) setSplits(prev => prev.filter(y => y.id !== x.id));
                                    }}
                                    className="flex items-center gap-1 text-red-500 hover:text-red-700 dark:hover:text-red-300"
                                    aria-label={`刪除 ${x.ticker} 分割紀錄`}
                                >
                                    <Trash2 className="w-3.5 h-3.5" /> 刪除
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}
            <div className="flex items-end gap-2 flex-wrap mb-6 text-xs">
                <select value={splitForm.market} onChange={e => setSplitForm(f => ({ ...f, market: e.target.value as Market }))} className="rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-1.5 py-1.5" aria-label="市場">
                    <option value="TW">台股</option><option value="US">美股</option><option value="JP">日股</option>
                </select>
                <input value={splitForm.ticker} onChange={e => setSplitForm(f => ({ ...f, ticker: e.target.value }))} placeholder="代號" aria-label="代號" className="w-20 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-1.5 py-1.5" />
                <label className="flex flex-col gap-0.5 text-gray-500">生效日
                    <input type="date" value={splitForm.date} onChange={e => setSplitForm(f => ({ ...f, date: e.target.value }))} className="rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-1.5 py-1" />
                </label>
                <span className="flex items-center gap-1 text-gray-500">
                    <input value={splitForm.before} onChange={e => setSplitForm(f => ({ ...f, before: e.target.value }))} inputMode="decimal" aria-label="分割前股數" className="w-12 text-right rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-1.5 py-1.5" />
                    股 →
                    <input value={splitForm.after} onChange={e => setSplitForm(f => ({ ...f, after: e.target.value }))} inputMode="decimal" placeholder="4" aria-label="分割後股數" className="w-14 text-right rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-1.5 py-1.5" />
                    股
                </span>
                <Button size="sm" variant="secondary" onClick={handleManualSplit}>新增分割</Button>
            </div>

            {/* ---------------- duplicates ---------------- */}
            <h4 className={sectionHeader}>重複交易</h4>
            <p className={sectionNote}>
                日期、類型、代號、價格、股數都相同的交易，通常是同一筆記了兩次；但同一天同價同量分兩次成交也有可能，請確認後再刪除多餘的那筆（刪除後可從通知復原）。
            </p>
            {duplicateGroups.length === 0 ? (
                <p className="text-sm text-green-600 dark:text-green-400 mb-6">沒有重複的交易。</p>
            ) : (
                <div className="mb-6 border border-amber-200 dark:border-amber-800/60 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-amber-50 dark:bg-amber-900/20 text-xs font-medium text-amber-700 dark:text-amber-300">
                        {duplicateGroups.length} 組可能重複（共 {duplicateGroups.reduce((n, g) => n + g.length, 0)} 筆）
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-700">
                        {duplicateGroups.map(group => (
                            <div key={group[0].id} className="px-3 py-2 text-xs">
                                <div className="font-medium text-gray-700 dark:text-gray-200 mb-1">
                                    {group[0].date} {TYPE_LABEL[group[0].type]} {group[0].market}:{group[0].ticker} {group[0].price} × {amounts.qty(group[0].quantity)}
                                </div>
                                {group.map((tx, i) => (
                                    <div key={tx.id} className="flex items-center gap-2 text-gray-500 dark:text-gray-400 py-0.5">
                                        <span className="w-10 shrink-0">第 {i + 1} 筆</span>
                                        <span className="shrink-0">建立於 {new Date(tx.createdAt).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                                        <span className="shrink-0">手續費 {tx.fee}</span>
                                        {tx.note && <span className="truncate" title={tx.note}>「{tx.note}」</span>}
                                        <span className="flex-1" />
                                        {onDeleteTransaction && (
                                            <button
                                                onClick={() => onDeleteTransaction(tx.id)}
                                                className="flex items-center gap-1 text-red-500 hover:text-red-700 dark:hover:text-red-300 shrink-0"
                                                aria-label={`刪除第 ${i + 1} 筆`}
                                            >
                                                <Trash2 className="w-3.5 h-3.5" /> 刪除
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {likelyPairs.length > 0 && (
                <div className="mb-6 border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-gray-50 dark:bg-gray-700/50 text-xs text-gray-600 dark:text-gray-300">
                        <span className="font-medium">{likelyPairs.length} 組很像同一筆</span>：股數相同，日期或價格只差一點，可能是手動記過又從對帳單匯入。確實是兩筆就不用理會。
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-700">
                        {likelyPairs.map(pair => (
                            <div key={pair[0].id} className="px-3 py-2 text-xs">
                                <div className="font-medium text-gray-700 dark:text-gray-200 mb-1">{TYPE_LABEL[pair[0].type]} {pair[0].market}:{pair[0].ticker}</div>
                                {pair.map(tx => (
                                    <div key={tx.id} className="flex items-center gap-2 text-gray-500 dark:text-gray-400 py-0.5 tabular-nums">
                                        <span className="shrink-0">{tx.date}</span>
                                        <span className="shrink-0">{amounts.qty(tx.quantity)} @ {tx.price}</span>
                                        {tx.note && <span className="truncate" title={tx.note}>「{tx.note}」</span>}
                                        <span className="flex-1" />
                                        {onDeleteTransaction && (
                                            <button onClick={() => onDeleteTransaction(tx.id)} className="flex items-center gap-1 text-red-500 hover:text-red-700 dark:hover:text-red-300 shrink-0" aria-label={`刪除 ${tx.date} 那筆`}>
                                                <Trash2 className="w-3.5 h-3.5" /> 刪除
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* ---------------- settlement ---------------- */}
            <h4 className={sectionHeader}>外幣交易交割方式</h4>
            <p className={sectionNote}>
                未標記交割方式的外幣交易一律視為台幣交割（賣出時實現匯率損益）。如果你是用外幣帳戶交割，可以一次標記；這只影響損益計算，不會變動現金餘額。個別交易也可以在交易紀錄裡編輯。
            </p>
            {unsettled.length === 0 ? (
                <p className="text-sm text-green-600 dark:text-green-400 mb-6">所有外幣交易都已標記交割方式。</p>
            ) : (
                <div className="flex items-center gap-2 flex-wrap mb-6">
                    <span className="text-sm text-gray-600 dark:text-gray-300">{unsettled.length} 筆未標記：</span>
                    {([['TWD', '全部設為台幣交割'], ['FOREIGN', '全部設為外幣交割']] as const).map(([value, label]) => (
                        <Button
                            key={value}
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                                if (window.confirm(`將 ${unsettled.length} 筆外幣交易標記為${value === 'TWD' ? '台幣' : '外幣'}交割？`)) {
                                    onUpdateTransactions(unsettled.map(t => ({ ...t, settlement: value })));
                                }
                            }}
                        >
                            {label}
                        </Button>
                    ))}
                </div>
            )}

            {/* ---------------- exchange rates ---------------- */}
            <h4 className={sectionHeader}>匯率</h4>
            <p className={sectionNote}>
                找出匯率明顯不合理的外幣交易（例如匯入時被填成 1），改用交易當日的歷史匯率。只會更動你勾選的紀錄。
            </p>

            {rateSuspects.length === 0 ? (
                <p className="text-sm text-green-600 dark:text-green-400">所有外幣交易的匯率看起來正常。</p>
            ) : (
                <>
                    <div className="flex items-center gap-2 flex-wrap">
                        <Button onClick={handleCheckRates} disabled={!!rateProgress} className="flex items-center gap-2">
                            <Wrench className="w-4 h-4" />
                            {rateProgress ? `查詢中… (${rateProgress.done}/${rateProgress.total})` : `檢查匯率（${rateSuspects.length} 筆可疑）`}
                        </Button>
                        {rateError && <span className="text-xs text-red-500">{rateError}</span>}
                    </div>

                    {rateSuggestions && (
                        <div className="mt-4 border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                            <div className="px-3 py-2 bg-gray-50 dark:bg-gray-700/50 text-xs font-medium text-gray-600 dark:text-gray-300 flex justify-between items-center gap-2 flex-wrap">
                                <span>可修復 {applicableRates.length} / {rateSuggestions.length} 筆</span>
                                <Button size="sm" onClick={handleApplyRates} disabled={applicableRates.length === 0} className="flex items-center gap-1">
                                    <Check className="w-3.5 h-3.5" /> 套用 {applicableRates.length} 筆
                                </Button>
                            </div>
                            <div className="max-h-64 overflow-y-auto">
                                <table className="w-full text-xs">
                                    <thead className="text-gray-500 dark:text-gray-400">
                                        <tr className="border-b border-gray-100 dark:border-gray-700">
                                            <th className="px-3 py-1.5 w-8"></th>
                                            <th className="text-left px-2 py-1.5 font-medium">日期</th>
                                            <th className="text-left px-2 py-1.5 font-medium">代號</th>
                                            <th className="text-right px-2 py-1.5 font-medium">現有</th>
                                            <th className="text-right px-3 py-1.5 font-medium">建議</th>
                                        </tr>
                                    </thead>
                                    <tbody className="text-gray-700 dark:text-gray-300">
                                        {rateSuggestions.map(s => (
                                            <tr key={s.tx.id} className={`border-b border-gray-50 dark:border-gray-700/50 ${s.rate === null ? 'opacity-50' : ''}`}>
                                                <td className="px-3 py-1.5">
                                                    <input
                                                        type="checkbox"
                                                        checked={s.selected}
                                                        disabled={s.rate === null}
                                                        onChange={() => setRateSuggestions(prev => prev?.map(r => (
                                                            r.tx.id === s.tx.id && r.rate !== null ? { ...r, selected: !r.selected } : r
                                                        )) ?? prev)}
                                                        className="accent-blue-600"
                                                    />
                                                </td>
                                                <td className="px-2 py-1.5 whitespace-nowrap">{s.tx.date}</td>
                                                <td className="px-2 py-1.5 font-medium">{s.tx.market}:{s.tx.ticker}</td>
                                                <td className="px-2 py-1.5 text-right tabular-nums text-red-500">{s.tx.exchangeRate}</td>
                                                <td className="px-3 py-1.5 text-right tabular-nums">
                                                    {s.rate === null
                                                        ? <span className="text-gray-500 dark:text-gray-400">查無</span>
                                                        : <span className="text-green-600 dark:text-green-400">{s.rate}</span>}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </>
            )}

            {/* ---------------- tickers ---------------- */}
            <h4 className={`${sectionHeader} mt-6`}>代號</h4>
            <p className={sectionNote}>
                找出代號被寫成公司名稱的交易（這種持股永遠抓不到報價），查出正確代號。同一檔股票的所有交易會一起更新。
            </p>

            {tickerSuspects.size === 0 ? (
                <p className="text-sm text-green-600 dark:text-green-400">所有交易的代號格式看起來正常。</p>
            ) : (
                <>
                    <div className="flex items-center gap-2 flex-wrap">
                        <Button onClick={handleCheckTickers} disabled={!!tickerProgress} className="flex items-center gap-2">
                            <Wrench className="w-4 h-4" />
                            {tickerProgress ? `查詢中… (${tickerProgress.done}/${tickerProgress.total})` : `檢查代號（${tickerSuspects.size} 檔可疑）`}
                        </Button>
                        {tickerError && <span className="text-xs text-red-500">{tickerError}</span>}
                    </div>

                    {tickerSuggestions && (
                        <div className="mt-4 border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                            <div className="px-3 py-2 bg-gray-50 dark:bg-gray-700/50 text-xs font-medium text-gray-600 dark:text-gray-300 flex justify-between items-center gap-2 flex-wrap">
                                <span>可修復 {applicableTickers.length} / {tickerSuggestions.length} 檔</span>
                                <Button size="sm" onClick={handleApplyTickers} disabled={applicableTickers.length === 0} className="flex items-center gap-1">
                                    <Check className="w-3.5 h-3.5" /> 套用 {applicableTickers.length} 檔
                                </Button>
                            </div>
                            <div className="max-h-64 overflow-y-auto">
                                <table className="w-full text-xs">
                                    <thead className="text-gray-500 dark:text-gray-400">
                                        <tr className="border-b border-gray-100 dark:border-gray-700">
                                            <th className="px-3 py-1.5 w-8"></th>
                                            <th className="text-left px-2 py-1.5 font-medium">現有</th>
                                            <th className="text-right px-2 py-1.5 font-medium">筆數</th>
                                            <th className="text-left px-3 py-1.5 font-medium">建議</th>
                                        </tr>
                                    </thead>
                                    <tbody className="text-gray-700 dark:text-gray-300">
                                        {tickerSuggestions.map(s => (
                                            <tr key={`${s.market}|${s.current}`} className={`border-b border-gray-50 dark:border-gray-700/50 ${s.ticker === null ? 'opacity-50' : ''}`}>
                                                <td className="px-3 py-1.5">
                                                    <input
                                                        type="checkbox"
                                                        checked={s.selected}
                                                        disabled={s.ticker === null}
                                                        onChange={() => setTickerSuggestions(prev => prev?.map(r => (
                                                            r.current === s.current && r.market === s.market && r.ticker !== null
                                                                ? { ...r, selected: !r.selected }
                                                                : r
                                                        )) ?? prev)}
                                                        className="accent-blue-600"
                                                    />
                                                </td>
                                                <td className="px-2 py-1.5 text-red-500">{s.market}:{s.current}</td>
                                                <td className="px-2 py-1.5 text-right tabular-nums text-gray-500 dark:text-gray-400">{s.txs.length}</td>
                                                <td className="px-3 py-1.5">
                                                    {s.ticker === null
                                                        ? <span className="text-gray-500 dark:text-gray-400">查無</span>
                                                        : (
                                                            <span className="text-green-600 dark:text-green-400 font-medium">
                                                                {s.ticker}
                                                                {s.name && <span className="ml-1 text-gray-500 dark:text-gray-400 font-normal">{s.name}</span>}
                                                            </span>
                                                        )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </>
            )}
        </Card>
    );
};
