import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { CalendarPanel } from './CalendarPanel';
import type { Holding, Transaction } from '../../types';

/** Right-side drawer (full screen on phones) with the unified calendar. */
export const CalendarDrawer: React.FC<{
    open: boolean;
    date?: string;
    onClose: () => void;
    holdings: Holding[];
    trades: Transaction[];
    currentShareTrades: Transaction[];
    fx: { USD: number; JPY: number };
    bondTickers: ReadonlySet<string>;
}> = ({ open, date, onClose, ...data }) => {
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);

    if (!open) return null;
    return (
        <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-modal="true" aria-label="日曆">
            <button className="absolute inset-0 bg-black/30 dark:bg-black/50" onClick={onClose} aria-label="關閉日曆" />
            <div className="relative w-full sm:w-[560px] h-full overflow-y-auto bg-white dark:bg-gray-800 shadow-2xl border-l border-gray-200 dark:border-gray-700 p-4 sm:p-5">
                <div className="flex items-center justify-between mb-3">
                    <h2 className="text-lg font-bold text-gray-900 dark:text-white">日曆</h2>
                    <button onClick={onClose} className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="關閉"><X size={18} /></button>
                </div>
                <CalendarPanel key={date ?? 'today'} {...data} initialDate={date} compact />
            </div>
        </div>
    );
};
