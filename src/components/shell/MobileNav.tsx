import React from 'react';
import { Ellipsis, LineChart, Wallet } from 'lucide-react';
import { DuckMark } from './DuckMark';
import { MOBILE_NAV, MODE_LABEL, MODE_STYLE, openPalette, type AppMode, type NavItem } from './nav';

/** Phone navigation: four pages at the thumb, everything else behind 更多. */
export const MobileNav: React.FC<{ mode: AppMode; items: NavItem[]; current: string; onNavigate: (id: string) => void }> = ({ mode, items, current, onNavigate }) => {
    const tabs = MOBILE_NAV[mode].flatMap(id => items.filter(i => i.id === id));
    const elsewhere = !tabs.some(t => t.id === current);
    const cls = (on: boolean) => `flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 h-14 text-[11px] ${on ? `${MODE_STYLE[mode].text} font-semibold` : 'text-gray-500 dark:text-gray-400'}`;
    return (
        <nav aria-label="頁面" className="lg:hidden fixed bottom-0 inset-x-0 z-40 flex border-t border-gray-200 dark:border-gray-800 bg-white/95 dark:bg-gray-900/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
            {tabs.map(t => (
                <button key={t.id} onClick={() => onNavigate(t.id)} aria-current={current === t.id ? 'page' : undefined} className={cls(current === t.id)}>
                    <t.icon size={20} strokeWidth={current === t.id ? 2.25 : 1.8} />
                    <span className="truncate max-w-full px-1">{t.label}</span>
                </button>
            ))}
            <button onClick={openPalette} className={cls(elsewhere)}>
                <Ellipsis size={20} />
                <span>更多</span>
            </button>
        </nav>
    );
};

/** The phone topbar's mark, which also switches between the two modes. */
export const MobileModeSwitch: React.FC<{ mode: AppMode; onMode: (mode: AppMode) => void }> = ({ mode, onMode }) => {
    const other: AppMode = mode === 'invest' ? 'ledger' : 'invest';
    const Icon = mode === 'invest' ? LineChart : Wallet;
    return (
        <button onClick={() => onMode(other)} title={`切換到${MODE_LABEL[other]}模式`} className={`lg:hidden flex items-center gap-1.5 shrink-0 h-9 pl-1 pr-2.5 rounded-full text-xs font-semibold ${MODE_STYLE[mode].active}`}>
            <DuckMark size={26} />
            <Icon size={13} />{MODE_LABEL[mode]}
        </button>
    );
};
