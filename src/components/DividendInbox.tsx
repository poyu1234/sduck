import React, { useState } from 'react';
import { Coins, Check, X } from 'lucide-react';
import { Card } from './ui/Card';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import type { PendingDividend } from '../utils/dividends';
import { usePrivacy } from '../hooks/usePrivacy';
import { currencyOf, localISODate } from '../utils/format';
import { getStockName } from '../services/api';
import { MarketTag } from './ui/MarketTag';

export interface DividendDraft {
    date: string;
    cashPerShare: number;
    shares: number;
    tax: number;
    fee: number;
}

interface DividendInboxProps {
    pending: PendingDividend[];
    onRecord: (item: PendingDividend, draft: DividendDraft) => Promise<void> | void;
    onDismiss: (item: PendingDividend) => void;
}

const inputClass = 'text-right text-xs px-2 py-1';

/** "Record this dividend?" — passed ex-dates on positions held the day before. */
export const DividendInbox: React.FC<DividendInboxProps> = ({ pending, onRecord, onDismiss }) => {
    if (pending.length === 0) return null;
    return (
        <Card title={`${pending.every(p => p.kind === 'coupon') ? '債券配息' : '除息'}待記帳（${pending.length}）`} className="border-amber-200 dark:border-amber-800/60">
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-3 -mt-2">
                {pending.some(p => p.kind !== 'coupon') && '你在除息前一天持有以下股票，但還沒有記錄這次股利。金額依公告的每股股利 × 當時持股計算，預扣稅可自行修改後再記帳。'}
                {pending.some(p => p.kind === 'coupon') && '債券配息依票面利率與配息頻率計算，實際入帳日遇假日會順延，可改成對帳單上的日期與金額。'}
                忽略後不會再詢問。
            </p>
            <div className="divide-y divide-gray-100 dark:divide-gray-700">
                {pending.map(item => <DividendRow key={item.id} item={item} onRecord={onRecord} onDismiss={onDismiss} />)}
            </div>
        </Card>
    );
};

const DividendRow: React.FC<{ item: PendingDividend } & Pick<DividendInboxProps, 'onRecord' | 'onDismiss'>> = ({ item, onRecord, onDismiss }) => {
    const amounts = usePrivacy();
    const currency = currencyOf(item.market);
    const [draft, setDraft] = useState<DividendDraft>({
        date: item.date,
        cashPerShare: item.cashPerShare ?? 0,
        shares: item.shares,
        tax: item.tax,
        fee: 0,
    });
    const [saving, setSaving] = useState(false);
    const coupon = item.kind === 'coupon';
    const set = (key: keyof DividendDraft) => (e: React.ChangeEvent<HTMLInputElement>) =>
        setDraft(d => ({ ...d, [key]: key === 'date' ? e.target.value : parseFloat(e.target.value) || 0 }));
    // Coupons are per 1 of face; they are shown and typed as % of face
    const setCouponPct = (e: React.ChangeEvent<HTMLInputElement>) =>
        setDraft(d => ({ ...d, cashPerShare: (parseFloat(e.target.value) || 0) / 100 }));
    const gross = draft.cashPerShare * draft.shares;
    const net = gross - draft.tax - draft.fee;
    const name = getStockName(item.market, item.ticker);
    const valid = draft.cashPerShare > 0 && draft.shares > 0 && /^\d{4}-\d{2}-\d{2}$/.test(draft.date);

    return (
        <div className="py-3 first:pt-0 last:pb-0 text-sm">
            <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-gray-900 dark:text-white"><MarketTag market={item.market} /> {item.ticker}</span>
                {name && <span className="text-xs text-gray-500 dark:text-gray-400 truncate max-w-[10rem]">{name}</span>}
                <span className="text-xs text-gray-500 dark:text-gray-400">
                    {coupon ? `配息日 ${item.exDate}` : <>除息日 {item.exDate}{item.payDate ? `・發放日 ${item.payDate}` : ''}</>}
                </span>
                <span className="flex-1" />
                <span className="text-xs text-gray-500 dark:text-gray-400">
                    實領 <span className="font-semibold text-gray-800 dark:text-gray-100">{amounts.money(net, currency, currency === 'USD' ? 2 : 0)}</span>
                </span>
            </div>
            {amounts.hidden ? (
                <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">隱藏金額中；關閉後可修改股數與預扣稅，或直接以預設值記帳。</div>
            ) : (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mt-2 text-xs text-gray-500 dark:text-gray-400">
                    <Input label="入帳日" type="date" value={draft.date} onChange={set('date')} className={inputClass} />
                    {coupon
                        ? <Input label="每期利息（面額 %）" type="number" step="0.001" value={Number((draft.cashPerShare * 100).toFixed(6))} onChange={setCouponPct} className={inputClass} />
                        : <Input label="每股股利" type="number" step="0.0001" value={draft.cashPerShare} onChange={set('cashPerShare')} className={inputClass} />}
                    <Input label={coupon ? '面額' : '股數'} type="number" step="1" value={draft.shares} onChange={set('shares')} className={inputClass} />
                    <Input
                        label={coupon ? '預扣稅' : item.market === 'US' ? '預扣稅' : '二代健保／稅'}
                        title={coupon ? '美國公債與多數公司債的利息，非美國居民（W-8BEN）免預扣' : item.market === 'US' ? '美股股利預扣 30%' : '單筆股利 ≥ NT$20,000 時扣 2.11% 二代健保補充保費'}
                        type="number" step="0.01" value={draft.tax} onChange={set('tax')} className={inputClass}
                    />
                    <Input label="手續費／匯費" type="number" step="1" value={draft.fee} onChange={set('fee')} className={inputClass} />
                </div>
            )}
            <div className="flex items-center justify-end gap-2 mt-2">
                {draft.date > localISODate() && <span className="text-[11px] text-gray-500 dark:text-gray-400 mr-auto">尚未發放，記帳日期為預計發放日</span>}
                <Button size="sm" variant="secondary" onClick={() => onDismiss(item)} className="flex items-center gap-1">
                    <X className="w-3.5 h-3.5" /> 忽略
                </Button>
                <Button
                    size="sm"
                    disabled={!valid || saving}
                    onClick={async () => {
                        setSaving(true);
                        try { await onRecord(item, draft); } finally { setSaving(false); }
                    }}
                    className="flex items-center gap-1"
                >
                    {saving ? <Coins className="w-3.5 h-3.5 animate-pulse" /> : <Check className="w-3.5 h-3.5" />} 記帳
                </Button>
            </div>
        </div>
    );
};
