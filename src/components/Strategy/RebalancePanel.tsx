import React, { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { Market, PortfolioSummary } from '../../types';
import type { RebalancePlanSettings } from '../../types/strategy';
import { useSetting } from '../../services/dataStore';
import { getStockName } from '../../services/api';
import { usePrivacy } from '../../hooks/usePrivacy';
import { currentAsTargets, rebalance, targetSum, type RebalancePosition } from '../../utils/rebalance';
import { formatPercent, fxOf } from '../../utils/format';
import { INVEST, OTHER } from '../../utils/palette';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { MarketTag } from '../ui/MarketTag';
import { Segmented } from '../ui/Segmented';
import { NumberField } from './NumberField';

const pct = (v: number) => formatPercent(v * 100);
const BANDS = [0.01, 0.03, 0.05].map(v => ({ value: String(v), label: `${v * 100}%` }));

/** Current weight as a bar with the target as a tick on the same scale. */
const WeightBar: React.FC<{ weight: number; target: number; max: number; out: boolean }> = ({ weight, target, max, out }) => (
    <div className="relative h-4 w-full min-w-24" aria-hidden="true">
        <div className="absolute inset-y-[5px] left-0 right-0 rounded-full bg-gray-100 dark:bg-gray-700" />
        <div className="absolute inset-y-[5px] left-0 rounded-full" style={{ width: `${Math.min(100, (weight / max) * 100)}%`, backgroundColor: out ? INVEST : OTHER }} />
        <div className="absolute inset-y-0 w-0.5 rounded bg-gray-900 dark:bg-white" style={{ left: `calc(${Math.min(100, (target / max) * 100)}% - 1px)` }} />
    </div>
);

/** 再平衡: the user's target weights, and the trades that lead there. */
export const RebalancePanel: React.FC<{ summary: PortfolioSummary; bondTickers: ReadonlySet<string> }> = ({ summary, bondTickers }) => {
    const amounts = usePrivacy();
    const [plan, setPlan] = useSetting('rebalance');
    const [prices] = useSetting('prices');
    const [mode, setMode] = useState<'full' | 'buy'>('full');
    const [newMoney, setNewMoney] = useState(50_000);
    const [adding, setAdding] = useState<{ market: Market; ticker: string } | null>(null);
    const update = (part: Partial<RebalancePlanSettings>) => setPlan(p => ({ ...p, ...part }));
    const setTarget = (key: string, v: number) => {
        // Together never above 100%: what is left is cash
        const others = targetSum(plan.targets) - (plan.targets[key] ?? 0);
        update({ targets: { ...plan.targets, [key]: Math.round(Math.min(v, Math.max(0, 1 - others)) * 10000) / 10000 } });
    };

    const positions = useMemo((): RebalancePosition[] => {
        const held = summary.holdings.map(h => ({
            key: `${h.market}:${h.ticker}`, market: h.market, ticker: h.ticker, valueTWD: h.marketValueTWD, price: h.currentPrice, rate: fxOf(h.market, summary.fxRateUSD, summary.fxRateJPY),
        }));
        const planned = Object.keys(plan.targets).filter(k => !held.some(h => h.key === k)).map(key => {
            const market = key.slice(0, 2) as Market;
            const ticker = key.slice(3);
            return { key, market, ticker, valueTWD: 0, price: prices[ticker] ?? 0, rate: fxOf(market, summary.fxRateUSD, summary.fxRateJPY) };
        });
        return [...held.sort((a, b) => b.valueTWD - a.valueTWD), ...planned];
    }, [summary, plan.targets, prices]);
    const result = useMemo(
        () => rebalance({ positions, cashTWD: summary.totalCashInTWD, targets: plan.targets, band: plan.band, includeCash: plan.includeCash, mode, newMoneyTWD: mode === 'buy' ? newMoney : 0 }),
        [positions, summary.totalCashInTWD, plan, mode, newMoney],
    );
    const hasTargets = Object.values(plan.targets).some(v => v > 0);
    const max = Math.max(0.05, ...result.rows.flatMap(r => [r.weight, r.target]), result.cash.weight, result.cash.target);
    const sum = targetSum(plan.targets);
    const actions = result.rows.filter(r => Math.abs(r.tradeTWD) > 0).length;

    const addTicker = () => {
        const ticker = adding?.ticker.trim().toUpperCase();
        if (adding && ticker) update({ targets: { ...plan.targets, [`${adding.market}:${ticker}`]: plan.targets[`${adding.market}:${ticker}`] ?? 0 } });
        setAdding(null);
    };

    if (positions.length === 0) return <Card><p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">有持股之後，就能在這裡設定目標比重並計算要買賣多少。</p></Card>;

    return (
        <Card bodyClassName="py-4 sm:py-5">
            <div className="px-4 sm:px-5 flex flex-wrap items-end gap-x-5 gap-y-3">
                <div>
                    <div className="text-xs text-gray-600 dark:text-gray-300 mb-1">怎麼調整</div>
                    <Segmented label="怎麼調整" size="md" value={mode} onChange={setMode} options={[{ value: 'full', label: '買賣都做' }, { value: 'buy', label: '只用新資金', title: '不賣出：把新投入的錢分配到不足的部位' }]} />
                </div>
                {mode === 'buy' ? <NumberField label="新投入的錢" value={newMoney} onCommit={setNewMoney} min={0} digits={0} suffix="NT$" className="w-40" /> : (
                    <div title="偏離目標不到這個幅度就不動，避免為了小差距付手續費與稅">
                        <div className="text-xs text-gray-600 dark:text-gray-300 mb-1">偏離多少才動</div>
                        <Segmented label="偏離多少才動" size="md" value={String(plan.band)} onChange={v => update({ band: Number(v) })} options={BANDS} />
                    </div>
                )}
                <label className="flex items-center gap-2 text-sm h-9 cursor-pointer">
                    <input type="checkbox" checked={plan.includeCash} onChange={e => update({ includeCash: e.target.checked })} className="accent-blue-600 w-4 h-4" /> 把現金算進來
                </label>
                <div className="flex gap-2 sm:ml-auto">
                    <Button size="sm" variant="secondary" onClick={() => update({ targets: currentAsTargets(positions, plan.includeCash ? summary.totalCashInTWD : 0) })}>帶入目前比重</Button>
                    <Button size="sm" variant="secondary" onClick={() => {
                        const each = Math.floor(((plan.includeCash ? 1 - result.cash.weight : 1) / positions.length) * 1000) / 1000;
                        update({ targets: Object.fromEntries(positions.map(p => [p.key, each])) });
                    }}>平均分配</Button>
                </div>
            </div>

            {hasTargets ? (
                <p className="px-4 sm:px-5 mt-4 text-sm text-gray-700 dark:text-gray-200" role="status">
                    {actions === 0 ? <>都在容許範圍內，不用動作。目前有 <b className="tabular-nums">{pct(result.driftBefore)}</b> 的資產不在目標位置。</> : <>
                        不在目標位置的資產從 <b className="tabular-nums">{pct(result.driftBefore)}</b> 降到 <b className="tabular-nums">{pct(result.driftAfter)}</b>：
                        買進 <b className="tabular-nums">{amounts.money(result.buyTWD, 'TWD')}</b>{result.sellTWD > 0 && <>、賣出 <b className="tabular-nums">{amounts.money(result.sellTWD, 'TWD')}</b></>}
                        {result.costTWD >= 1 && <span className="text-gray-500 dark:text-gray-400">，台股手續費與稅約 {amounts.money(result.costTWD, 'TWD')}（未計折扣）</span>}。
                    </>}
                </p>
            ) : <p className="px-4 sm:px-5 mt-4 text-sm text-gray-600 dark:text-gray-300">先填每檔的目標比重，或按「帶入目前比重」再微調。沒分配完的部分就是現金。</p>}

            <div className="overflow-x-auto mt-3">
                <table className="w-full text-sm tabular-nums">
                    <thead>
                        <tr className="text-xs text-gray-500 dark:text-gray-400 border-y border-gray-200/80 dark:border-gray-700/70 bg-gray-50 dark:bg-gray-900/30">
                            <th className="text-left font-medium py-2 pl-4 sm:pl-5 pr-3">標的</th>
                            <th className="text-right font-medium px-3">目前</th>
                            <th className="font-medium px-3 w-[22%] hidden md:table-cell text-left">目前（長條）與目標（直線）</th>
                            <th className="text-right font-medium px-3 w-28">目標</th>
                            <th className="text-right font-medium px-3">差距</th>
                            <th className="text-right font-medium px-3">要買賣</th>
                            <th className="text-right font-medium pl-3 pr-4 sm:pr-5 hidden sm:table-cell">調整後</th>
                        </tr>
                    </thead>
                    <tbody>
                        {result.rows.map(r => (
                            <tr key={r.key} className="border-b border-gray-100 dark:border-gray-700/50">
                                <td className="py-1.5 pl-4 sm:pl-5 pr-3">
                                    <span className="flex items-center gap-1.5 whitespace-nowrap"><MarketTag market={r.market} /><b className="font-semibold">{r.ticker}</b>
                                        <span className="text-xs text-gray-500 dark:text-gray-400 truncate max-w-28 hidden lg:inline">{getStockName(r.market, r.ticker)}</span>
                                        {r.valueTWD === 0 && <button aria-label={`移除 ${r.ticker}`} onClick={() => update({ targets: Object.fromEntries(Object.entries(plan.targets).filter(([k]) => k !== r.key)) })} className="p-1 text-gray-500 dark:text-gray-400 hover:text-red-600"><X size={13} /></button>}
                                    </span>
                                </td>
                                <td className="text-right px-3">{pct(r.weight)}</td>
                                <td className="px-3 hidden md:table-cell"><WeightBar weight={r.weight} target={r.target} max={max} out={hasTargets && r.outOfBand} /></td>
                                <td className="px-3"><NumberField ariaLabel={`${r.ticker} 目標比重`} value={plan.targets[r.key] ?? 0} onCommit={v => setTarget(r.key, v)} scale={100} min={0} max={1} suffix="%" /></td>
                                <td className={`text-right px-3 ${hasTargets && r.outOfBand ? 'font-semibold' : 'text-gray-500 dark:text-gray-400'}`}>{hasTargets ? `${r.drift > 0 ? '+' : ''}${pct(r.drift)}` : '—'}</td>
                                <td className="text-right px-3 whitespace-nowrap">
                                    {!hasTargets || r.tradeTWD === 0 ? <span className="text-gray-500 dark:text-gray-400">—</span> : <>
                                        <span className="font-semibold">{r.tradeTWD > 0 ? '買' : '賣'} {r.shares === null ? '' : bondTickers.has(r.ticker) ? `面額 ${amounts.qty(Math.abs(r.shares))}` : `${amounts.qty(Math.abs(r.shares))} 股`}</span>
                                        <span className="block text-xs text-gray-500 dark:text-gray-400">{amounts.money(Math.abs(r.tradeTWD), 'TWD')}{r.shares === null && '（無報價）'}</span>
                                    </>}
                                </td>
                                <td className="text-right pl-3 pr-4 sm:pr-5 hidden sm:table-cell">{hasTargets ? pct(r.weightAfter) : '—'}</td>
                            </tr>
                        ))}
                        {plan.includeCash && (
                            <tr>
                                <td className="py-2.5 pl-4 sm:pl-5 pr-3 font-semibold">現金</td>
                                <td className="text-right px-3">{pct(result.cash.weight)}</td>
                                <td className="px-3 hidden md:table-cell"><WeightBar weight={result.cash.weight} target={result.cash.target} max={max} out={false} /></td>
                                <td className="text-right px-3 pr-[1.6rem]">{hasTargets ? pct(result.cash.target) : '—'}</td>
                                <td className="text-right px-3 text-gray-500 dark:text-gray-400">{hasTargets ? `${result.cash.weight - result.cash.target > 0 ? '+' : ''}${pct(result.cash.weight - result.cash.target)}` : '—'}</td>
                                <td />
                                <td className="text-right pl-3 pr-4 sm:pr-5 hidden sm:table-cell">{hasTargets ? pct(result.cash.weightAfter) : '—'}</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            <div className="px-4 sm:px-5 pt-3 flex flex-wrap items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                {adding ? (
                    <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); addTicker(); }}>
                        <select aria-label="市場" value={adding.market} onChange={e => setAdding({ ...adding, market: e.target.value as Market })} className="h-8 rounded-lg px-2 text-sm bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600">
                            <option value="TW">台股</option><option value="US">美股</option><option value="JP">日股</option>
                        </select>
                        <input autoFocus aria-label="代號" placeholder="代號" value={adding.ticker} onChange={e => setAdding({ ...adding, ticker: e.target.value })} className="h-8 w-28 rounded-lg px-2 text-sm bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600" />
                        <Button size="sm" type="submit">加入</Button>
                        <Button size="sm" variant="ghost" type="button" onClick={() => setAdding(null)}>取消</Button>
                    </form>
                ) : <button onClick={() => setAdding({ market: 'TW', ticker: '' })} className="inline-flex items-center gap-1 text-sm text-blue-600 dark:text-blue-300 hover:underline"><Plus size={14} />加入還沒買的標的</button>}
                <span className="ml-auto">
                    {!plan.includeCash && sum > 0 && Math.abs(sum - 1) > 0.001 && `目標合計 ${pct(sum)}，計算時按比例換算成 100%。`}
                    只是試算，不會下單或記錄交易。
                </span>
            </div>
        </Card>
    );
};
