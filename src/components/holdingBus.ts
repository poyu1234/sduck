// Opens one holding's details in the overview's holdings table from anywhere.
// The table may not be mounted yet, so the request also waits for it.

const EVENT = 'sduck:open-holding';
let pending: string | null = null;

export function openHolding(ticker: string): void {
    pending = ticker;
    window.dispatchEvent(new Event(EVENT));
}

/** Calls `handle` for a request that is waiting and for later ones; returns a stop function. */
export function onOpenHolding(handle: (ticker: string) => void): () => void {
    const take = () => {
        if (pending === null) return;
        const ticker = pending;
        pending = null;
        handle(ticker);
    };
    take();
    window.addEventListener(EVENT, take);
    return () => window.removeEventListener(EVENT, take);
}
