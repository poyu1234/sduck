import { describe, it, expect } from 'vitest';
import { backupFromSnapshot, buildBackup, importFromBackup, importFromLocalStorage, parseBackup, readBackupFromStorage } from './backup';
import type { Transaction } from '../types';

const tx: Transaction = {
    id: 'a', date: '2026-01-02', type: 'BUY', market: 'TW', ticker: '2330',
    price: 1000, quantity: 10, fee: 20, tax: 0, exchangeRate: 1, note: '', createdAt: 1,
};

describe('backup v2', () => {
    it('round-trips everything through build → JSON → parse', () => {
        const backup = buildBackup({
            transactions: [tx],
            dailyNotes: [{ id: 'n', date: '2026-01-02', content: 'hi', createdAt: 1, updatedAt: 1 }],
            cash: { TWD: 100, USD: 5, JPY: 0 },
            fx: { USD: 31.5, JPY: 0.21 },
            prices: { '2330': 1100 },
            settings: { darkMode: true, colorMode: 'TW', riskFree: 0.015 },
        }, new Date('2026-01-03T00:00:00Z'));

        const parsed = parseBackup(JSON.parse(JSON.stringify(backup)));
        expect(parsed.kind).toBe('v2');
        if (parsed.kind !== 'v2') return;
        expect(parsed.data).toEqual(backup);
    });

    it('accepts a legacy bare transactions array', () => {
        expect(parseBackup([tx])).toEqual({ kind: 'legacy', transactions: [tx] });
    });

    it('rejects malformed files with a readable message', () => {
        expect(() => parseBackup('nope')).toThrow('不是有效的備份檔');
        expect(() => parseBackup({ version: 3 })).toThrow('不支援的備份版本');
        expect(() => parseBackup({ version: 2, transactions: [{ id: 1 }] })).toThrow('交易資料格式錯誤');
        expect(() => parseBackup([{ foo: 1 }])).toThrow('舊版備份格式錯誤');
    });

    it('fills defaults for missing optional sections and drops bad prices', () => {
        const parsed = parseBackup({ version: 2, transactions: [], prices: { A: 1, B: 'x' } });
        if (parsed.kind !== 'v2') throw new Error('expected v2');
        expect(parsed.data.cash).toEqual({ TWD: 0, USD: 0, JPY: 0 });
        expect(parsed.data.prices).toEqual({ A: 1 });
        expect(parsed.data.dailyNotes).toEqual([]);
    });

    it('reads a backup from storage, tolerating corrupted entries', () => {
        const store: Record<string, string> = {
            sduck_transactions: JSON.stringify([tx]),
            sduck_daily_notes: '{corrupt',
            sduck_cash_usd: '12',
        };
        const backup = readBackupFromStorage({ getItem: k => store[k] ?? null });
        expect(backup.transactions).toEqual([tx]);
        expect(backup.dailyNotes).toEqual([]);
        expect(backup.cash).toEqual({ TWD: 0, USD: 12, JPY: 0 });
    });

    it('converts between a backup and the SQLite store without loss', () => {
        const backup = buildBackup({
            transactions: [tx],
            dailyNotes: [],
            cash: { TWD: 100, USD: 5, JPY: 7 },
            fx: { USD: 31.5, JPY: 0.21 },
            prices: { '2330': 1100 },
            settings: { darkMode: false, colorMode: 'US', riskFree: 0.02 },
        }, new Date('2026-01-03T00:00:00Z'));
        const data = importFromBackup(backup);
        expect(data.settings).toEqual({ cash_twd: 100, cash_usd: 5, cash_jpy: 7, fx_usd: 31.5, fx_jpy: 0.21, prices: { '2330': 1100 }, risk_free: 0.02, dark_mode: false, color_mode: 'US' });
        const back = backupFromSnapshot(data, new Date('2026-01-03T00:00:00Z'));
        expect(back).toEqual(backup);
    });

    it('imports the old localStorage layout, or nothing when there is none', () => {
        expect(importFromLocalStorage({ getItem: () => null })).toBeNull();
        const store: Record<string, string> = {
            sduck_transactions: JSON.stringify([tx]),
            sduck_manual_cash: JSON.stringify({ TWD: 1000, USD: 10 }),
            sduck_fx_rate: '30',
            sduck_prev_close: JSON.stringify({ '2330': 990 }),
            sduck_last_refresh: '123',
            sduck_theme: 'true',
            sduck_chat: JSON.stringify([{ role: 'user', text: '你好', ts: 5 }, { role: 'bad' }]),
            sduck_stock_reports: JSON.stringify({ 'TW:2330|2026-01-02': { text: '報告', sources: [], generatedAt: 9 } }),
        };
        const data = importFromLocalStorage({ getItem: k => store[k] ?? null })!;
        expect(data.trades).toEqual([tx]);
        expect(data.settings.cash_twd).toBe(1300); // legacy cash folded into TWD
        expect(data.settings.prev_close).toEqual({ '2330': 990 });
        expect(data.settings.last_refresh).toBe(123);
        expect(data.settings.dark_mode).toBe(true);
        expect(data.chatMessages).toEqual([{ id: 'legacy-5-0', role: 'user', text: '你好', ts: 5 }]);
        expect(data.stockReports).toEqual([{ id: 'TW:2330|2026-01-02', text: '報告', sources: [], generatedAt: 9 }]);
    });
});
