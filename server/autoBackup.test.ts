import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { backupFileName, backupsToPrune, backupTime, createBackupService, resolveFolder } from './autoBackup';
import { openDatabase } from './db/schema';
import { applyBatch, getRev, importAll, readSnapshot } from './db/store';
import { importFromBackup, parseBackup } from '../src/utils/backup';
import { DEFAULT_TRADE_RULES } from '../src/types/strategy';
import type { Transaction } from '../src/types';

const trade: Transaction = { id: 't1', date: '2026-03-02', type: 'BUY', market: 'TW', ticker: '1111', price: 10, quantity: 1000, fee: 14, tax: 0, exchangeRate: 1, note: '', createdAt: 1 };

let dir: string, db: DatabaseSync, clock: Date;
const service = () => createBackupService(() => db, () => clock);
const configure = (patch: object = {}) => applyBatch(db, { baseRev: getRev(db), settings: { auto_backup: { enabled: true, folder: path.join(dir, 'b'), everyHours: 24, keep: 3, ...patch } } });
const files = () => fs.readdirSync(path.join(dir, 'b')).sort();

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sduck-backup-'));
    db = openDatabase(':memory:');
    clock = new Date(2026, 4, 1, 9, 0, 0);
    applyBatch(db, { baseRev: getRev(db), trades: { upsert: [trade] } });
});
afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('backup files', () => {
    it('names files by local time and reads the time back', () => {
        expect(backupFileName(clock)).toBe('sduck-20260501-090000.json');
        expect(backupTime('sduck-20260501-090000.json')).toBe(clock.getTime());
        for (const other of ['sduck_backup_2026-05-01.json', 'sduck-20261301-090000.json', '../sduck-20260501-090000.json', 'sduck-20260501-090000.json.tmp']) expect(backupTime(other)).toBeNull();
    });

    it('keeps the newest ones and the last of each month', () => {
        const names = ['sduck-20260301-090000.json', 'sduck-20260331-090000.json', 'sduck-20260401-090000.json', 'sduck-20260429-090000.json', 'sduck-20260430-090000.json', 'sduck-20260501-090000.json', 'photo.jpg'];
        expect(backupsToPrune(names, 2)).toEqual(['sduck-20260429-090000.json', 'sduck-20260401-090000.json', 'sduck-20260301-090000.json']);
    });

    it('takes absolute and home paths only', () => {
        expect(resolveFolder('~/Backups')).toBe(path.join(os.homedir(), 'Backups'));
        expect(() => resolveFolder('Backups')).toThrow('完整路徑');
    });
});

describe('schedule', () => {
    it('backs up when due, not before, and restores to the same data', async () => {
        configure({});
        applyBatch(db, { baseRev: getRev(db), settings: { trade_rules: { ...DEFAULT_TRADE_RULES, revengeDays: 9 } } });
        const s = service();
        expect(await s.tick()).toBe(true);
        clock = new Date(2026, 4, 1, 20, 0, 0);
        expect(await s.tick()).toBe(false);
        clock = new Date(2026, 4, 2, 9, 0, 0);
        expect(await s.tick()).toBe(true);
        expect(files()).toEqual(['sduck-20260501-090000.json', 'sduck-20260502-090000.json']);

        const parsed = parseBackup(JSON.parse(await s.read('sduck-20260502-090000.json')));
        if (parsed.kind !== 'v2') throw new Error('format');
        const other = openDatabase(':memory:');
        importAll(other, importFromBackup(parsed.data));
        const restored = readSnapshot(other);
        expect(restored.trades).toEqual(readSnapshot(db).trades);
        expect(restored.settings.trade_rules?.revengeDays).toBe(9);
        // The folder belongs to one machine
        expect(restored.settings.auto_backup).toBeUndefined();
        other.close();
    });

    it('only deletes its own files', async () => {
        configure({ keep: 1 });
        fs.mkdirSync(path.join(dir, 'b'));
        fs.writeFileSync(path.join(dir, 'b', 'mine.json'), '{}');
        const s = service();
        for (const day of [1, 2, 3]) { clock = new Date(2026, 4, day, 9, 0, 0); await s.run(); }
        expect(files()).toEqual(['mine.json', 'sduck-20260503-090000.json']);
    });

    it('does nothing when off, and never lets an empty database push backups out', async () => {
        configure({ enabled: false });
        expect(await service().tick()).toBe(false);
        db = openDatabase(':memory:');
        configure();
        expect(await service().tick()).toBe(false);
        await expect(service().run()).rejects.toThrow('空的');
    });

    it('reports a folder it cannot reach and recovers', async () => {
        configure({ folder: path.join(dir, 'missing', 'b') });
        const s = service();
        await expect(s.tick()).rejects.toThrow('找不到這個資料夾');
        expect((await s.status()).error).toContain('找不到這個資料夾');
        fs.mkdirSync(path.join(dir, 'missing'));
        expect(await s.tick()).toBe(true);
        const status = await s.status();
        expect(status.error).toBeNull();
        expect(status.files).toHaveLength(1);
        expect(status.nextAt).toBe(clock.getTime() + 24 * 3600_000);
    });

    it('reads nothing but backup files', async () => {
        configure();
        await expect(service().read('../../etc/hosts')).rejects.toThrow('不是備份檔');
    });
});
