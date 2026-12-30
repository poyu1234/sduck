import { useCallback, useState } from 'react';

const kept = new Map<string, unknown>();

/** State that survives leaving the page (until reload): a statement stays loaded while the user goes off to fix a trade. */
export function useKept<T>(key: string, initial: T): readonly [T, (next: T | ((prev: T) => T)) => void] {
    const [value, setValue] = useState<T>(() => (kept.has(key) ? kept.get(key) as T : initial));
    const set = useCallback((next: T | ((prev: T) => T)) => setValue(prev => {
        const v = typeof next === 'function' ? (next as (prev: T) => T)(prev) : next;
        kept.set(key, v);
        return v;
    }), [key]);
    return [value, set] as const;
}
