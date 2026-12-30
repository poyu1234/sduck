// ------------------------------------------------------------
// Scheduled backups to a folder the user picked (setting `auto_backup`).
//
// Runs inside the gateway (npm run dev / npm start). What is due is read
// from the folder itself — the newest backup's file name — so a restart or a
// day with the app closed is caught up, and nothing else has to remember.
// Files are the same JSON the 完整備份 button makes, so 匯入備份 restores them.
//
// Only files named like ours are ever read, listed or deleted.
// ------------------------------------------------------------

import type { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readSetting, readSnapshot, ValidationError } from './db/store';
import { backupFromSnapshot, parseBackup, type BackupV2 } from '../src/utils/backup';
import type { AutoBackupSettings, BackupFile, BackupStatus } from '../src/types/data';

const FILE_PATTERN = /^sduck-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.json$/;
const HOUR = 3600_000;
/** How often the schedule is looked at; a due backup is at most this late */
const TICK_MS = 5 * 60_000;
const FIRST_TICK_MS = 20_000;
/** On top of the newest ones, the last backup of each of these many months stays */
const KEEP_MONTHS = 12;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

export const backupFileName = (d: Date): string =>
    `sduck-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.json`;

/** Local time in a backup's name, ms; null for any other file. */
export function backupTime(name: string): number | null {
    const m = FILE_PATTERN.exec(name);
    if (!m) return null;
    const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
    const at = new Date(y, mo - 1, d, h, mi, s);
    return at.getMonth() === mo - 1 && at.getDate() === d ? at.getTime() : null;
}

/** An absolute path from what the user typed (`~` allowed). */
export function resolveFolder(folder: string): string {
    const trimmed = folder.trim();
    const full = trimmed === '~' || trimmed.startsWith('~/') ? path.join(os.homedir(), trimmed.slice(1)) : trimmed;
    if (!path.isAbsolute(full)) throw new ValidationError('請填寫完整路徑（以 / 或 ~ 開頭）');
    return path.normalize(full);
}

/** Backups to delete: beyond the newest `keep`, except the last one of each recent month. */
export function backupsToPrune(names: string[], keep: number): string[] {
    const ours = names.filter(n => backupTime(n) !== null).sort().reverse();
    const kept = new Set(ours.slice(0, Math.max(1, keep)));
    const months = new Set<string>();
    for (const n of ours) {
        const month = n.slice(6, 12);
        if (months.has(month)) continue;
        if (months.size >= KEEP_MONTHS) break;
        months.add(month);
        kept.add(n);
    }
    return ours.filter(n => !kept.has(n));
}

/** A new database has nothing worth a backup, and must not push good ones out. */
const isWorthKeeping = (b: BackupV2) =>
    b.transactions.length + b.dailyNotes.length + (b.ledger?.entries.length ?? 0) + (b.ledger?.accounts.length ?? 0) > 0;

const readable = (error: unknown): string => {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'EACCES' || code === 'EPERM') return '沒有寫入這個資料夾的權限（macOS 可到「系統設定 → 隱私權與安全性 → 檔案與檔案夾」允許執行 Sduck 的終端機）';
    if (code === 'ENOENT') return '找不到這個資料夾（外接硬碟沒接上，或資料夾被移走了）';
    if (code === 'ENOTDIR') return '這個路徑不是資料夾';
    if (code === 'ENOSPC') return '磁碟空間不足';
    return error instanceof Error ? error.message : String(error);
};

export interface BackupService {
    status(): Promise<BackupStatus>;
    run(reason?: 'manual' | 'schedule'): Promise<BackupFile>;
    read(name: string): Promise<string>;
    /** Runs a scheduled backup if one is due; true when it did */
    tick(): Promise<boolean>;
    chooseFolder(): Promise<string | null>;
    start(): void;
    stop(): void;
}

export function createBackupService(getDb: () => DatabaseSync, now: () => Date = () => new Date()): BackupService {
    let lastError: { at: number; message: string } | null = null;
    let timers: NodeJS.Timeout[] = [];
    // One at a time: a click during a scheduled run waits for it
    let queue: Promise<unknown> = Promise.resolve();

    const settings = (): AutoBackupSettings => readSetting(getDb(), 'auto_backup');
    const folderOf = (s: AutoBackupSettings) => {
        if (!s.folder.trim()) throw new ValidationError('還沒有指定備份資料夾');
        return resolveFolder(s.folder);
    };

    const list = async (folder: string): Promise<BackupFile[]> => {
        const names = (await fs.readdir(folder)).filter(n => backupTime(n) !== null).sort().reverse();
        return Promise.all(names.map(async name => ({ name, at: backupTime(name)!, bytes: (await fs.stat(path.join(folder, name))).size })));
    };

    const write = async (reason: 'manual' | 'schedule'): Promise<BackupFile | null> => {
        const s = settings();
        const folder = folderOf(s);
        const stamp = now();
        const backup = backupFromSnapshot(readSnapshot(getDb()), stamp);
        if (!isWorthKeeping(backup)) {
            if (reason === 'schedule') return null;
            throw new ValidationError('資料庫是空的，沒有東西可以備份');
        }
        // Only the last level is created: a missing parent usually means a drive that isn't connected
        await fs.mkdir(folder).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
        const name = backupFileName(stamp);
        const temp = path.join(folder, `.${name}.tmp`);
        try {
            await fs.writeFile(temp, JSON.stringify(backup), { mode: 0o600 });
            // Read it back before trusting it: a full or flaky disk fails here, not on restore day
            const check = parseBackup(JSON.parse(await fs.readFile(temp, 'utf8')));
            if (check.kind !== 'v2' || check.data.transactions.length !== backup.transactions.length
                || check.data.ledger?.entries.length !== backup.ledger?.entries.length) throw new Error('備份檔寫入後內容不完整');
            await fs.rename(temp, path.join(folder, name));
        } catch (error) {
            await fs.rm(temp, { force: true }).catch(() => {});
            throw error;
        }
        const files = await list(folder);
        for (const old of backupsToPrune(files.map(f => f.name), s.keep)) await fs.rm(path.join(folder, old), { force: true });
        return files.find(f => f.name === name) ?? { name, at: stamp.getTime(), bytes: 0 };
    };

    const attempt = <T>(job: () => Promise<T>): Promise<T> => {
        const result = queue.then(job).then(
            value => { lastError = null; return value; },
            error => {
                const message = readable(error);
                lastError = { at: now().getTime(), message };
                throw new ValidationError(message);
            },
        );
        queue = result.catch(() => {});
        return result;
    };

    const service: BackupService = {
        async status() {
            const s = settings();
            const base = { supportsPicker: process.platform === 'darwin', error: lastError?.message ?? null };
            if (!s.folder.trim()) return { ...base, resolvedFolder: '', files: [], nextAt: null };
            try {
                const resolvedFolder = folderOf(s);
                const files = await list(resolvedFolder).catch(error => {
                    // Not created yet: the first backup makes it
                    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !lastError) return [];
                    throw error;
                });
                const nextAt = s.enabled ? Math.max((files[0]?.at ?? 0) + s.everyHours * HOUR, now().getTime()) : null;
                return { ...base, resolvedFolder, files, nextAt };
            } catch (error) {
                return { ...base, error: lastError?.message ?? readable(error), resolvedFolder: '', files: [], nextAt: null };
            }
        },
        run: (reason = 'manual') => attempt(() => write(reason)) as Promise<BackupFile>,
        async read(name) {
            if (backupTime(name) === null) throw new ValidationError('不是備份檔');
            return fs.readFile(path.join(folderOf(settings()), name), 'utf8');
        },
        async tick() {
            const s = settings();
            if (!s.enabled || !s.folder.trim()) return false;
            return attempt(async () => {
                const files = await list(folderOf(s)).catch(error => {
                    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
                    throw error;
                });
                // A minute of slack, so a daily backup doesn't slide later every day by one tick
                if (files[0] && now().getTime() - files[0].at < s.everyHours * HOUR - 60_000) return false;
                return await write('schedule') !== null;
            });
        },
        chooseFolder: () => new Promise((resolve, reject) => {
            if (process.platform !== 'darwin') { reject(new ValidationError('這個系統沒有選擇視窗，請直接輸入路徑')); return; }
            execFile('/usr/bin/osascript', ['-e', 'POSIX path of (choose folder with prompt "選擇 Sduck 的備份資料夾")'], { timeout: 300_000 }, (error, stdout) => {
                // Cancelling the dialog is an error to osascript (-128)
                if (error) { if (/-128/.test(error.message)) resolve(null); else reject(new ValidationError('無法開啟選擇視窗，請直接輸入路徑')); return; }
                resolve(stdout.trim().replace(/(.)\/$/, '$1') || null);
            });
        }),
        start() {
            service.stop();
            const run = () => { service.tick().then(done => { if (done) console.log('[backup] saved a scheduled backup'); }).catch(error => console.warn(`[backup] ${(error as Error).message}`)); };
            timers = [setTimeout(run, FIRST_TICK_MS), setInterval(run, TICK_MS)];
            timers.forEach(t => t.unref());
        },
        stop() {
            timers.forEach(clearTimeout);
            timers = [];
        },
    };
    return service;
}
