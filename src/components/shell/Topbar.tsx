import React from 'react';
import { CalendarDays, Eye, EyeOff, Plus, RefreshCw, Search, SunMoon } from 'lucide-react';
import { Popover } from '../ui/Popover';
import { RateInput } from '../ui/RateInput';
import { Segmented } from '../ui/Segmented';
import { MobileModeSwitch } from './MobileNav';
import { isMac, openPalette, type AppMode } from './nav';

const ICON_BUTTON = 'inline-flex items-center justify-center w-9 h-9 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-200/60 dark:hover:bg-gray-800 transition-colors';

export interface TopbarProps {
    mode: AppMode;
    onMode: (mode: AppMode) => void;
    title: string;
    onNewEntry: () => void;
    onCalendar: () => void;
    refresh: { run: () => void; busy: boolean; lastLabel: string | null };
    fx: { USD: number; JPY: number; setUSD: (v: number) => void; setJPY: (v: number) => void };
    hideAmounts: boolean;
    onHideAmounts: () => void;
    darkMode: boolean;
    onDarkMode: (v: boolean) => void;
    colorMode: 'TW' | 'US';
    onColorMode: (v: 'TW' | 'US') => void;
}

export const Topbar: React.FC<TopbarProps> = ({
    mode, onMode, title, onNewEntry, onCalendar, refresh, fx, hideAmounts, onHideAmounts, darkMode, onDarkMode, colorMode, onColorMode,
}) => (
    <header className="sticky top-0 z-30 bg-gray-50/90 dark:bg-gray-900/90 backdrop-blur-md">
        <div className="h-16 px-4 sm:px-6 lg:px-8 flex items-center gap-1.5 sm:gap-2">
            <MobileModeSwitch mode={mode} onMode={onMode} />
            <h1 className="text-lg sm:text-xl font-bold tracking-tight truncate ml-1 lg:ml-0 mr-auto">{title}</h1>

            <button onClick={openPalette} className="hidden md:flex items-center gap-2 h-9 pl-3 pr-2 rounded-lg text-[13px] text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300 dark:hover:border-gray-600">
                <Search size={15} />
                <span className="pr-4 xl:pr-10">搜尋</span>
                <kbd className="text-[11px] font-sans text-gray-500 dark:text-gray-400">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
            </button>

            <Popover
                title="匯率"
                className="hidden lg:flex items-center gap-3 h-9 px-3 rounded-lg text-[13px] tabular-nums text-gray-600 dark:text-gray-300 hover:bg-gray-200/60 dark:hover:bg-gray-800"
                label={<><span><span className="text-gray-500 dark:text-gray-400 mr-1.5">USD</span>{fx.USD.toFixed(2)}</span><span><span className="text-gray-500 dark:text-gray-400 mr-1.5">JPY</span>{fx.JPY.toFixed(4)}</span></>}
            >
                <div className="space-y-2.5">
                    {([['USD', fx.USD, '0.01', fx.setUSD], ['JPY', fx.JPY, '0.001', fx.setJPY]] as const).map(([c, value, step, set]) => (
                        <div key={c} className="flex items-center justify-between text-sm">
                            <span>1 {c} =</span>
                            <span className="flex items-center gap-2"><RateInput value={value} step={step} onCommit={set} label={`${c}/TWD 匯率`} />TWD</span>
                        </div>
                    ))}
                    <p className="text-xs text-gray-500 dark:text-gray-400">更新報價時會換成最新匯率。</p>
                </div>
            </Popover>

            {mode === 'ledger' && (
                <button onClick={onNewEntry} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white">
                    <Plus size={16} /><span className="hidden sm:inline">記一筆</span>
                </button>
            )}
            {mode === 'invest' && (
                <button onClick={onCalendar} title="日曆：筆記、交易、股利、財報、總經事件" aria-label="開啟日曆" className={`${ICON_BUTTON} hidden sm:inline-flex`}>
                    <CalendarDays size={18} />
                </button>
            )}
            <button
                onClick={refresh.run}
                disabled={refresh.busy}
                title={refresh.lastLabel ? `更新報價與匯率（上次 ${refresh.lastLabel}）` : '更新報價與匯率'}
                aria-label="更新報價"
                className="inline-flex items-center justify-center gap-1.5 h-9 min-w-9 px-2 rounded-lg text-[13px] tabular-nums text-gray-600 dark:text-gray-300 hover:bg-gray-200/60 dark:hover:bg-gray-800 disabled:opacity-70"
            >
                <RefreshCw size={16} className={refresh.busy ? 'animate-spin' : ''} />
                {mode === 'invest' && <span className="hidden sm:inline">{refresh.busy ? '更新中' : refresh.lastLabel ?? '更新報價'}</span>}
            </button>
            <button
                onClick={onHideAmounts}
                aria-pressed={hideAmounts}
                title={hideAmounts ? '目前隱藏金額與股數（點擊顯示）' : '隱藏金額與股數（報酬率、股價仍顯示）'}
                aria-label="隱藏金額"
                className={`${ICON_BUTTON} ${hideAmounts ? 'bg-gray-200/80 dark:bg-gray-700' : ''}`}
            >
                {hideAmounts ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
            <Popover title="顯示設定" className={ICON_BUTTON} label={<SunMoon size={18} />} panelClassName="w-60">
                <div className="space-y-3 text-sm">
                    <div className="flex items-center justify-between gap-3">
                        外觀
                        <Segmented label="外觀" value={darkMode ? 'dark' : 'light'} onChange={v => onDarkMode(v === 'dark')} options={[{ value: 'light', label: '淺色' }, { value: 'dark', label: '深色' }]} />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                        漲跌
                        <Segmented label="漲跌顏色" value={colorMode} onChange={onColorMode} options={[{ value: 'TW', label: '紅漲綠跌' }, { value: 'US', label: '綠漲紅跌' }]} />
                    </div>
                </div>
            </Popover>
        </div>
    </header>
);
