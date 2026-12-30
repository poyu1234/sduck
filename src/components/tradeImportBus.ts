// Brings the statement import on 交易紀錄 into view from anywhere.
// The page may not be mounted yet, so the request also waits for it.

const EVENT = 'sduck:open-trade-import';
let pending = false;

export function openTradeImport(): void {
    pending = true;
    window.dispatchEvent(new Event(EVENT));
}

/** Calls `handle` for a request that is waiting and for later ones; returns a stop function. */
export function onOpenTradeImport(handle: () => void): () => void {
    const take = () => {
        if (!pending) return;
        pending = false;
        handle();
    };
    take();
    window.addEventListener(EVENT, take);
    return () => window.removeEventListener(EVENT, take);
}
