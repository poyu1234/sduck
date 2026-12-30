import React from 'react';
import { ChevronLeft, ChevronRight, List, CalendarDays } from 'lucide-react';
import { byDate, CALENDAR_FILTERS, KIND_STYLE, monthGrid, shiftMonth, type CalendarFilter, type CalendarItem } from '../../utils/calendarItems';
import { localISODate } from '../../utils/format';
import { usePrivacy } from '../../hooks/usePrivacy';
import { wash } from '../../utils/palette';
import { Segmented } from '../ui/Segmented';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
export const ItemRow: React.FC<{ item: CalendarItem; onSelect?: () => void; showDate?: boolean }> = ({ item, onSelect, showDate }) => {
    const amounts = usePrivacy();
    const style = KIND_STYLE[item.kind];
    const t = item.trade;
    return (
        <li>
            <button onClick={onSelect} disabled={!onSelect} className="w-full text-left flex items-start gap-2 rounded px-1.5 py-1 hover:bg-gray-50 dark:hover:bg-gray-700/50 disabled:hover:bg-transparent disabled:cursor-default">
                <span className="mt-1 w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: style.color, opacity: item.estimated ? 0.45 : 1 }} />
                <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5 flex-wrap">
                        {showDate && <span className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">{item.date.slice(5)}</span>}
                        {item.time && <span className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">{item.time}</span>}
                        <span className={`text-sm ${item.kind === 'note' ? 'privacy-blur' : ''} ${item.estimated ? 'text-gray-500 dark:text-gray-400' : 'text-gray-800 dark:text-gray-100'}`}>{item.title}</span>
                        <span className="text-[10px] rounded px-1 text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-700">{item.estimated ? `${style.label}（預估）` : style.label}</span>
                        {item.amountTWD !== undefined && <span className="text-xs tabular-nums text-gray-600 dark:text-gray-300 ml-auto">{amounts.money(item.amountTWD, 'TWD')}</span>}
                    </span>
                    {t && <span className="block text-xs text-gray-500 dark:text-gray-400 tabular-nums">{t.price.toLocaleString()} × {amounts.qty(t.quantity)}{t.note ? `・${t.note}` : ''}</span>}
                    {item.detail && <span className="block text-xs text-gray-500 dark:text-gray-400 break-words">{item.detail}</span>}
                </span>
            </button>
        </li>
    );
};

export const FilterChips: React.FC<{ filters: ReadonlySet<CalendarFilter>; onChange: (f: Set<CalendarFilter>) => void; counts?: Partial<Record<CalendarFilter, number>> }> = ({ filters, onChange, counts }) => (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="篩選">
        {CALENDAR_FILTERS.map(f => {
            const on = filters.has(f.id);
            const color = KIND_STYLE[f.kinds[0]].color;
            return (
                <button
                    key={f.id}
                    aria-pressed={on}
                    onClick={() => { const next = new Set(filters); if (on) next.delete(f.id); else next.add(f.id); onChange(next); }}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border transition-colors ${on ? 'border-transparent bg-gray-800 text-white dark:bg-gray-100 dark:text-gray-900' : 'border-gray-300 dark:border-gray-600 text-gray-500 dark:text-gray-400'}`}
                >
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
                    {f.label}
                    {counts?.[f.id] ? <span className="opacity-70 tabular-nums">{counts[f.id]}</span> : null}
                </button>
            );
        })}
    </div>
);

/** Month grid (or agenda list) of calendar items; the selected day's items go to `renderDay`. */
export const UnifiedCalendar: React.FC<{
    items: CalendarItem[];
    month: string;
    onMonthChange: (month: string) => void;
    selected: string | null;
    onSelect: (date: string) => void;
    mode: 'grid' | 'list';
    onModeChange: (mode: 'grid' | 'list') => void;
    status?: string;
    /** narrow layout (drawer): fewer labels per cell */
    compact?: boolean;
}> = ({ items, month, onMonthChange, selected, onSelect, mode, onModeChange, status, compact = false }) => {
    const today = localISODate();
    const grouped = byDate(items);
    const days = monthGrid(month);
    const listItems = items.filter(i => i.date.slice(0, 7) === month);

    return (
        <div className="space-y-3">
            <div className="flex items-center gap-2">
                <button onClick={() => onMonthChange(shiftMonth(month, -1))} className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="上個月"><ChevronLeft size={18} /></button>
                <div className="text-base font-semibold text-gray-900 dark:text-white tabular-nums">{month.slice(0, 4)} 年 {Number(month.slice(5))} 月</div>
                <button onClick={() => onMonthChange(shiftMonth(month, 1))} className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="下個月"><ChevronRight size={18} /></button>
                <button onClick={() => { onMonthChange(today.slice(0, 7)); onSelect(today); }} className="text-xs px-2 py-1 rounded border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300">今天</button>
                <Segmented className="ml-auto" label="顯示方式" value={mode} onChange={onModeChange}
                    options={[{ value: 'grid', title: '月曆', label: <><CalendarDays size={15} /><span className="sr-only">月曆</span></> }, { value: 'list', title: '清單', label: <><List size={15} /><span className="sr-only">清單</span></> }]} />
            </div>
            {status && <div className="text-[11px] text-gray-500 dark:text-gray-400">{status}</div>}

            {mode === 'grid' ? (
                <div className="grid grid-cols-7 gap-px bg-gray-200 dark:bg-gray-700 rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700">
                    {WEEKDAYS.map(w => <div key={w} className="bg-gray-50 dark:bg-gray-800 text-center text-[11px] py-1 text-gray-500 dark:text-gray-400">{w}</div>)}
                    {days.map(date => {
                        const dayItems = grouped.get(date) ?? [];
                        const inMonth = date.slice(0, 7) === month;
                        const isSelected = date === selected;
                        const shown = dayItems.slice(0, compact ? 0 : 3);
                        return (
                            <button
                                key={date}
                                onClick={() => onSelect(date)}
                                aria-pressed={isSelected}
                                className={`relative text-left bg-white dark:bg-gray-800 p-1 ${compact ? 'h-12' : 'h-14 sm:h-24'} flex flex-col gap-0.5 overflow-hidden transition-colors
                                    ${inMonth ? '' : 'opacity-40'} ${isSelected ? 'ring-2 ring-inset ring-blue-500' : 'hover:bg-gray-50 dark:hover:bg-gray-700/60'}`}
                            >
                                <span className={`text-[11px] tabular-nums ${date === today ? 'w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center font-semibold' : 'text-gray-600 dark:text-gray-300'}`}>{Number(date.slice(8))}</span>
                                {/* dots on narrow screens / compact; labels on wider ones */}
                                <span className={`flex flex-wrap gap-0.5 ${compact ? '' : 'sm:hidden'}`}>
                                    {[...new Set(dayItems.map(i => i.kind))].slice(0, 5).map(k => <span key={k} className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: KIND_STYLE[k].color }} />)}
                                </span>
                                {!compact && shown.map(i => (
                                    <span key={i.id} className={`hidden sm:block truncate text-[10px] leading-tight rounded px-1 ${i.kind === 'note' ? 'privacy-blur' : ''}`}
                                        style={{ backgroundColor: wash(KIND_STYLE[i.kind].color, i.estimated ? 9 : 18), color: 'inherit' }}>
                                        {i.title}
                                    </span>
                                ))}
                                {!compact && dayItems.length > shown.length && <span className="hidden sm:block text-[10px] text-gray-500 dark:text-gray-400">+{dayItems.length - shown.length}</span>}
                            </button>
                        );
                    })}
                </div>
            ) : (
                <div className="max-h-[560px] overflow-y-auto pr-1">
                    {listItems.length === 0 ? <div className="text-sm text-gray-500 dark:text-gray-400 py-6 text-center">這個月沒有符合篩選的項目</div> : (
                        [...byDate(listItems)].map(([date, list]) => (
                            <div key={date} className="mb-2">
                                <button onClick={() => onSelect(date)} className={`text-xs font-semibold mb-0.5 ${date === today ? 'text-blue-600 dark:text-blue-400' : 'text-gray-500 dark:text-gray-400'}`}>
                                    {date}（{WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}）
                                </button>
                                <ul>{list.map(i => <ItemRow key={i.id} item={i} onSelect={() => onSelect(date)} />)}</ul>
                            </div>
                        ))
                    )}
                </div>
            )}
        </div>
    );
};
