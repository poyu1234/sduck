import type { Market } from '../../types';

// Any page can ask the theses panel (日曆與日誌) to open a form. App switches
// to that page first; the panel listens for this event.
export const OPEN_THESIS_EVENT = 'sduck:open-thesis';

export type ThesisRequest =
    | { action: 'new'; market: Market; ticker: string }
    | { action: 'review' | 'close' | 'edit'; id: string };

/** Sent to App from any page: it opens 日曆與日誌, then passes the request on. */
export const REQUEST_THESIS_EVENT = 'sduck:request-thesis';

export function openThesis(request: ThesisRequest) {
    window.dispatchEvent(new CustomEvent<ThesisRequest>(REQUEST_THESIS_EVENT, { detail: request }));
}

/** App → the mounted panel. */
export function forwardThesisRequest(request: ThesisRequest) {
    window.dispatchEvent(new CustomEvent<ThesisRequest>(OPEN_THESIS_EVENT, { detail: request }));
}
