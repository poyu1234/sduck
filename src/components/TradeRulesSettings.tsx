import React, { useState } from 'react';
import { X } from 'lucide-react';
import { DEFAULT_TRADE_RULES, resolveTradeRules, type TradeRules } from '../types/strategy';
import type { Market } from '../types';
import { useSetting } from '../services/dataStore';
import { Input } from './ui/Input';

type PercentKey = 'maxPositionWeight' | 'maxBroadEtfWeight' | 'maxSectorWeight' | 'maxRiskPerTrade';
const PERCENT_FIELDS: { key: PercentKey; label: string; hint: string; step: string }[] = [
    { key: 'maxPositionWeight', label: '單一持股上限（占淨值 %）', hint: '買進後超過就提醒', step: '1' },
    { key: 'maxBroadEtfWeight', label: '大盤 ETF 上限（占淨值 %）', hint: '下方清單裡的 ETF 用這個上限，也不算進產業占比', step: '1' },
    { key: 'maxSectorWeight', label: '單一產業上限（占淨值 %）', hint: '產業依存股健檢最近一次的資料', step: '1' },
    { key: 'maxRiskPerTrade', label: '單筆停損風險上限（占淨值 %）', hint: '有填停損價時檢查，也用於依風險試算股數', step: '0.1' },
];
const MARKET_LABEL: Record<Market, string> = { TW: '台股', US: '美股', JP: '日股' };

/** Settings → 交易前檢查規則. */
export const TradeRulesSettings: React.FC = () => {
    const [stored, setRules] = useSetting('trade_rules');
    const rules = resolveTradeRules(stored);
    const set = (patch: Partial<TradeRules>) => setRules(prev => ({ ...resolveTradeRules(prev), ...patch }));
    const [etfMarket, setEtfMarket] = useState<Market>('TW');
    const [etfTicker, setEtfTicker] = useState('');
    const newKey = `${etfMarket}:${etfTicker.trim().toUpperCase()}`;
    const canAdd = /^[A-Z0-9.-]{1,20}$/.test(etfTicker.trim().toUpperCase()) && !rules.broadEtfs.includes(newKey);
    const addEtf = () => { if (canAdd) { set({ broadEtfs: [...rules.broadEtfs, newKey] }); setEtfTicker(''); } };
    return (
        <div className="space-y-3">
            {PERCENT_FIELDS.map(f => (
                <div key={f.key} className="flex items-center justify-between gap-4">
                    <div>
                        <div className="text-sm font-medium text-gray-600 dark:text-gray-300">{f.label}</div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">{f.hint}</div>
                    </div>
                    <div className="w-24 shrink-0">
                        <Input type="number" step={f.step} min={0.1} max={100} aria-label={f.label} value={+(rules[f.key] * 100).toFixed(2)}
                            onChange={e => { const v = Number(e.target.value); if (v > 0 && v <= 100) set({ [f.key]: v / 100 }); }} />
                    </div>
                </div>
            ))}
            <div className="space-y-1.5">
                <div className="text-sm font-medium text-gray-600 dark:text-gray-300">大盤 ETF 清單</div>
                <div className="flex flex-wrap gap-1.5">
                    {rules.broadEtfs.length === 0 && <span className="text-xs text-gray-500 dark:text-gray-400">沒有，所有 ETF 都用單一持股上限</span>}
                    {rules.broadEtfs.map(k => {
                        const [m, t] = k.split(':');
                        return (
                            <span key={k} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-xs text-gray-700 dark:text-gray-200">
                                <span className="text-gray-500 dark:text-gray-400">{MARKET_LABEL[m as Market] ?? m}</span>{t}
                                <button type="button" aria-label={`移除 ${t}`} className="p-0.5 rounded-full hover:bg-gray-200 dark:hover:bg-gray-600"
                                    onClick={() => set({ broadEtfs: rules.broadEtfs.filter(x => x !== k) })}>
                                    <X className="w-3 h-3" />
                                </button>
                            </span>
                        );
                    })}
                </div>
                <div className="flex items-center gap-2">
                    <select value={etfMarket} onChange={e => setEtfMarket(e.target.value as Market)}
                        className="px-2 py-1 text-sm rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
                        {(Object.keys(MARKET_LABEL) as Market[]).map(m => <option key={m} value={m}>{MARKET_LABEL[m]}</option>)}
                    </select>
                    <input value={etfTicker} onChange={e => setEtfTicker(e.target.value)} placeholder="代號，例如 006208"
                        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addEtf(); } }}
                        className="w-40 px-2 py-1 text-sm rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-white" />
                    <button type="button" disabled={!canAdd} onClick={addEtf}
                        className="px-2 py-1 text-sm rounded text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/20 disabled:opacity-40">加入</button>
                </div>
            </div>
            <div className="flex items-center justify-between gap-4">
                <div>
                    <div className="text-sm font-medium text-gray-600 dark:text-gray-300">虧損賣出後幾天內買回要提醒</div>
                    <div className="text-xs text-gray-500 dark:text-gray-400">0 = 不檢查</div>
                </div>
                <div className="w-24 shrink-0">
                    <Input type="number" step="1" min={0} max={90} aria-label="虧損賣出後幾天內買回要提醒" value={rules.revengeDays}
                        onChange={e => { const v = Math.round(Number(e.target.value)); if (v >= 0 && v <= 90) set({ revengeDays: v }); }} />
                </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300 cursor-pointer">
                <input type="checkbox" className="accent-blue-600" checked={rules.requireThesis} onChange={e => set({ requireThesis: e.target.checked })} />
                新部位沒有投資論點時提醒
            </label>
            <button className="text-xs text-gray-500 dark:text-gray-400 hover:text-blue-600" onClick={() => setRules(DEFAULT_TRADE_RULES)}>恢復預設</button>
            <div className="text-xs text-gray-500 dark:text-gray-400">提醒不會擋下交易；照樣送出時，提醒會記在那筆交易上，績效檢討會回顧它們的結果。</div>
        </div>
    );
};
