import React from 'react';
import { PanelLeftClose, PanelLeftOpen, LineChart, Wallet } from 'lucide-react';
import { DuckMark } from './DuckMark';
import { MODE_LABEL, MODE_STYLE, type AppMode, type NavItem } from './nav';

const MODES: { id: AppMode; icon: React.ElementType }[] = [{ id: 'invest', icon: LineChart }, { id: 'ledger', icon: Wallet }];

/** Desktop navigation: the mark, the two modes, and the current mode's pages. */
export const Sidebar: React.FC<{
    mode: AppMode;
    onMode: (mode: AppMode) => void;
    items: NavItem[];
    current: string;
    onNavigate: (id: string) => void;
    /** Loads a page's code before it is opened */
    onIntent?: (id: string) => void;
    collapsed: boolean;
    onToggle: () => void;
    footer?: React.ReactNode;
}> = ({ mode, onMode, items, current, onNavigate, onIntent, collapsed, onToggle, footer }) => {
    const style = MODE_STYLE[mode];
    return (
        <aside
            aria-label="主選單"
            className={`hidden lg:flex flex-col ${collapsed ? 'w-[68px]' : 'w-[232px]'} shrink-0 h-screen sticky top-0 border-r border-gray-200/80 dark:border-gray-800`}
        >
            <div className={`h-16 flex items-center gap-2.5 ${collapsed ? 'justify-center' : 'px-5'}`}>
                <DuckMark size={30} />
                {!collapsed && <span className="text-lg font-bold tracking-tight">Sduck</span>}
            </div>

            <div role="group" aria-label="模式" className={collapsed ? 'px-3 pb-3 flex flex-col gap-1' : 'mx-4 mb-4 grid grid-cols-2 gap-1 p-1 rounded-xl bg-gray-200/60 dark:bg-gray-800'}>
                {MODES.map(({ id, icon: Icon }) => (
                    <button
                        key={id}
                        onClick={() => onMode(id)}
                        aria-pressed={mode === id}
                        title={collapsed ? `${MODE_LABEL[id]}模式` : undefined}
                        className={`flex items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition-colors ${collapsed ? 'h-9' : 'py-1.5'}
                            ${mode === id ? MODE_STYLE[id].solid : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'}`}
                    >
                        <Icon size={15} />
                        <span className={collapsed ? 'sr-only' : ''}>{MODE_LABEL[id]}</span>
                    </button>
                ))}
            </div>

            <nav className={`flex-1 min-h-0 overflow-y-auto space-y-0.5 ${collapsed ? 'px-3' : 'px-4'}`}>
                {items.map(item => (
                    <button
                        key={item.id}
                        onClick={() => onNavigate(item.id)}
                        onPointerEnter={() => onIntent?.(item.id)}
                        onFocus={() => onIntent?.(item.id)}
                        aria-current={current === item.id ? 'page' : undefined}
                        title={collapsed ? item.label : undefined}
                        className={`w-full flex items-center gap-3 h-9 rounded-lg text-sm transition-colors ${collapsed ? 'justify-center' : 'px-3'}
                            ${current === item.id
                                ? `${style.active} font-semibold`
                                : 'font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-200/50 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-gray-100'}`}
                    >
                        <item.icon size={17} className="shrink-0" strokeWidth={current === item.id ? 2.25 : 1.9} />
                        <span className={collapsed ? 'sr-only' : 'whitespace-nowrap'}>{item.label}</span>
                    </button>
                ))}
            </nav>

            {!collapsed && footer && <div className="mx-5 pt-4 border-t border-gray-200/80 dark:border-gray-800">{footer}</div>}

            <button
                onClick={onToggle}
                aria-expanded={!collapsed}
                title={collapsed ? '展開側邊欄' : '收合側邊欄'}
                className={`m-3 h-9 flex items-center gap-2 rounded-lg text-xs text-gray-500 dark:text-gray-400 hover:bg-gray-200/50 dark:hover:bg-gray-800 ${collapsed ? 'justify-center' : 'px-3'}`}
            >
                {collapsed ? <PanelLeftOpen size={17} /> : <><PanelLeftClose size={17} />收合</>}
            </button>
        </aside>
    );
};
