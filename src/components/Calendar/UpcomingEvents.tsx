import React, { useMemo } from 'react';
import { CalendarDays } from 'lucide-react';
import type { Bond, Holding, Transaction } from '../../types';
import { useDividendData } from '../../hooks/useDividendData';
import { useMarketEvents } from '../../hooks/useCalendarData';
import { buildCalendarItems } from '../../utils/calendarItems';
import { localISODate } from '../../utils/format';
import { Card } from '../ui/Card';
import { ItemRow } from './UnifiedCalendar';
import { openCalendar } from './calendarBus';

const DAYS = 14;
const MAX_ITEMS = 10;

/** The next two weeks of events, dividends and macro releases (overview). */
export const UpcomingEvents: React.FC<{
    holdings: Holding[];
    currentShareTrades: Transaction[];
    fx: { USD: number; JPY: number };
    bonds: Bond[];
    bondTickers: ReadonlySet<string>;
}> = ({ holdings, currentShareTrades, fx, bonds, bondTickers }) => {
    const today = localISODate();
    const to = localISODate(new Date(Date.parse(`${today}T12:00:00`) + DAYS * 86400000));
    const quoted = useMemo(() => holdings.filter(h => !bondTickers.has(h.ticker)), [holdings, bondTickers]);
    const dividends = useDividendData({ trades: currentShareTrades, holdings, fx, bonds, bondTickers });
    const market = useMarketEvents(quoted, today, to);
    const items = useMemo(() => buildCalendarItems({
        projected: dividends.projected, announced: dividends.announced, events: market.events, bondTickers,
    }).filter(i => i.date >= today && i.date <= to), [dividends, market.events, bondTickers, today, to]);

    return (
        <Card
            title="近期事件（未來兩週）"
            action={<button onClick={() => openCalendar()} className="flex items-center gap-1 text-sm text-blue-600 dark:text-blue-400 hover:underline"><CalendarDays size={15} />完整日曆</button>}
        >
            {items.length === 0 ? (
                <div className="text-sm text-gray-500 dark:text-gray-400 py-2">{market.loading || dividends.loading ? '讀取中…' : '未來兩週沒有持股相關事件或重要總經數據'}</div>
            ) : (
                <ul className="space-y-0.5">
                    {items.slice(0, MAX_ITEMS).map(i => <ItemRow key={i.id} item={i} showDate onSelect={() => openCalendar(i.date)} />)}
                    {items.length > MAX_ITEMS && (
                        <li><button onClick={() => openCalendar(items[MAX_ITEMS].date)} className="text-xs text-blue-600 dark:text-blue-400 hover:underline px-1.5">還有 {items.length - MAX_ITEMS} 項…</button></li>
                    )}
                </ul>
            )}
        </Card>
    );
};
