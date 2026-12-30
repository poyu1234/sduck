// Any page can open the calendar drawer at a date (App listens).
export const OPEN_CALENDAR_EVENT = 'sduck:open-calendar';

export function openCalendar(date?: string) {
    window.dispatchEvent(new CustomEvent(OPEN_CALENDAR_EVENT, { detail: { date } }));
}
