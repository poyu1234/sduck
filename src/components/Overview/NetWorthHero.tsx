import React, { useMemo } from 'react';
import type { PortfolioSummary, Transaction } from '../../types';
import { EQUITY_RANGES, useEquityCurve, type EquityRange } from '../../hooks/useEquityCurve';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { usePrivacy } from '../../hooks/usePrivacy';
import { useTheme } from '../../hooks/useTheme';
import { BENCHMARKS, benchmarkLabel } from '../../utils/benchmarks';
import { compactTWD } from '../../utils/chartScale';
import { dayChange } from '../../utils/dayChange';
import { equityStats } from '../../utils/equityCurve';
import { calculateXIRR } from '../../utils/finance';
import { formatPercent, getColorClass } from '../../utils/format';
import { INVEST, OTHER, SERIES } from '../../utils/palette';
import { buildInvestmentFlows } from '../../utils/portfolio';
import { SwimmingDuck } from '../shell/DuckMark';
import { Popover } from '../ui/Popover';
import { Segmented } from '../ui/Segmented';
import { SeriesChart, type ChartGeometry, type ChartLine } from '../ui/SeriesChart';
import { Skeleton } from '../ui/Skeleton';
import { CashInput } from './CashInput';

const signedPct = (v: number) => `${v > 0 ? '+' : ''}${formatPercent(v)}`;
type View = 'value' | 'return';
const DUCK = 40;

const Stat: React.FC<{ label: string; hint?: string; value: React.ReactNode; tone?: string; sub?: React.ReactNode }> = ({ label, hint, value, tone = '', sub }) => (
    <div className="min-w-0" title={hint}>
        <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
        <dd className={`text-base sm:text-lg font-semibold tabular-nums leading-snug ${tone}`}>{value}</dd>
        {sub && <dd className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">{sub}</dd>}
    </div>
);

/** The overview's opening: net worth, and the holdings' real value over time as water the duck swims on. */
export const NetWorthHero: React.FC<{
    summary: PortfolioSummary;
    transactions: Transaction[];
    prevClose: Record<string, number>;
    bondTickers: ReadonlySet<string>;
    onUpdateCash?: (currency: 'TWD' | 'USD' | 'JPY', value: number) => void;
    /** cash comes from 生活記帳 accounts and is read-only here */
    hasLedgerCash: boolean;
    onOpenLedgerAccounts?: () => void;
}> = ({ summary, transactions, prevClose, bondTickers, onUpdateCash, hasLedgerCash, onOpenLedgerAccounts }) => {
    const amounts = usePrivacy();
    const { colorMode } = useTheme();
    const [range, setRange] = useLocalStorage<EquityRange>('sduck_equity_range', '1y');
    const [view, setView] = useLocalStorage<View>('sduck_equity_view', 'value');
    const [benchmark, setBenchmark] = useLocalStorage<string>('sduck_equity_benchmark', '^GSPC');
    const fx = useMemo(() => ({ USD: summary.fxRateUSD, JPY: summary.fxRateJPY }), [summary.fxRateUSD, summary.fxRateJPY]);
    const prices = useMemo(() => Object.fromEntries(summary.holdings.filter(h => !h.priceMissing).map(h => [h.ticker, h.currentPrice])), [summary.holdings]);
    const { points, estimated, pending, loading } = useEquityCurve({ trades: transactions, prices, fx, range, benchmark, bondTickers });
    const stats = useMemo(() => equityStats(points), [points]);
    const day = useMemo(() => dayChange(summary.holdings, prevClose, fx), [summary.holdings, prevClose, fx]);
    // Money-weighted: every buy, sell and dividend on its own date. Cash has no dated history and stays out.
    const xirr = useMemo(
        () => (transactions.length > 0 ? calculateXIRR(buildInvestmentFlows(transactions, fx, summary.totalMarketValueTWD)) : null),
        [transactions, fx, summary.totalMarketValueTWD],
    );
    // Capital ever committed: open cost plus the cost of everything sold
    const committed = summary.totalCostTWD + summary.realizedEvents.reduce((s, e) => s + e.costTWD, 0);
    const totalPL = summary.totalPLTWD;
    const benchLabel = benchmarkLabel(benchmark);
    const abroad = summary.foreignCash.USD.amount * fx.USD + summary.foreignCash.JPY.amount * fx.JPY;

    const dates = useMemo(() => points.map(p => p.date), [points]);
    const lines = useMemo((): ChartLine[] => (view === 'value' ? [
        { id: 'value', label: '投資部位', color: INVEST, values: points.map(p => p.value), area: true },
        { id: 'invested', label: '淨投入', color: OTHER, values: points.map(p => p.invested), reference: true },
        { id: 'bench', label: `同樣的錢買 ${benchLabel}`, color: SERIES[1], values: points.map(p => p.benchValue) },
    ] : [
        { id: 'twr', label: '你的持股', color: INVEST, values: points.map(p => p.twr * 100), area: true },
        { id: 'bench', label: benchLabel, color: SERIES[1], values: points.map(p => (p.benchTwr === null ? null : p.benchTwr * 100)) },
    ]), [points, view, benchLabel]);
    const money = (v: number) => amounts.money(v, 'TWD');
    const axisMoney = useMemo(() => (v: number) => amounts.axis(compactTWD(v)), [amounts]);
    const axisPct = useMemo(() => (v: number) => `${v}%`, []);

    const duck = (g: ChartGeometry) => {
        const last = points[points.length - 1];
        const x = g.x(points.length - 1);
        const y = g.y(view === 'value' ? last.value : last.twr * 100);
        return (
            <g>
                {/* The water goes on under the duck to the edge */}
                <rect x={x} y={y} width={DUCK + 14} height={Math.max(0, g.bottom - y)} fill={INVEST} opacity={0.14} />
                <line x1={x} x2={x + DUCK + 14} y1={y} y2={y} stroke={INVEST} strokeWidth={2} />
                <g className="duck-bob"><SwimmingDuck x={x + 5} y={y - 23} width={DUCK} height={DUCK * 30 / 44} /></g>
                <line x1={x + 3} x2={x + DUCK + 14} y1={y + 2.5} y2={y + 2.5} stroke={INVEST} strokeWidth={3} opacity={0.55} />
            </g>
        );
    };

    return (
        <section aria-label="總淨值" className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200/80 dark:border-gray-700/70 overflow-hidden">
            <div className="px-4 sm:px-6 pt-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
                <div>
                    <div className="text-sm text-gray-500 dark:text-gray-400">總淨值</div>
                    <div className="text-4xl sm:text-5xl font-bold tracking-tight tabular-nums leading-tight">{money(summary.totalNetWorthTWD)}</div>
                    {day && (
                        <div className={`text-sm font-medium tabular-nums ${getColorClass(day.twd, colorMode)}`}>
                            {amounts.signedMoney(day.twd, 'TWD')}（{signedPct(day.pct)}）
                            <span className="text-gray-500 dark:text-gray-400 font-normal"> 較前一交易日</span>
                        </div>
                    )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Segmented label="圖表內容" value={view} onChange={setView} options={[{ value: 'value', label: '金額' }, { value: 'return', label: '報酬率', title: '時間加權報酬：排除你加碼與提領的影響，可直接和指數比較' }]} />
                    <Segmented label="期間" value={range} onChange={setRange} options={EQUITY_RANGES} />
                    <select value={benchmark} onChange={e => setBenchmark(e.target.value)} aria-label="比較基準" className="h-8 text-xs rounded-lg px-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600">
                        {BENCHMARKS.map(b => <option key={b.value} value={b.value}>對比 {b.label}</option>)}
                    </select>
                </div>
            </div>

            <div className={`pl-3 sm:pl-5 pt-3 transition-opacity ${loading && points.length > 0 ? 'opacity-50' : ''}`} aria-busy={loading}>
                {points.length > 1 ? (
                    <SeriesChart
                        dates={dates} lines={lines} height={260} padRight={DUCK + 14}
                        label={view === 'value' ? `投資部位走勢，目前 ${money(points[points.length - 1].value)}` : `時間加權報酬 ${signedPct(points[points.length - 1].twr * 100)}`}
                        formatY={view === 'value' ? money : signedPct}
                        formatAxis={view === 'value' ? axisMoney : axisPct}
                        include={view === 'return' ? 0 : undefined}
                        details={i => (view === 'value'
                            ? [{ label: '損益', value: <span className={getColorClass(points[i].pl, colorMode)}>{amounts.signedMoney(points[i].pl, 'TWD')}</span> }]
                            : [{ label: '距高點', value: formatPercent(points[i].drawdown * 100) }])}
                        overlay={duck}
                    />
                ) : loading ? <Skeleton className="h-[284px] mr-3 sm:mr-5" /> : (
                    <div className="h-52 flex flex-col items-center justify-center gap-3 text-sm text-gray-500 dark:text-gray-400 pr-3">
                        <SwimmingDuck width={66} height={45} />
                        {transactions.length === 0 ? '記下第一筆交易後，這裡會畫出你的資產走勢。' : '資料還不夠畫出走勢，明天再來看看。'}
                    </div>
                )}
            </div>

            <dl className="mt-4 px-4 sm:px-6 py-4 border-t border-gray-200/80 dark:border-gray-700/70 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-x-6 gap-y-4">
                <Stat label="持股" value={money(summary.totalMarketValueTWD)} hint={abroad >= 1 ? '走勢圖的投資部位 = 持股 + 外幣交割後留在海外帳戶、還沒換回台幣的錢' : undefined}
                    sub={<>{summary.holdings.length} 檔{abroad >= 1 && <>・海外餘額 {money(abroad)}</>}</>} />
                <div>
                    <dt className="text-xs text-gray-500 dark:text-gray-400">現金</dt>
                    <dd className="text-base sm:text-lg font-semibold tabular-nums leading-snug">{money(summary.totalCashInTWD)}</dd>
                    <dd>
                        <Popover title="各幣別現金" className="text-xs text-blue-600 dark:text-blue-300 hover:underline" label={hasLedgerCash ? '各幣別' : '各幣別與編輯'} panelClassName="w-60 !left-0 !right-auto !top-auto bottom-full !mt-0 mb-2">
                            <div className="space-y-1.5">
                                {(['TWD', 'USD', 'JPY'] as const).map(c => (
                                    // Ledger-sourced cash is read-only here: corrections belong to a specific account (記帳 → 帳戶 → 對帳)
                                    <CashInput key={c} label={c} value={summary.cashByCurrency[c]} onChange={hasLedgerCash ? undefined : v => onUpdateCash?.(c, v)} />
                                ))}
                                <p className="text-xs text-gray-500 dark:text-gray-400 pt-1">
                                    {hasLedgerCash ? <>來自記帳模式的現金與銀行帳戶。{onOpenLedgerAccounts && <button onClick={onOpenLedgerAccounts} className="text-emerald-600 dark:text-emerald-300 hover:underline">到帳戶頁對帳</button>}</> : '點數字直接修改，總額依匯率換算。'}
                                </p>
                            </div>
                        </Popover>
                    </dd>
                </div>
                <Stat
                    label="總損益" hint="已實現、未實現與股利合計；百分比為除以累計投入成本"
                    value={amounts.signedMoney(totalPL, 'TWD')} tone={getColorClass(totalPL, colorMode)}
                    sub={<>{signedPct(committed > 0 ? totalPL / committed * 100 : 0)}{Math.abs(summary.totalFxPLTWD) >= 1 && <span title="損益中因匯率變動產生的部分">・匯率 {amounts.signedMoney(summary.totalFxPLTWD, 'TWD')}</span>}</>}
                />
                <Stat label="年化報酬 XIRR" hint="依每筆買賣與股利的日期計算（持股部位，不含現金）" value={xirr !== null ? signedPct(xirr * 100) : '—'} tone={xirr !== null ? getColorClass(xirr, colorMode) : ''} />
                <Stat
                    label="期間報酬" hint="圖上期間的時間加權報酬（TWR）：排除加碼與提領的影響"
                    value={stats ? signedPct(stats.twr * 100) : '—'} tone={stats ? getColorClass(stats.twr, colorMode) : ''}
                    sub={stats?.benchTwr != null && `${benchLabel} ${signedPct(stats.benchTwr * 100)}`}
                />
                <Stat label="期間最大回撤" value={stats ? formatPercent(stats.maxDrawdown * 100) : '—'} sub={stats && (stats.drawdownNow < -0.0005 ? `目前距高點 ${formatPercent(stats.drawdownNow * 100)}` : '目前在高點')} />
            </dl>
            {!loading && pending.length + estimated.length > 0 && (
                <p className="px-4 sm:px-6 pb-4 -mt-1 text-xs text-gray-500 dark:text-gray-400" role="status">
                    {pending.length > 0
                        ? `還在下載 ${pending.join('、')} 的歷史股價（第一次比較久），走勢與期間報酬先用成交價估計，下載完會自動更新。`
                        : `${estimated.join('、')} 找不到歷史股價，走勢以你的成交價與現價連線估計。`}
                </p>
            )}
        </section>
    );
};
