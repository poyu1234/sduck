import { useCallback, useEffect, useRef, useState } from 'react';
import { notify } from '../utils/notify';

let storageErrorShown = false;

/** Surfaces a failed write once per session — silently dropping it would
 *  lose the user's latest edits on the next reload. */
export function reportStorageError(key: string, error: unknown) {
    console.error(`Error setting localStorage key "${key}":`, error);
    if (storageErrorShown) return;
    storageErrorShown = true;
    notify('瀏覽器儲存空間不足，最新變更未保存，請先到「資料與設定」匯出備份。', { kind: 'error', duration: 0 });
}

export function useLocalStorage<T>(key: string, initialValue: T | (() => T)) {
    const [storedValue, setStoredValue] = useState<T>(() => {
        const fallback = () => (initialValue instanceof Function ? initialValue() : initialValue);
        if (typeof window === 'undefined') return fallback();
        try {
            const item = window.localStorage.getItem(key);
            return item ? JSON.parse(item) : fallback();
        } catch (error) {
            console.warn(`Error reading localStorage key "${key}":`, error);
            return fallback();
        }
    });

    // Persist after the state settles rather than inside the setter, so
    // functional updates always see the latest value (no stale closure).
    // The first run is skipped: the value was just read from storage.
    const isFirstRun = useRef(true);
    useEffect(() => {
        if (isFirstRun.current) {
            isFirstRun.current = false;
            return;
        }
        try {
            window.localStorage.setItem(key, JSON.stringify(storedValue));
        } catch (error) {
            reportStorageError(key, error);
        }
    }, [key, storedValue]);

    const setValue = useCallback((value: T | ((val: T) => T)) => {
        setStoredValue(prev => (value instanceof Function ? value(prev) : value));
    }, []);

    return [storedValue, setValue] as const;
}
