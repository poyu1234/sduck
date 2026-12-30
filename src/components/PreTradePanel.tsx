import React, { useState } from 'react';
import { ShieldCheck, ShieldAlert } from 'lucide-react';
import type { Holding, Market } from '../types';
import { isBroadEtf, positionCap, resolveTradeRules, type Thesis, type TradeRules } from '../types/strategy';
import type { PreTradeFinding } from '../utils/preTradeCheck';
import { sizeToRisk, sizeToWeight, TW_LOT, type SizeResult } from '../utils/positionSize';
import { formatPercent } from '../utils/format';
import { usePrivacy } from '../hooks/usePrivacy';
import { openThesis } from './Theses/thesisBus';

interface Props {
    market: Market;
    ticker: string;
    price: number;
    rate: number;
    findings: PreTradeFinding[];
    thesis: Thesis | undefined;
    holding: Holding | undefined;
    netWorthTWD: number;
    rules: TradeRules;
    stop: string;
    onStopChange: (v: string) => void;
    onUseQuantity: (shares: number) => void;
}

/** The form's 交易前檢查 box: warnings for this BUY, and two ways to size it. */
export const PreTradePanel: React.FC<Props> = ({ market, ticker, price, rate, findings, thesis, holding, netWorthTWD, rules: stored, stop, onStopChange, onUseQuantity }) => {
    const rules = resolveTradeRules(stored);
    const amounts = usePrivacy();
    const [open, setOpen] = useState(false);
    const valid = ticker !== '' && price > 0;
    const broad = isBroadEtf(rules, market, ticker);
    const targetWeight = thesis?.targetWeight ?? positionCap(rules, market, ticker);
    const stopNum = parseFloat(stop);
    const byWeight = valid ? sizeToWeight({ market, price, rate, netWorthTWD, currentValueTWD: holding?.marketValueTWD ?? 0, targetWeight }) : null;
    const byRisk = valid && stopNum > 0 ? sizeToRisk({ market, price, stop: stopNum, rate, netWorthTWD, riskFraction: rules.maxRiskPerTrade }) : null;

    const sizeButton = (label: string, r: SizeResult | null, hint: string) => {
        if (!r) return null;
        const shares = market === 'TW' && (r.lots ?? 0) >= 1 ? r.lots! * TW_LOT : r.shares;
        return (
            <button type="button" disabled={shares <= 0} onClick={() => onUseQuantity(shares)} title={hint}
                className="text-left px-2 py-1 rounded border border-gray-200 dark:border-gray-600 hover:border-blue-400 disabled:opacity-50">
                <div className="text-[11px] text-gray-500">{label}</div>
                <div className="tabular-nums text-gray-800 dark:text-gray-100">
                    {amounts.qty(shares)} 股{market === 'TW' && (r.lots ?? 0) >= 1 ? `（${r.lots} 張）` : ''}
                    <span className="text-gray-500 dark:text-gray-400"> · {amounts.money(shares * price * rate, 'TWD')}</span>
                </div>
            </button>
        );
    };

    return (
        <div className={`rounded-md border p-2 text-xs space-y-2 ${findings.length > 0 ? 'border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-900/10' : 'border-gray-200 dark:border-gray-700'}`}>
            <button type="button" className="w-full flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-left" onClick={() => setOpen(o => !o)}>
                {findings.length > 0 ? <ShieldAlert className="w-4 h-4 shrink-0 text-amber-600" /> : <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600" />}
                <span className="font-medium whitespace-nowrap text-gray-700 dark:text-gray-200">交易前檢查</span>
                <span className={`whitespace-nowrap ${findings.length > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-gray-500 dark:text-gray-400'}`}>
                    {!valid ? '填好代號與價格後檢查' : findings.length > 0 ? `${findings.length} 項提醒` : '沒有提醒'}
                </span>
                {valid && <span className="ml-auto whitespace-nowrap text-blue-600 dark:text-blue-400">{open ? '收合' : '部位大小'}</span>}
            </button>
            {findings.length > 0 && (
                <ul className="space-y-0.5 text-amber-800 dark:text-amber-200">
                    {findings.map(f => (
                        <li key={f.code}>
                            · {f.message}
                            {f.code === 'no_thesis' && <button type="button" className="ml-1 text-blue-600 dark:text-blue-400 hover:underline" onClick={() => openThesis({ action: 'new', market, ticker })}>寫論點</button>}
                        </li>
                    ))}
                </ul>
            )}
            {open && valid && (
                <div className="space-y-2 pt-1 border-t border-gray-200 dark:border-gray-700">
                    <label className="flex items-center gap-2 text-gray-500">
                        停損價
                        <input type="number" step="any" min={0} value={stop} onChange={e => onStopChange(e.target.value)}
                            placeholder={thesis?.stopPrice ? String(thesis.stopPrice) : '選填'}
                            className="w-24 px-2 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-white" />
                    </label>
                    <div className="grid grid-cols-1 @md:grid-cols-2 gap-2">
                        {sizeButton(`到目標占比 ${formatPercent(targetWeight * 100)}`, byWeight, thesis?.targetWeight ? '論點的目標占淨值' : broad ? '大盤 ETF 上限（交易前檢查規則）' : '單一持股上限（交易前檢查規則）')}
                        {sizeButton(`停損最多虧淨值 ${formatPercent(rules.maxRiskPerTrade * 100)}`, byRisk, '（買價 − 停損）× 股數 ≤ 淨值 × 單筆風險上限')}
                    </div>
                    {!(stopNum > 0) && <div className="text-gray-500 dark:text-gray-400">填停損價可以依風險試算股數。</div>}
                    <div className="text-gray-500 dark:text-gray-400">點一下帶入股數；台股超過一張時以整張計。</div>
                </div>
            )}
        </div>
    );
};
