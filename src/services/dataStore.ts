// ------------------------------------------------------------
// Client side of the SQLite user-data store (served at /api/data/* by the
// local server, see server/dataApi.ts).
//
// The whole store is loaded once into memory; components read it through
// useCollection / useSetting (useSyncExternalStore). Updates apply locally
// at once and are sent as row-level changes through a serial write queue.
// Other writers (the MCP server, another tab) are picked up by polling
// the store's revision: every committed change from any process bumps it.
// Every browser on this machine talks to the same database, so they all
// show the same data — preferences, chat and AI reports included.
// ------------------------------------------------------------

import { useCallback, useSyncExternalStore } from 'react';
import {
    SETTING_DEFAULTS,
    type CollectionName, type Collections, type DataBatch, type DataBatchResult,
    type DataImport, type DataSnapshot, type SettingKey, type StoredSettings,
} from '../types/data';
import { diffById } from '../utils/diff';
import { importFromLocalStorage } from '../utils/backup';
import { notify } from '../utils/notify';

export type StoreStatus = 'loading' | 'ready' | 'error';

interface StoreState {
    status: StoreStatus;
    error: string | null;
    data: Omit<DataSnapshot, 'rev'>;
}

const MIGRATED_FLAG = 'sduck_sqlite_imported';
const POLL_MS = 10_000;

let state: StoreState = {
    status: 'loading',
    error: null,
    data: { trades: [], journalNotes: [], chatMessages: [], stockReports: [], splits: [], bonds: [],
        ledgerAccounts: [], ledgerEntries: [], piggyBanks: [], ledgerBudgets: [], ledgerContacts: [], ledgerRecurring: [], theses: [], settings: {} },
};
/** rev of the data we hold; a different server rev means someone else wrote */
let knownRev = -1;
let pendingWrites = 0;
let reloadAfterWrites = false;
let writeQueue: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function setState(next: Partial<StoreState>) {
    state = { ...state, ...next };
    listeners.forEach(l => l());
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

async function request<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(`/api/data/${path}`, body === undefined ? undefined : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const json = await response.json().catch(() => null);
    if (!response.ok) throw new Error((json as { error?: string } | null)?.error ?? `HTTP ${response.status}`);
    return json as T;
}

function applySnapshot(snapshot: DataSnapshot) {
    knownRev = snapshot.rev;
    const { rev: _rev, ...data } = snapshot;
    setState({ status: 'ready', error: null, data });
}

/** Current store contents (for backups and the error screen). */
export const getStoreData = () => state.data;

export async function fetchSnapshot(): Promise<DataSnapshot & { empty: boolean }> {
    const { empty, ...snapshot } = await request<DataSnapshot & { empty: boolean }>('snapshot');
    return { ...snapshot, empty };
}

/**
 * Initial load. The first time this browser meets an empty database, its
 * old localStorage data is imported (and left in place as a fallback copy).
 */
export async function loadStore(): Promise<void> {
    setState({ status: 'loading', error: null });
    try {
        let snapshot = await fetchSnapshot();
        let imported: DataImport | null = null;
        if (snapshot.empty && localStorage.getItem(MIGRATED_FLAG) === null) {
            imported = importFromLocalStorage(localStorage);
            if (imported) {
                await request('import', imported);
                snapshot = await fetchSnapshot();
            }
            localStorage.setItem(MIGRATED_FLAG, String(Date.now()));
        }
        applySnapshot(snapshot);
        if (!imported) offerLeftoverMerge(snapshot);
        if (imported) {
            notify(`已將瀏覽器內的資料搬到本機資料庫（${imported.trades.length} 筆交易、${imported.journalNotes.length} 則日誌）`, {
                kind: 'success',
                details: ['資料庫檔案：data/sduck.db', '瀏覽器裡的舊資料保留不動，可作為備份'],
                duration: 10000,
            });
        }
    } catch (error) {
        console.error('[data] load failed', error);
        setState({ status: 'error', error: error instanceof Error ? error.message : String(error) });
    }
}

/**
 * Another browser got here first and the database already has data. If
 * this browser still holds old localStorage rows the database lacks (it
 * was used separately before the move to SQLite), offer to add them.
 * Append-only by id: nothing in the database is overwritten.
 */
function offerLeftoverMerge(snapshot: DataSnapshot) {
    if (localStorage.getItem(MIGRATED_FLAG) !== null) return;
    const local = importFromLocalStorage(localStorage);
    const markDone = () => localStorage.setItem(MIGRATED_FLAG, String(Date.now()));
    const known = (rows: { id: string }[]) => new Set(rows.map(r => r.id));
    const tradeIds = known(snapshot.trades);
    const noteIds = known(snapshot.journalNotes);
    const trades = local?.trades.filter(t => !tradeIds.has(t.id)) ?? [];
    const notes = local?.journalNotes.filter(n => !noteIds.has(n.id)) ?? [];
    if (trades.length === 0 && notes.length === 0) {
        markDone();
        return;
    }
    notify(`這個瀏覽器還有 ${trades.length} 筆交易、${notes.length} 則日誌不在本機資料庫裡`, {
        kind: 'warning',
        details: ['來自改用資料庫之前、只存在這個瀏覽器的舊資料', '合併只會新增缺少的紀錄，不會覆蓋資料庫現有內容', '關閉這則通知表示不合併'],
        duration: 0,
        action: {
            label: '合併',
            onClick: () => {
                if (trades.length > 0) updateCollection('trades', prev => [...prev, ...trades]);
                if (notes.length > 0) updateCollection('journalNotes', prev => [...prev, ...notes]);
                markDone();
                notify(`已合併 ${trades.length} 筆交易、${notes.length} 則日誌`, { kind: 'success' });
            },
        },
        onClose: markDone,
    });
}

async function reload({ announce }: { announce: boolean }) {
    try {
        applySnapshot(await fetchSnapshot());
        if (announce) notify('資料已更新（來自其他視窗或 Claude）', { kind: 'info' });
    } catch (error) {
        console.warn('[data] reload failed', error);
    }
}

/** Resolves once every change made so far has reached the database. */
export const flushWrites = (): Promise<void> => writeQueue;

function enqueueWrite(batch: Omit<DataBatch, 'baseRev'>) {
    pendingWrites++;
    writeQueue = writeQueue
        .then(async () => {
            const result = await request<DataBatchResult>('batch', { ...batch, baseRev: knownRev });
            if (result.conflict) reloadAfterWrites = true;
            else knownRev = result.rev;
        })
        .catch(error => {
            console.error('[data] write failed', error);
            notify('寫入本機資料庫失敗，畫面已還原為資料庫內容', {
                kind: 'error',
                details: [error instanceof Error ? error.message : String(error), '請確認 npm run dev 仍在執行'],
                duration: 0,
            });
            reloadAfterWrites = true;
        })
        .finally(() => {
            pendingWrites--;
            if (pendingWrites === 0 && reloadAfterWrites) {
                reloadAfterWrites = false;
                reload({ announce: false });
            }
        });
}

/** Watch for changes made outside this tab; returns a stop function. */
export function startSync(): () => void {
    let busy = false;
    const check = async () => {
        if (busy || state.status !== 'ready' || pendingWrites > 0 || document.visibilityState !== 'visible') return;
        busy = true;
        try {
            const { rev } = await request<{ rev: number }>('rev');
            if (rev !== knownRev && pendingWrites === 0) await reload({ announce: true });
        } catch {
            // dev server restarting; try again next tick
        } finally {
            busy = false;
        }
    };
    const timer = setInterval(check, POLL_MS);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
        clearInterval(timer);
        window.removeEventListener('focus', check);
        document.removeEventListener('visibilitychange', check);
    };
}

type Updater<T> = T | ((prev: T) => T);
const resolve = <T,>(value: Updater<T>, prev: T): T => (value instanceof Function ? value(prev) : value);

export function updateCollection<K extends CollectionName>(name: K, value: Updater<Collections[K][]>) {
    const prev = state.data[name] as Collections[K][];
    const next = resolve(value, prev);
    if (next === prev) return;
    const changes = diffById(prev, next);
    setState({ data: { ...state.data, [name]: next } });
    if (changes.upsert.length > 0 || changes.delete.length > 0) enqueueWrite({ [name]: changes });
}

export function updateSetting<K extends SettingKey>(key: K, value: Updater<StoredSettings[K]>) {
    const prev = (state.data.settings[key] ?? SETTING_DEFAULTS[key]) as StoredSettings[K];
    const next = resolve(value, prev);
    if (Object.is(next, prev)) return;
    setState({ data: { ...state.data, settings: { ...state.data.settings, [key]: next } } });
    enqueueWrite({ settings: { [key]: next } });
}

/** Replace everything (backup restore), then reload. */
export async function importStore(data: DataImport): Promise<void> {
    await writeQueue;
    await request('import', data);
    await reload({ announce: false });
}

export async function resetStore(): Promise<void> {
    await writeQueue;
    await request('reset', {});
    await reload({ announce: false });
}

// ---------------- hooks ----------------

/** Store contents read outside React (e.g. the AI report cache). */
export function readCollection<K extends CollectionName>(name: K): Collections[K][] {
    return state.data[name] as Collections[K][];
}

export function useStoreStatus(): { status: StoreStatus; error: string | null } {
    const status = useSyncExternalStore(subscribe, () => state.status);
    const error = useSyncExternalStore(subscribe, () => state.error);
    return { status, error };
}

export function useCollection<K extends CollectionName>(name: K) {
    const items = useSyncExternalStore(subscribe, () => state.data[name]) as Collections[K][];
    const set = useCallback((value: Updater<Collections[K][]>) => updateCollection(name, value), [name]);
    return [items, set] as const;
}

export function useSetting<K extends SettingKey>(key: K) {
    const value = useSyncExternalStore(subscribe, () => (state.data.settings[key] ?? SETTING_DEFAULTS[key]) as StoredSettings[K]);
    const set = useCallback((next: Updater<StoredSettings[K]>) => updateSetting(key, next), [key]);
    return [value, set] as const;
}
