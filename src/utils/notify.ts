// ------------------------------------------------------------
// Tiny notification bus. Lets non-React code (storage helpers,
// services) raise a toast; the ToastProvider subscribes and
// renders. Without a subscriber, messages fall back to console.
// ------------------------------------------------------------

export type NotifyKind = 'info' | 'success' | 'warning' | 'error';

export interface NotifyOptions {
    kind?: NotifyKind;
    /** Extra lines shown under the message (e.g. failed tickers). */
    details?: string[];
    /** ms before auto-dismiss; 0 keeps it until closed. */
    duration?: number;
    action?: { label: string; onClick: () => void };
    /** Called when the user closes the toast without taking the action. */
    onClose?: () => void;
}

export interface NotifyEvent extends NotifyOptions {
    id: number;
    message: string;
}

type Listener = (event: NotifyEvent) => void;

const listeners = new Set<Listener>();
let nextId = 1;

export function notify(message: string, options: NotifyOptions = {}): number {
    const event: NotifyEvent = { id: nextId++, message, ...options };
    if (listeners.size === 0) {
        (event.kind === 'error' ? console.error : console.warn)(`[notify] ${message}`, options.details ?? '');
    }
    listeners.forEach(l => l(event));
    return event.id;
}

export function subscribeNotify(listener: Listener): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
