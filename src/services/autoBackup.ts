import type { BackupFile, BackupStatus } from '../types/data';

// Scheduled backups run in the gateway (server/autoBackup.ts); this only asks.

async function call<T>(path: string, method: 'GET' | 'POST' = 'GET'): Promise<T> {
    const response = await fetch(`/api/data/backup${path}`, { method });
    const body = await response.json().catch(() => null) as (T & { error?: string }) | null;
    if (!response.ok || !body) throw new Error(body?.error ?? `HTTP ${response.status}`);
    return body;
}

export const backupStatus = () => call<BackupStatus>('');
export const runBackup = () => call<BackupFile>('/run', 'POST');
export const readBackupFile = (name: string) => call<unknown>(`/file?name=${encodeURIComponent(name)}`);
/** Opens a folder dialog on this machine; null when cancelled. */
export const chooseBackupFolder = async () => (await call<{ folder: string | null }>('/choose', 'POST')).folder;
