import React, { useMemo, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import type { Market } from '../../types';
import { useLedger } from '../../hooks/useLedger';
import { useKept } from '../../hooks/useKept';
import { usePrivacy } from '../../hooks/usePrivacy';
import { useCollection } from '../../services/dataStore';
import { fetchTWListing, getStockName } from '../../services/api';
import { parseHoldingsWithAI } from '../../services/ai';
import { checkHoldings, mergeHoldings, type HoldingCheckRow, type HoldingIssue } from '../../utils/holdingsCheck';
import { parseHoldingsTable, type HoldingRow } from '../../utils/statementTable';
import { isValidTickerFormat, matchTWName, normalizeTWName } from '../../utils/ticker';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { StatementReader } from './StatementReader';
import { fieldClass } from './ledgerUi';

const MARKETS: { id: Market; label: string }[] = [{ id: 'TW', label: '台股' }, { id: 'US', label: '美股' }, { id: 'JP', label: '日股' }];
const CURRENCY = { TW: 'TWD', US: 'USD', JP: 'JPY' } as const;
const TYPE_LABEL: Record<string, string> = { BUY: '買入', SELL: '賣出', DIVIDEND: '股利' };
const ISSUE: Record<HoldingIssue, { label: string; className: string }> = {
    quantity: { label: '股數不符', className: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300' },
    only_statement: { label: '帳上沒有', className: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300' },
    only_app: { label: '庫存表沒有', className: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' },
    cost: { label: '均價不同', className: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300' },
    ok: { label: '一致', className: '' },
};

interface Table { id: number; rows: HoldingRow[] }

/** 庫存對帳: a broker's 庫存市值表 against what the recorded trades add up to. */
export const HoldingsCheckView: React.FC = () => {
    const { today, openTrade, deleteTrade } = useLedger();
    const amounts = usePrivacy();
    const [trades] = useCollection('trades');
    const [splits] = useCollection('splits');
    const [bonds] = useCollection('bonds');
    const [tables, setTables] = useKept<Table[]>('check:holdings', []);
    const [asOf, setAsOf] = useKept('check:holdings:date', today);
    const [market, setMarket] = useKept<Market>('check:holdings:market', 'TW');
    const [showOk, setShowOk] = useState(false);

    /** Codes for rows that only print a name: the app's own holdings first, then the TW listing */
    const read = async (rows: HoldingRow[]) => {
        const own = [...new Map(trades.map(t => [`${t.market}:${t.ticker}`, t])).values()];
        const listing = rows.some(r => r.market === 'TW' && !isValidTickerFormat('TW', r.ticker)) ? await fetchTWListing().catch(() => null) : null;
        const named = rows.map(r => {
            if (isValidTickerFormat(r.market, r.ticker)) return r;
            const label = r.name || r.ticker;
            const known = own.find(t => t.market === r.market && normalizeTWName(getStockName(t.market, t.ticker) ?? '') === normalizeTWName(label));
            return { ...r, name: label, ticker: known?.ticker ?? (r.market === 'TW' ? matchTWName(listing, label)?.symbol : undefined) ?? '' };
        });
        setTables(prev => [...prev, { id: (prev.at(-1)?.id ?? 0) + 1, rows: named }]);
    };
    const setTicker = (table: number, index: number, ticker: string) => setTables(prev => prev.map(t => (t.id !== table ? t : { ...t, rows: t.rows.map((r, i) => (i === index ? { ...r, ticker: ticker.trim().toUpperCase() } : r)) })));

    const statement = useMemo(() => tables.flatMap(t => t.rows).filter(r => r.ticker), [tables]);
    const unnamed = tables.flatMap(t => t.rows.flatMap((r, i) => (r.ticker ? [] : [{ table: t.id, index: i, row: r }])));
    const covered = useMemo(() => [...new Set(tables.flatMap(t => t.rows).map(r => r.market))], [tables]);
    const result = useMemo(() => (statement.length === 0 ? null : checkHoldings({
        statement, trades, splits, asOf, markets: covered, exclude: new Set(bonds.map(b => b.ticker)),
    })), [statement, trades, splits, asOf, covered, bonds]);
    const problems = result?.rows.filter(r => r.issue !== 'ok') ?? [];
    const agreed = result?.rows.filter(r => r.issue === 'ok') ?? [];

    return (
        <div className="space-y-4">
            <Card title="庫存市值表">
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                    從券商 app 或網站複製庫存表貼上，或上傳 CSV、Excel、PDF、截圖。檔案在這台電腦上讀取，和你記錄的交易算出來的股數、均價逐檔比對，不會改動任何資料。
                </p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-3 text-sm text-gray-700 dark:text-gray-300">
                    <label className="flex items-center gap-2">庫存日期
                        <input type="date" value={asOf} max={today} onChange={e => { if (e.target.value) setAsOf(e.target.value); }} className={`${fieldClass} py-1.5`} />
                    </label>
                    <label className="flex items-center gap-2">沒標市場時當作
                        <select value={market} onChange={e => setMarket(e.target.value as Market)} className={`${fieldClass} py-1.5`}>
                            {MARKETS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                        </select>
                    </label>
                </div>
                <StatementReader
                    label="庫存市值表內容"
                    placeholder={'股票代號\t股票名稱\t庫存股數\t成交均價\t現價\t市值\n2330\t台積電\t1,000\t…'}
                    parse={text => parseHoldingsTable(text, market)}
                    parseWithAI={parseHoldingsWithAI}
                    onRead={read}
                    action={tables.length > 0 ? '再加一份' : '開始比對'}
                />
                {tables.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 mt-3 text-xs text-gray-600 dark:text-gray-300">
                        {tables.map((t, i) => (
                            <span key={t.id} className="inline-flex items-center gap-1 rounded-full bg-gray-100 dark:bg-gray-700 pl-2.5 pr-1 py-0.5">
                                第 {i + 1} 份・{t.rows.length} 檔
                                <button onClick={() => setTables(prev => prev.filter(x => x.id !== t.id))} aria-label={`移除第 ${i + 1} 份`} className="p-0.5 rounded-full hover:bg-gray-200 dark:hover:bg-gray-600"><X size={12} /></button>
                            </span>
                        ))}
                        <span className="text-gray-500 dark:text-gray-400">有好幾家券商就一份一份加，同一檔的股數會合計。</span>
                    </div>
                )}
            </Card>

            {unnamed.length > 0 && (
                <Card title={`${unnamed.length} 檔認不出代號`}>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">填上代號才會納入比對。</p>
                    <div className="space-y-2">
                        {unnamed.map(u => (
                            <form key={`${u.table}-${u.index}`} className="flex items-center gap-2 text-sm" onSubmit={e => { e.preventDefault(); setTicker(u.table, u.index, String(new FormData(e.currentTarget).get('ticker') ?? '')); }}>
                                <span className="flex-1 truncate text-gray-800 dark:text-gray-200">{u.row.name}・{amounts.qty(u.row.quantity)} 股</span>
                                <input name="ticker" aria-label={`${u.row.name} 的代號`} placeholder="代號" className={`${fieldClass} w-28 py-1.5`} />
                                <Button size="sm" variant="secondary" type="submit">套用</Button>
                            </form>
                        ))}
                    </div>
                </Card>
            )}

            {result && (
                <Card title="比對結果" action={<span className="text-xs text-gray-500 dark:text-gray-400">{asOf}・{covered.map(m => MARKETS.find(x => x.id === m)!.label).join('、')}・庫存表 {mergeHoldings(statement).length} 檔</span>}>
                    {problems.length === 0
                        ? <p className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400"><CheckCircle2 size={18} />{agreed.length} 檔的股數和均價都一致</p>
                        : <p className="text-sm text-gray-700 dark:text-gray-300">{agreed.length} 檔一致，{problems.length} 檔要看一下。</p>}
                    <div className="mt-3 divide-y divide-gray-100 dark:divide-gray-700/60">
                        {problems.map(r => <CheckRow key={`${r.market}:${r.ticker}`} row={r} asOf={asOf} onOpenTrade={openTrade} onDeleteTrade={deleteTrade} />)}
                    </div>
                    {agreed.length > 0 && (
                        <div className="mt-3">
                            <button onClick={() => setShowOk(v => !v)} aria-expanded={showOk} className="text-xs text-emerald-700 dark:text-emerald-400">{showOk ? '收起' : '顯示'}一致的 {agreed.length} 檔</button>
                            {showOk && (
                                <ul className="mt-2 grid sm:grid-cols-2 gap-x-6 text-sm text-gray-700 dark:text-gray-300">
                                    {agreed.map(r => <li key={`${r.market}:${r.ticker}`} className="flex justify-between gap-3 py-1 tabular-nums"><span className="truncate">{r.ticker} {r.name || getStockName(r.market, r.ticker)}</span><span>{amounts.qty(r.appQuantity)} 股</span></li>)}
                                </ul>
                            )}
                        </div>
                    )}
                </Card>
            )}
        </div>
    );
};

const CheckRow: React.FC<{
    row: HoldingCheckRow;
    asOf: string;
    onOpenTrade: ReturnType<typeof useLedger>['openTrade'];
    onDeleteTrade: ReturnType<typeof useLedger>['deleteTrade'];
}> = ({ row: r, asOf, onOpenTrade, onDeleteTrade }) => {
    const amounts = usePrivacy();
    const currency = CURRENCY[r.market];
    const price = (v: number | null) => (v === null ? '—' : v.toLocaleString(undefined, { maximumFractionDigits: 2 }));
    const missing = Math.abs(r.difference);
    return (
        <div className="py-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${ISSUE[r.issue].className}`}>{ISSUE[r.issue].label}</span>
                <span className="text-sm font-medium text-gray-900 dark:text-gray-100">{r.ticker} <span className="font-normal text-gray-500 dark:text-gray-400">{r.name || getStockName(r.market, r.ticker)}</span></span>
                <span className="ml-auto text-sm tabular-nums text-gray-700 dark:text-gray-300">
                    {r.issue === 'cost'
                        ? <>均價 庫存表 {price(r.statementCost)}・帳上 {price(r.appCost)}</>
                        : <>庫存表 {amounts.qty(r.statementQuantity)}・帳上 {amounts.qty(r.appQuantity)}・<strong className="font-semibold text-gray-900 dark:text-white">{amounts.hidden ? '' : r.difference > 0 ? '多 ' : '少 '}{amounts.qty(missing)}</strong></>}
                </span>
            </div>
            {r.issue === 'cost' && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">股數一致。券商常把手續費、現金股利或先進先出算進成本，差距大才需要查買入價。</p>}
            {r.hints.map((h, i) => (
                <div key={i} className="mt-1.5 text-xs text-gray-600 dark:text-gray-300">
                    <p>{h.message}</p>
                    {h.trades.map(t => (
                        <div key={t.id} className="flex items-center gap-3 mt-1 pl-3 border-l-2 border-gray-200 dark:border-gray-600 tabular-nums">
                            <span className="min-w-0 truncate">{t.date} {TYPE_LABEL[t.type]} {amounts.qty(t.quantity)} @ {price(t.price)}</span>
                            <button onClick={() => onOpenTrade({ id: t.id })} className="shrink-0 text-blue-600 dark:text-blue-400">查看</button>
                            {h.kind === 'duplicate' && <button onClick={() => onDeleteTrade(t.id)} className="shrink-0 text-red-600 dark:text-red-400">刪除這筆</button>}
                        </div>
                    ))}
                </div>
            ))}
            {/* Only when a missing trade is the likely cause: after a split it would be the wrong fix */}
            {r.hints.some(h => h.kind === 'missing_buy' || h.kind === 'missing_sell') && (
                <Button size="sm" variant="secondary" className="mt-2" onClick={() => onOpenTrade({
                    type: r.difference < 0 ? 'BUY' : 'SELL', market: r.market, ticker: r.ticker, quantity: missing, date: asOf,
                    ...(r.issue === 'only_statement' && r.statementCost ? { price: r.statementCost } : {}),
                    note: '庫存對帳補記',
                })}>
                    補記{r.difference < 0 ? '買入' : '賣出'} {amounts.qty(missing)} 股
                </Button>
            )}
            {r.issue === 'only_statement' && r.statementCost !== null && <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">會先帶入均價 {amounts.hidden ? price(r.statementCost) : `${price(r.statementCost)} ${currency}`}，日期請改成實際買入日</span>}
        </div>
    );
};
