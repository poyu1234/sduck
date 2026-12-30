import React, { useMemo, useState } from 'react';
import type { PortfolioSummary, Transaction } from '../../types';
import { useStockAnalysis } from '../../hooks/useStockAnalysis';
import { usePrivacy } from '../../hooks/usePrivacy';
import { gainLossColors, useTheme } from '../../hooks/useTheme';
import { NO_SHOCK, SCENARIOS, recoveryNeeded, stressTest, type Shock } from '../../utils/stressTest';
import { formatPercent, getColorClass } from '../../utils/format';
import { Card } from '../ui/Card';
import { MarketTag } from '../ui/MarketTag';

const signed = (v: number) => `${v > 0 ? '+' : ''}${formatPercent(v * 100)}`;
const SLIDERS: { key: keyof Shock; label: string; min: number; max: number }[] = [
    { key: 'TW', label: '台股', min: -0.8, max: 0.4 },
    { key: 'US', label: '美股', min: -0.8, max: 0.4 },
    { key: 'JP', label: '日股', min: -0.8, max: 0.4 },
    { key: 'USD', label: '美元兌台幣', min: -0.3, max: 0.3 },
    { key: 'JPY', label: '日圓兌台幣', min: -0.3, max: 0.3 },
];

/** 壓力測試: today's holdings in a past crash, or in one the user makes up. */
export const StressPanel: React.FC<{ summary: PortfolioSummary; transactions: Transaction[]; riskFree: number; bondTickers: ReadonlySet<string> }> = ({ summary, transactions, riskFree, bondTickers }) => {
    const amounts = usePrivacy();
    const { colorMode } = useTheme();
    const [shock, setShock] = useState<Shock>(SCENARIOS[0].shock);
    const fx = useMemo(() => ({ USD: summary.fxRateUSD, JPY: summary.fxRateJPY }), [summary.fxRateUSD, summary.fxRateJPY]);
    const quoted = useMemo(() => summary.holdings.filter(h => !bondTickers.has(h.ticker)), [summary.holdings, bondTickers]);
    const trades = useMemo(() => transactions.filter(t => !bondTickers.has(t.ticker)), [transactions, bondTickers]);
    const { analysis, loading } = useStockAnalysis(quoted, trades, fx, { riskFree });
    const markets = new Set(summary.holdings.map(h => h.market));
    const cash = summary.cashByCurrency;

    const result = useMemo(() => stressTest(
        summary.holdings.map(h => ({ key: `${h.market}:${h.ticker}`, ticker: h.ticker, market: h.market, valueTWD: h.marketValueTWD, beta: analysis[h.ticker]?.beta ?? null, isBond: bondTickers.has(h.ticker) })),
        { TWD: cash.TWD, USD: cash.USD * fx.USD, JPY: cash.JPY * fx.JPY }, shock,
    ), [summary.holdings, analysis, bondTickers, cash, fx, shock]);
    const biggest = Math.max(1, ...result.rows.map(r => Math.abs(r.lossTWD)));
    const { up, down } = gainLossColors(colorMode);
    const active = SCENARIOS.find(s => SLIDERS.every(({ key }) => s.shock[key] === shock[key]));
    const shown = SLIDERS.filter(s => (s.key === 'USD' ? markets.has('US') || cash.USD > 0 : s.key === 'JPY' ? markets.has('JP') || cash.JPY > 0 : markets.has(s.key as 'TW')));

    if (summary.holdings.length === 0) return <Card><p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">有持股之後，就能試算大跌時會虧多少。</p></Card>;

    return (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] gap-6 items-start">
            <Card title="情境">
                <div className="grid grid-cols-2 gap-2 mb-5">
                    {SCENARIOS.map(s => (
                        <button key={s.id} onClick={() => setShock(s.shock)} aria-pressed={active?.id === s.id}
                            className={`text-left rounded-lg border px-3 py-2 ${active?.id === s.id ? 'border-blue-600 dark:border-blue-400 bg-blue-50 dark:bg-blue-900/30' : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700/50'}`}>
                            <span className="block text-sm font-semibold">{s.label}</span>
                            <span className="block text-xs text-gray-500 dark:text-gray-400 tabular-nums">{s.period}</span>
                        </button>
                    ))}
                </div>
                <div className="space-y-3">
                    {shown.map(s => (
                        <label key={s.key} className="block text-sm">
                            <span className="flex justify-between"><span>{s.label}</span><b className="font-semibold tabular-nums">{signed(shock[s.key])}</b></span>
                            <input type="range" min={s.min} max={s.max} step={0.01} value={shock[s.key]} onChange={e => setShock({ ...shock, [s.key]: Number(e.target.value) })} className="w-full accent-blue-600" />
                        </label>
                    ))}
                </div>
                <button onClick={() => setShock(NO_SHOCK)} className="mt-3 text-sm text-blue-600 dark:text-blue-300 hover:underline">全部歸零</button>
            </Card>

            <Card title={active ? `如果再來一次 ${active.label}` : '在你設定的情境下'}>
                <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
                    <div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">淨值變動</div>
                        <div className={`text-3xl font-bold tabular-nums ${getColorClass(result.changeTWD, colorMode)}`}>{signed(result.change)}</div>
                    </div>
                    <div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">金額</div>
                        <div className="text-xl font-semibold tabular-nums">{amounts.signedMoney(result.changeTWD, 'TWD')}</div>
                    </div>
                    <div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">剩下</div>
                        <div className="text-xl font-semibold tabular-nums">{amounts.money(result.afterTWD, 'TWD')}</div>
                    </div>
                    {result.change < -0.005 && (
                        <div>
                            <div className="text-xs text-gray-500 dark:text-gray-400">之後要漲多少才回本</div>
                            <div className="text-xl font-semibold tabular-nums">+{formatPercent(recoveryNeeded(result.change) * 100)}</div>
                        </div>
                    )}
                </div>
                <ul className="mt-5 space-y-1" aria-busy={loading}>
                    {result.rows.map(r => (
                        <li key={r.key} className="grid grid-cols-[6.5rem_1fr_auto] sm:grid-cols-[8rem_1fr_4rem_7rem] items-center gap-3 text-sm h-7">
                            <span className="flex items-center gap-1.5 truncate"><MarketTag market={r.market} /><span className="font-medium truncate">{r.ticker}</span></span>
                            <span className="h-2.5 rounded-r" style={{ width: `${(Math.abs(r.lossTWD) / biggest) * 100}%`, minWidth: 2, backgroundColor: r.lossTWD < 0 ? down : up }} />
                            <span className="text-right tabular-nums text-gray-600 dark:text-gray-300">{signed(r.change)}</span>
                            <span className="text-right tabular-nums hidden sm:block">{amounts.signedMoney(r.lossTWD, 'TWD')}</span>
                        </li>
                    ))}
                </ul>
                <p className="mt-4 text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                    每檔跌幅 = Beta × 所在市場指數的跌幅，再加上匯率。Beta 用近一年資料並往 1 修正（Blume 調整），因為平靜時期的低 Beta 在大跌時通常會失效。歷史情境用指數高點到低點的約略數字。真的大跌時，個股通常比 Beta 推算的跌更多。
                    {loading && ' Beta 計算中，暫以 1 代替。'}
                    {!loading && result.assumed.length > 0 && ` ${result.assumed.join('、')} 沒有足夠的歷史資料，Beta 以 1 計。`}
                    {summary.holdings.some(h => bondTickers.has(h.ticker)) && ' 債券只計匯率，不計利率或信用風險。'}
                </p>
            </Card>
        </div>
    );
};
