import React, { useMemo, useState } from 'react';
import { Plus, Save, X, Pencil, Trash2 } from 'lucide-react';
import type { Holding, Transaction } from '../../types';
import { useCollection } from '../../services/dataStore';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useDividendData } from '../../hooks/useDividendData';
import { useMarketEvents } from '../../hooks/useCalendarData';
import {
    ALL_FILTERS, buildCalendarItems, CALENDAR_FILTERS, filterItems, monthGrid, type CalendarFilter,
} from '../../utils/calendarItems';
import { localISODate } from '../../utils/format';
import { generateId } from '../../utils/id';
import { notify } from '../../utils/notify';
import { Button } from '../ui/Button';
import { MarkdownText } from '../ui/MarkdownText';
import { FilterChips, ItemRow, UnifiedCalendar } from './UnifiedCalendar';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/**
 * The one calendar: journal notes, trades, dividends, coupons, earnings,
 * 法說會, splits, macro releases and TW deadlines, filtered by chips. Used on
 * the 日曆與日誌 page and in the drawer every investment page can open.
 */
export const CalendarPanel: React.FC<{
    holdings: Holding[];
    /** as recorded, for the trade entries */
    trades: Transaction[];
    /** in today's shares, for dividend projections */
    currentShareTrades: Transaction[];
    fx: { USD: number; JPY: number };
    bondTickers: ReadonlySet<string>;
    initialDate?: string;
    compact?: boolean;
}> = ({ holdings, trades, currentShareTrades, fx, bondTickers, initialDate, compact = false }) => {
    const today = localISODate();
    const [notes, setNotes] = useCollection('journalNotes');
    const [splits] = useCollection('splits');
    const [theses] = useCollection('theses');
    const [bonds] = useCollection('bonds');
    const [month, setMonth] = useState((initialDate ?? today).slice(0, 7));
    const [selected, setSelected] = useState<string | null>(initialDate ?? today);
    const [mode, setMode] = useLocalStorage<'grid' | 'list'>('sduck_calendar_mode', 'grid');
    const [storedFilters, setStoredFilters] = useLocalStorage<CalendarFilter[]>('sduck_calendar_filters', ALL_FILTERS);
    const filters = useMemo(() => new Set(storedFilters.filter(f => ALL_FILTERS.includes(f))), [storedFilters]);

    const grid = monthGrid(month);
    const quoted = useMemo(() => holdings.filter(h => !bondTickers.has(h.ticker)), [holdings, bondTickers]);
    const dividends = useDividendData({ trades: currentShareTrades, holdings, fx, bonds, bondTickers });
    const market = useMarketEvents(quoted, grid[0], grid[41], { macro: filters.has('macro') });

    const items = useMemo(() => buildCalendarItems({
        notes, theses, trades, received: dividends.received, projected: dividends.projected,
        announced: dividends.announced, splits, events: market.events, bondTickers,
    }), [notes, theses, trades, dividends, splits, market.events, bondTickers]);
    const visible = useMemo(() => filterItems(items, filters), [items, filters]);
    const counts = useMemo(() => {
        const inMonth = items.filter(i => i.date.slice(0, 7) === month);
        return Object.fromEntries(CALENDAR_FILTERS.map(f => [f.id, inMonth.filter(i => (f.kinds as readonly string[]).includes(i.kind)).length])) as Record<CalendarFilter, number>;
    }, [items, month]);

    // --- notes on the selected day ---
    const [editing, setEditing] = useState<{ id: string | null; text: string } | null>(null);
    const dayItems = selected ? visible.filter(i => i.date === selected && i.kind !== 'note') : [];
    const dayNotes = selected && filters.has('note') ? notes.filter(n => n.date === selected) : [];
    const saveNote = () => {
        if (!selected || !editing?.text.trim()) return;
        const now = Date.now();
        if (editing.id) setNotes(prev => prev.map(n => (n.id === editing.id ? { ...n, content: editing.text.trim(), updatedAt: now } : n)));
        else setNotes(prev => [...prev, { id: generateId(), date: selected, content: editing.text.trim(), createdAt: now, updatedAt: now }]);
        setEditing(null);
    };
    const deleteNote = (id: string) => {
        const removed = notes.find(n => n.id === id);
        if (!removed) return;
        setNotes(prev => prev.filter(n => n.id !== id));
        notify('已刪除筆記', { kind: 'info', duration: 6000, action: { label: '復原', onClick: () => setNotes(prev => (prev.some(n => n.id === id) ? prev : [...prev, removed])) } });
    };

    const status = market.loading
        ? `正在讀取事件（${market.progress.done}/${market.progress.total}）…`
        : dividends.loading ? '正在讀取已公告的除息…' : undefined;

    const detail = selected && (
        <div className="space-y-3">
            <div className="flex items-center justify-between">
                <div className="text-sm font-semibold text-gray-900 dark:text-white">
                    {selected}（{WEEKDAYS[new Date(`${selected}T00:00:00Z`).getUTCDay()]}）
                </div>
                {!editing && <Button size="sm" variant="secondary" onClick={() => setEditing({ id: null, text: '' })} className="flex items-center gap-1"><Plus className="w-3.5 h-3.5" />筆記</Button>}
            </div>
            {editing && (
                <div className="rounded-lg border border-violet-200 dark:border-violet-800 bg-violet-50 dark:bg-violet-900/20 p-3 space-y-2">
                    <textarea
                        value={editing.text}
                        onChange={e => setEditing({ ...editing, text: e.target.value })}
                        placeholder="市場觀察、策略思考、心得…（支援 Markdown）"
                        className="w-full h-28 rounded-md border border-violet-300 dark:border-violet-700 bg-white dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-gray-200 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-violet-500 resize-y"
                        autoFocus
                    />
                    <div className="flex gap-2 justify-end">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(null)}><X className="w-4 h-4 mr-1" />取消</Button>
                        <Button size="sm" onClick={saveNote} disabled={!editing.text.trim()}><Save className="w-4 h-4 mr-1" />儲存</Button>
                    </div>
                </div>
            )}
            {dayNotes.map(n => (
                <div key={n.id} className="rounded-lg border border-violet-100 dark:border-violet-900/40 bg-violet-50/60 dark:bg-violet-900/10 p-3">
                    <div className="flex items-start gap-2">
                        <MarkdownText text={n.content} className="privacy-blur text-sm text-gray-800 dark:text-gray-200 flex-1 min-w-0" />
                        <button onClick={() => setEditing({ id: n.id, text: n.content })} className="p-1 text-violet-500 hover:text-violet-700" aria-label="編輯筆記"><Pencil className="w-3.5 h-3.5" /></button>
                        <button onClick={() => deleteNote(n.id)} className="p-1 text-red-500 hover:text-red-700" aria-label="刪除筆記"><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                    <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">{new Date(n.updatedAt).toLocaleString('zh-TW')}</div>
                </div>
            ))}
            {dayItems.length > 0 && <ul className="space-y-0.5">{dayItems.map(i => <ItemRow key={i.id} item={i} />)}</ul>}
            {dayItems.length === 0 && dayNotes.length === 0 && !editing && <div className="text-sm text-gray-500 dark:text-gray-400 py-3 text-center">這一天沒有符合篩選的項目</div>}
        </div>
    );

    return (
        <div className="space-y-4">
            <FilterChips filters={filters} onChange={f => setStoredFilters([...f])} counts={counts} />
            <div className={compact ? 'space-y-4' : 'grid grid-cols-1 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] gap-6'}>
                <UnifiedCalendar
                    items={visible}
                    month={month}
                    onMonthChange={setMonth}
                    selected={selected}
                    onSelect={d => { setSelected(d); setEditing(null); if (d.slice(0, 7) !== month) setMonth(d.slice(0, 7)); }}
                    mode={mode}
                    onModeChange={setMode}
                    status={status}
                    compact={compact}
                />
                <div className={compact ? 'border-t border-gray-200 dark:border-gray-700 pt-4' : 'lg:border-l lg:border-gray-200 lg:dark:border-gray-700 lg:pl-6'}>{detail}</div>
            </div>
            <div className="text-[11px] text-gray-500 dark:text-gray-400">
                * 財報：美股 Finnhub、日股 Yahoo!ファイナンス；法說會：公開資訊觀測站；除息：TWSE／TPEx 預告與 Nasdaq；總經：Nasdaq economic calendar（台北時間，不含台灣央行與台灣總經數據）。淡色為預估。
            </div>
        </div>
    );
};
