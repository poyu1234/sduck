import React, { useMemo, useState } from 'react';
import type { Market, RealizedEvent, Transaction, TransactionType } from '../types';
import { Card } from './ui/Card';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { openTradeImport } from './tradeImportBus';
import { HEAD_BG, STICKY, STICKY_BODY_BG } from './ui/table';
import { Trash2, Pencil, Search, ChevronLeft, ChevronRight, FileUp } from 'lucide-react';
import { getColorClass } from '../utils/format';
import { isPlausibleFxRate } from '../utils/fx';
import { useTheme } from '../hooks/useTheme';
import { usePrivacy } from '../hooks/usePrivacy';
import { formatBondPrice } from '../utils/bonds';
import { MarketTag } from './ui/MarketTag';

interface TransactionListProps {
    transactions: Transaction[];
    realizedEvents: RealizedEvent[];
    onDelete: (id: string) => void;
    onEdit?: (transaction: Transaction) => void;
    /** Individual bonds: prices shown as % of face, quantity is the face value */
    bondTickers?: ReadonlySet<string>;
}
const NO_BONDS: ReadonlySet<string> = new Set();

const PAGE_SIZE = 50;

const TYPE_LABEL: Record<TransactionType, string> = {
    BUY: '買入', SELL: '賣出', DIVIDEND: '股利', DEPOSIT: '入金', WITHDRAW: '出金',
};
const TYPE_BADGE: Partial<Record<TransactionType, 'info' | 'success' | 'warning'>> = {
    BUY: 'info', SELL: 'success', DIVIDEND: 'warning',
};
/** Column visibility by the table container's width (keep th and td in sync).
 *  Always shown: 代號／日期 (sticky), 股數, 金額, edit/delete. Narrower widths fold
 *  type into the first cell, price under 股數, realized P&L and the FX rate under 金額. */
const COL = {
    shares: 'hidden @md:table-cell',
    split: 'hidden @3xl:table-cell',      // separate 類型 / 代號 (first cell becomes just the date)
    price: 'hidden @lg:table-cell',
    realized: 'hidden @2xl:table-cell',
    realizedInline: '@2xl:hidden',
    fx: 'hidden @4xl:table-cell',
    fxInline: '@4xl:hidden',
} as const;
const MARKET_LABEL: Record<Market, string> = { TW: '台股', US: '美股', JP: '日股' };

const selectClass = 'text-sm border rounded-md px-2 py-1.5 bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-1 focus:ring-blue-500';

export const TransactionList: React.FC<TransactionListProps> = ({ transactions, realizedEvents, onDelete, onEdit, bondTickers = NO_BONDS }) => {
    const { colorMode } = useTheme();
    const amounts = usePrivacy();
    const [query, setQuery] = useState('');
    const [typeFilter, setTypeFilter] = useState<TransactionType | 'ALL'>('ALL');
    const [marketFilter, setMarketFilter] = useState<Market | 'ALL'>('ALL');
    const [page, setPage] = useState(0);

    const realizedById = useMemo(() => new Map(realizedEvents.map(e => [e.txId, e])), [realizedEvents]);

    const filtered = useMemo(() => {
        const q = query.trim().toUpperCase();
        return transactions
            .filter(tx => typeFilter === 'ALL' || tx.type === typeFilter)
            .filter(tx => marketFilter === 'ALL' || tx.market === marketFilter)
            .filter(tx => !q || tx.ticker.toUpperCase().includes(q) || tx.note.toUpperCase().includes(q) || tx.date.includes(q))
            .sort((a, b) => (a.date !== b.date ? b.date.localeCompare(a.date) : b.createdAt - a.createdAt));
    }, [transactions, query, typeFilter, marketFilter]);

    const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const currentPage = Math.min(page, pageCount - 1);
    const visible = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
    const resetPage = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0); };

    const markets = useMemo(() => [...new Set(transactions.map(t => t.market))], [transactions]);
    const types = useMemo(() => [...new Set(transactions.map(t => t.type))], [transactions]);

    const filters = (
        <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
                <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400" />
                <input
                    value={query}
                    onChange={e => resetPage(setQuery)(e.target.value)}
                    placeholder="代號、備註或日期"
                    aria-label="搜尋交易"
                    className={`${selectClass} pl-7 w-40`}
                />
            </label>
            <select value={typeFilter} onChange={e => resetPage(setTypeFilter)(e.target.value as TransactionType | 'ALL')} className={selectClass} aria-label="交易類型">
                <option value="ALL">全部類型</option>
                {types.map(t => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
            </select>
            {markets.length > 1 && (
                <select value={marketFilter} onChange={e => resetPage(setMarketFilter)(e.target.value as Market | 'ALL')} className={selectClass} aria-label="市場">
                    <option value="ALL">全部市場</option>
                    {markets.map(m => <option key={m} value={m}>{MARKET_LABEL[m]}</option>)}
                </select>
            )}
            <Button size="sm" variant="secondary" onClick={openTradeImport} className="gap-1.5">
                <FileUp className="w-4 h-4" />匯入
            </Button>
        </div>
    );

    const th = 'px-2 @lg:px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 tracking-wider whitespace-nowrap';
    const td = 'px-2 @lg:px-4 py-3 whitespace-nowrap text-sm';

    return (
        <Card title={`交易紀錄（${filtered.length}${filtered.length !== transactions.length ? ` / ${transactions.length}` : ''} 筆）`} action={filters} bodyClassName="pt-3">
            <div className="@container relative overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                    <thead className={HEAD_BG}>
                        <tr>
                            <th className={`${th} ${STICKY} ${HEAD_BG} pl-3 text-left`}>
                                <span className="@3xl:hidden">代號／日期</span>
                                <span className="hidden @3xl:inline">日期</span>
                            </th>
                            <th className={`${th} ${COL.split} text-left`}>類型</th>
                            <th className={`${th} ${COL.split} text-left`}>代號</th>
                            <th className={`${th} ${COL.price} text-right`}>價格</th>
                            <th className={`${th} ${COL.shares} text-right`}>股數</th>
                            <th className={`${th} text-right`}>金額<span className="hidden @lg:inline">（原幣）</span></th>
                            <th className={`${th} ${COL.fx} text-right`}>匯率</th>
                            <th className={`${th} ${COL.realized} text-right`}>已實現損益</th>
                            <th className={`${th} text-right`}><span className="sr-only @lg:not-sr-only">操作</span></th>
                        </tr>
                    </thead>
                    <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                        {visible.map((tx) => {
                            const isBond = bondTickers.has(tx.ticker);
                            // Bond trades also pay (buy) or receive (sell) accrued interest
                            const accrued = tx.type === 'BUY' || tx.type === 'SELL' ? tx.accruedInterest || 0 : 0;
                            const total = (tx.price * tx.quantity) + (tx.type === 'BUY' ? tx.fee : -(tx.fee + tx.tax)) + accrued;
                            const priceText = isBond ? `${formatBondPrice(tx.price)}%` : tx.price.toLocaleString();
                            const realized = tx.type === 'SELL' ? realizedById.get(tx.id) : undefined;
                            const badFx = tx.market !== 'TW' && !isPlausibleFxRate(tx.market, tx.exchangeRate);
                            const badge = <Badge variant={TYPE_BADGE[tx.type] ?? 'neutral'}>{isBond && tx.type === 'DIVIDEND' ? '配息' : TYPE_LABEL[tx.type]}</Badge>;
                            const ticker = <span className="font-medium text-gray-900 dark:text-white"><MarketTag market={tx.market} /> {tx.ticker}</span>;
                            const note = tx.note && <div className="text-xs font-normal text-gray-500 dark:text-gray-400 max-w-[7rem] @lg:max-w-[12rem] truncate" title={tx.note}>{tx.note}</div>;

                            return (
                                <tr key={tx.id} className="group hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                                    <td className={`${td} ${STICKY} ${STICKY_BODY_BG} pl-3 text-gray-900 dark:text-gray-200`}>
                                        {/* narrow: ticker + type on top, date and note below */}
                                        <div className="@3xl:hidden">
                                            <div className="flex items-center gap-1">{ticker}{badge}</div>
                                            <div className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">{tx.date}</div>
                                            <div className="@md:hidden text-xs text-gray-500 dark:text-gray-400 tabular-nums">{amounts.qty(tx.quantity)} {isBond ? '面額' : '股'} @ {priceText}</div>
                                            {note}
                                        </div>
                                        <span className="hidden @3xl:inline tabular-nums">{tx.date}</span>
                                    </td>
                                    <td className={`${td} ${COL.split}`}>{badge}</td>
                                    <td className={`${td} ${COL.split}`}>
                                        {ticker}
                                        {note}
                                    </td>
                                    <td className={`${td} ${COL.price} text-right text-gray-900 dark:text-gray-200 tabular-nums`}>
                                        {priceText}
                                    </td>
                                    <td className={`${td} ${COL.shares} text-right text-gray-900 dark:text-gray-200 tabular-nums`}>
                                        {amounts.qty(tx.quantity)}
                                        <div className="@lg:hidden text-xs text-gray-500 dark:text-gray-400">@ {priceText}</div>
                                    </td>
                                    <td className={`${td} text-right font-medium text-gray-900 dark:text-gray-200 tabular-nums`}>
                                        {amounts.hidden ? amounts.qty(total) : total.toLocaleString(undefined, { maximumFractionDigits: tx.market === 'US' ? 2 : 0 })}
                                        {accrued > 0 && !amounts.hidden && (
                                            <div className="text-xs font-normal text-gray-500 dark:text-gray-400" title="債券前手息（應計利息），已含在金額內">含前手息 {accrued.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
                                        )}
                                        {realized && (
                                            <div className={`${COL.realizedInline} text-xs font-normal ${getColorClass(realized.plTWD, colorMode)}`} title="已實現損益">
                                                {amounts.signedMoney(realized.plTWD, 'TWD')}
                                            </div>
                                        )}
                                        {tx.market !== 'TW' && (
                                            <div className={`${COL.fxInline} text-xs font-normal ${badFx ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'}`}
                                                title={badFx ? '匯率不合理，請到「資料與設定」的資料修復處理' : undefined}>
                                                匯率 {tx.exchangeRate}{badFx && '（異常）'}
                                            </div>
                                        )}
                                    </td>
                                    <td className={`${td} ${COL.fx} text-right tabular-nums ${badFx ? 'text-red-500 font-medium' : 'text-gray-500 dark:text-gray-400'}`}
                                        title={badFx ? '匯率不合理，請到「資料與設定」的資料修復處理' : undefined}>
                                        {tx.market === 'TW' ? '-' : tx.exchangeRate}
                                        {tx.market !== 'TW' && (
                                            <div className="text-[10px] text-gray-500 dark:text-gray-400">{tx.settlement === 'FOREIGN' ? '外幣交割' : tx.settlement === 'TWD' ? '台幣交割' : '未標交割'}</div>
                                        )}
                                    </td>
                                    <td className={`${td} ${COL.realized} text-right tabular-nums ${realized ? getColorClass(realized.plTWD, colorMode) : 'text-gray-500 dark:text-gray-400'}`}>
                                        {realized ? (
                                            <>
                                                {amounts.signedMoney(realized.plTWD, 'TWD')}
                                                {tx.market !== 'TW' && Math.abs(realized.fxPLTWD) >= 1 && (
                                                    <div className="text-xs text-gray-500 dark:text-gray-400">匯率 {amounts.money(realized.fxPLTWD, 'TWD')}</div>
                                                )}
                                                {Math.abs(realized.fxDeferredTWD) >= 1 && (
                                                    <div className="text-xs text-gray-500 dark:text-gray-400" title="外幣交割：款項留在外幣帳戶，匯率損益換回台幣前不算實現">
                                                        匯率 {amounts.money(realized.fxDeferredTWD, 'TWD')} 未實現
                                                    </div>
                                                )}
                                            </>
                                        ) : '-'}
                                    </td>
                                    <td className={`${td} @lg:pr-3 text-right font-medium`}>
                                        <div className="flex items-center justify-end gap-2 @lg:gap-2.5">
                                            {onEdit && (
                                                <button
                                                    onClick={() => onEdit(tx)}
                                                    className="text-blue-600 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300"
                                                    title="編輯"
                                                    aria-label={`編輯 ${tx.date} ${tx.ticker}`}
                                                >
                                                    <Pencil className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button
                                                onClick={() => onDelete(tx.id)}
                                                className="text-red-600 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300"
                                                title="刪除（可復原）"
                                                aria-label={`刪除 ${tx.date} ${tx.ticker}`}
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            )
                        })}
                        {visible.length === 0 && (
                            <tr>
                                <td colSpan={9} className="px-6 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
                                    {transactions.length === 0 ? '尚無交易紀錄。' : '沒有符合篩選條件的交易。'}
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            {pageCount > 1 && (
                <div className="flex items-center justify-end gap-2 pt-4 text-sm text-gray-600 dark:text-gray-300">
                    <button
                        onClick={() => setPage(Math.max(0, currentPage - 1))}
                        disabled={currentPage === 0}
                        className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40"
                        aria-label="上一頁"
                    >
                        <ChevronLeft size={16} />
                    </button>
                    <span className="tabular-nums">{currentPage + 1} / {pageCount}</span>
                    <button
                        onClick={() => setPage(Math.min(pageCount - 1, currentPage + 1))}
                        disabled={currentPage >= pageCount - 1}
                        className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40"
                        aria-label="下一頁"
                    >
                        <ChevronRight size={16} />
                    </button>
                </div>
            )}
        </Card>
    );
};
