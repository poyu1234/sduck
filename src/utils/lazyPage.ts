import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

/** React.lazy with a `preload()` that fetches the code before it is rendered. */
export function lazyPage<P>(load: () => Promise<ComponentType<P>>): LazyExoticComponent<ComponentType<P>> & { preload: () => void } {
    let promise: Promise<{ default: ComponentType<P> }> | null = null;
    // A failed download (server restarting) must not stick: the next try starts over
    const once = () => promise ??= load().then(c => ({ default: c })).catch(error => { promise = null; throw error; });
    return Object.assign(lazy(once), { preload: () => { once().catch(() => {}); } });
}
