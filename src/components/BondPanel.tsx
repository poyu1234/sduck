import React, { useMemo, useState } from 'react';
import { CalendarClock, Pencil, Landmark } from 'lucide-react';
import type { Bond, Holding } from '../types';
import { Card } from './ui/Card';
import { Button } from './ui/Button';
import { usePrivacy } from '../hooks/usePrivacy';
import { currencyOf, localISODate } from '../utils/format';
import { FREQUENCY_LABEL, bondFromDraft, draftFromBond, formatBondPrice, summarizeBonds, type BondRow, type BondTermsDraft } from '../utils/bonds';
import { notify } from '../utils/notify';
import { BondTermsFields } from './BondTerms';
import { MarketTag } from './ui/MarketTag';

interface BondPanelProps {
    bonds: Bond[];
    holdings: Holding[];
    onSaveBond: (bond: Bond) => void;
    onRedeem: (bond: Bond, face: number) => void | Promise<void>;
}

const pct = (v: number | null, digits = 2) => (v === null ? '-' : `${(v * 100).toFixed(digits)}%`);

/** Bonds held: yields, duration, accrued interest, the next year of coupons and principal. */
export const BondPanel: React.FC<BondPanelProps> = ({ bonds, holdings, onSaveBond, onRedeem }) => {
    const amounts = usePrivacy();
    const today = localISODate();
    const summary = useMemo(() => summarizeBonds(bonds, holdings, today), [bonds, holdings, today]);
    if (summary.rows.length === 0) return null;

    const coupons = Object.entries(summary.nextYearCoupons) as ['USD' | 'JPY' | 'TWD', number][];

    return (
        <Card title={`債券（${summary.rows.length} 檔）`}>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                <Stat label="殖利率（YTM）" value={pct(summary.ytm)} hint="依目前報價、以市值加權的到期殖利率" />
                <Stat label="修正存續期間" value={summary.modifiedDuration === null ? '-' : `${summary.modifiedDuration.toFixed(2)} 年`} hint="利率上升 1%，債券價格約下跌這麼多 %" />
                <Stat label="未來 12 個月利息" value={coupons.length === 0 ? '-' : coupons.map(([c, v]) => amounts.money(v, c, c === 'USD' ? 2 : 0)).join(' + ')} />
                <Stat label="最近到期" value={summary.rows[0].bond.maturity} hint={summary.rows[0].bond.ticker} />
            </div>

            {summary.rows.filter(r => r.matured).map(r => (
                <div key={r.bond.id} className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-900/20 px-3 py-2 text-sm">
                    <span className="text-amber-800 dark:text-amber-200">
                        {r.bond.ticker} 已於 {r.bond.maturity} 到期，仍有面額 {amounts.money(r.face, currencyOf(r.bond.market))} 尚未記帳還本。
                    </span>
                    <Button size="sm" className="ml-auto" onClick={() => onRedeem(r.bond, r.face)}>記帳到期還本</Button>
                </div>
            ))}

            <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3">
                {summary.rows.map(r => <BondCard key={r.bond.id} row={r} onSaveBond={onSaveBond} />)}
            </div>

            {summary.cashFlows.length > 0 && (
                <div className="mt-5">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
                        <CalendarClock size={15} /> 未來 12 個月現金流
                    </div>
                    <div className="divide-y divide-gray-100 dark:divide-gray-700 text-sm">
                        {summary.cashFlows.map(f => {
                            const currency = currencyOf(f.market);
                            return (
                                <div key={`${f.ticker}|${f.date}`} className="flex items-center gap-3 py-1.5">
                                    <span className="tabular-nums text-gray-500 dark:text-gray-400 w-24 shrink-0">{f.date}</span>
                                    <span className="text-gray-800 dark:text-gray-100 truncate"><MarketTag market={f.market} /> {f.ticker}</span>
                                    <span className="ml-auto tabular-nums text-right text-gray-800 dark:text-gray-100">
                                        {f.coupon > 0 && <span>利息 {amounts.money(f.coupon, currency, 2)}</span>}
                                        {f.principal > 0 && <span className="ml-2 font-medium">還本 {amounts.money(f.principal, currency)}</span>}
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}
        </Card>
    );
};

const Stat: React.FC<{ label: string; value: string; hint?: string }> = ({ label, value, hint }) => (
    <div className="rounded-lg bg-gray-50 dark:bg-gray-700/40 px-3 py-2" title={hint}>
        <div className="text-[11px] text-gray-500 dark:text-gray-400">{label}</div>
        <div className="text-sm font-semibold text-gray-900 dark:text-gray-100 tabular-nums truncate">{value}</div>
    </div>
);

/** One bond's terms and numbers; editable when `onSaveBond` is given. */
export const BondCard: React.FC<{ row: BondRow; onSaveBond?: (b: Bond) => void }> = ({ row, onSaveBond }) => {
    const amounts = usePrivacy();
    const { bond } = row;
    const currency = currencyOf(bond.market);
    const [editing, setEditing] = useState<BondTermsDraft | null>(null);

    const save = () => {
        if (!editing) return;
        const next = bondFromDraft(editing, bond.market, bond.ticker, bond);
        if (typeof next === 'string') { notify(next, { kind: 'warning' }); return; }
        onSaveBond?.(next);
        setEditing(null);
        notify(`已更新 ${bond.ticker} 的條件`, { kind: 'success' });
    };

    return (
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 text-sm">
            <div className="flex items-start gap-2">
                <Landmark size={16} className="mt-0.5 text-gray-500 dark:text-gray-400 shrink-0" />
                <div className="min-w-0">
                    <div className="font-semibold text-gray-900 dark:text-white truncate"><MarketTag market={bond.market} /> {bond.ticker}</div>
                    {bond.name && <div className="text-xs text-gray-500 dark:text-gray-400 truncate" title={bond.name}>{bond.name}</div>}
                </div>
                {onSaveBond && <button
                    onClick={() => setEditing(editing ? null : draftFromBond(bond))}
                    className="ml-auto text-gray-500 dark:text-gray-400 hover:text-blue-500 shrink-0"
                    title="編輯條件"
                    aria-label={`編輯 ${bond.ticker} 的條件`}
                >
                    <Pencil size={14} />
                </button>}
            </div>

            {editing ? (
                <div className="mt-3 space-y-3">
                    <BondTermsFields draft={editing} onChange={setEditing} />
                    <div className="flex justify-end gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setEditing(null)}>取消</Button>
                        <Button size="sm" onClick={save}>儲存</Button>
                    </div>
                </div>
            ) : (
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <Fact label="票面利率">{bond.frequency === 0 ? '零息' : `${(bond.couponRate * 100).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}%・${FREQUENCY_LABEL[bond.frequency]}`}</Fact>
                    <Fact label="到期日">{bond.maturity}{!row.matured && `（${row.years.toFixed(1)} 年）`}</Fact>
                    <Fact label="面額">{amounts.money(row.face, currency)}</Fact>
                    <Fact label="成本／報價">{formatBondPrice(row.avgCost, 2)} ／ {formatBondPrice(row.price, 2)}</Fact>
                    <Fact label="殖利率（成本）" title="以平均成本持有到期，從今天起算的年化殖利率">{pct(row.ytmAtCost)}</Fact>
                    <Fact label="殖利率（報價）" title="以目前報價買入持有到期的年化殖利率">{pct(row.ytmAtPrice)}</Fact>
                    <Fact label="修正存續期間">{row.modifiedDuration === null ? '-' : `${row.modifiedDuration.toFixed(2)} 年`}</Fact>
                    <Fact label="應計利息">{bond.frequency === 0 ? '-' : amounts.money(row.accrued, currency, 2)}</Fact>
                    <Fact label="下次配息" wide>
                        {row.nextCoupon ? `${row.nextCoupon.date}・${amounts.money(row.nextCoupon.amount, currency, 2)}` : '-'}
                    </Fact>
                </dl>
            )}
        </div>
    );
};

const Fact: React.FC<{ label: string; title?: string; wide?: boolean; children: React.ReactNode }> = ({ label, title, wide, children }) => (
    <div className={`flex justify-between gap-2 min-w-0 ${wide ? 'col-span-2' : ''}`} title={title}>
        <dt className="text-gray-500 dark:text-gray-400 shrink-0">{label}</dt>
        <dd className="text-gray-900 dark:text-gray-100 tabular-nums truncate text-right">{children}</dd>
    </div>
);
