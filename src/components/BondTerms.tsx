import React from 'react';
import type { CouponFrequency, DayCount } from '../types';
import { Input } from './ui/Input';
import { FREQUENCY_LABEL, type BondTermsDraft } from '../utils/bonds';

// ------------------------------------------------------------
// The terms of an individual bond as form fields (transaction form and
// the bond panel's edit); the draft ↔ Bond conversion is in utils/bonds.ts.
// ------------------------------------------------------------

const selectClass = 'w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500';
const labelClass = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

export const BondTermsFields: React.FC<{ draft: BondTermsDraft; onChange: (d: BondTermsDraft) => void }> = ({ draft, onChange }) => {
    const set = <K extends keyof BondTermsDraft>(key: K, value: BondTermsDraft[K]) => onChange({ ...draft, [key]: value });
    return (
        <div className="@container"><div className="grid grid-cols-1 @xs:grid-cols-2 gap-3">
            <div className="@xs:col-span-2">
                <Input label="債券名稱" placeholder="US Treasury 4.25% 2034" value={draft.name} onChange={e => set('name', e.target.value)} />
            </div>
            <div>
                <label className={labelClass}>配息頻率</label>
                <select value={draft.frequency} onChange={e => set('frequency', Number(e.target.value) as CouponFrequency)} className={selectClass}>
                    {([2, 1, 4, 12, 0] as const).map(f => <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>)}
                </select>
            </div>
            <Input
                label="票面利率（年，%）"
                type="number"
                step="0.001"
                value={draft.frequency === 0 ? '0' : draft.couponPct}
                disabled={draft.frequency === 0}
                onChange={e => set('couponPct', e.target.value)}
            />
            <Input label="到期日" type="date" value={draft.maturity} onChange={e => set('maturity', e.target.value)} />
            <div>
                <label className={labelClass}>前手息計算</label>
                <select value={draft.dayCount} onChange={e => set('dayCount', e.target.value as DayCount)} className={selectClass}>
                    <option value="ACT/ACT">ACT/ACT（美國公債）</option>
                    <option value="30/360">30/360（多數公司債）</option>
                </select>
            </div>
        </div></div>
    );
};
