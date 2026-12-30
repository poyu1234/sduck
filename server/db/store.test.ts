import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, migrate, openDatabase } from './schema';
import { applyBatch, getRev, importAll, isEmpty, readSetting, readSnapshot, resetData, ValidationError } from './store';
import type { Transaction } from '../../src/types';

const trade = (id: string, over: Partial<Transaction> = {}): Transaction => ({
    id, date: '2026-01-02', type: 'BUY', market: 'US', ticker: 'AAPL', price: 200, quantity: 10,
    fee: 1, tax: 0, exchangeRate: 32, note: '', createdAt: 1, cashApplied: false, ...over,
});

describe('SQLite store', () => {
    it('starts empty and migrated', () => {
        const db = openDatabase(':memory:');
        expect(isEmpty(db)).toBe(true);
        expect(readSnapshot(db)).toEqual({ rev: 0, trades: [], journalNotes: [], chatMessages: [], stockReports: [], splits: [], bonds: [],
            ledgerAccounts: [], ledgerEntries: [], piggyBanks: [], ledgerBudgets: [], ledgerContacts: [], ledgerRecurring: [], theses: [], settings: {} });
    });

    it('round-trips trades, notes and settings and bumps rev', () => {
        const db = openDatabase(':memory:');
        const result = applyBatch(db, {
            baseRev: 0,
            trades: { upsert: [trade('a'), trade('b', { date: '2026-01-01', market: 'TW', ticker: '2330', exchangeRate: 1 })] },
            journalNotes: { upsert: [{ id: 'n1', date: '2026-01-02', content: '觀察', createdAt: 5, updatedAt: 6 }] },
            settings: { cash_twd: 1000, prices: { AAPL: 210 } },
        });
        expect(result.conflict).toBe(false);
        expect(result.rev).toBeGreaterThan(0);

        const snap = readSnapshot(db);
        expect(snap.trades.map(t => t.id)).toEqual(['b', 'a']); // date order
        expect(snap.trades[1]).toEqual(trade('a'));
        expect(snap.journalNotes[0].content).toBe('觀察');
        expect(snap.settings).toEqual({ cash_twd: 1000, prices: { AAPL: 210 } });
        expect(readSetting(db, 'fx_usd')).toBe(32.5); // default
    });

    it('stores chat, AI reports (JSON sources) and typed preferences', () => {
        const db = openDatabase(':memory:');
        const report = { id: 'TW:2330|2026-10-29', text: '### 技術面', sources: [{ title: 't', uri: 'https://x' }], generatedAt: 7 };
        applyBatch(db, {
            baseRev: 0,
            chatMessages: { upsert: [{ id: 'm2', role: 'model', text: '答', ts: 2 }, { id: 'm1', role: 'user', text: '問', ts: 1 }] },
            stockReports: { upsert: [report] },
            settings: { dark_mode: true, color_mode: 'US' },
        });
        const snap = readSnapshot(db);
        expect(snap.chatMessages.map(m => m.id)).toEqual(['m1', 'm2']);
        expect(snap.stockReports).toEqual([report]);
        expect(snap.settings).toEqual({ dark_mode: true, color_mode: 'US' });
        expect(() => applyBatch(db, { baseRev: 0, settings: { color_mode: 'EU' } as never })).toThrow(ValidationError);
        expect(() => applyBatch(db, { baseRev: 0, settings: { advisor_provider: 'gpt' } as never })).toThrow(ValidationError);
        expect(() => applyBatch(db, { baseRev: 0, settings: { dark_mode: 1 } as never })).toThrow(ValidationError);
        expect(() => applyBatch(db, { baseRev: 0, chatMessages: { upsert: [{ id: 'x', role: 'system', text: '', ts: 1 }] } as never })).toThrow(ValidationError);
    });

    it('stores settlement and cashApplied; TW trades never carry a settlement', () => {
        const db = openDatabase(':memory:');
        applyBatch(db, { baseRev: 0, trades: { upsert: [
            trade('f', { settlement: 'FOREIGN', cashApplied: true }),
            trade('t', { market: 'TW', ticker: '2330', exchangeRate: 1, settlement: 'FOREIGN' }),
            trade('old'),
        ] } });
        const byId = Object.fromEntries(readSnapshot(db).trades.map(t => [t.id, t]));
        expect(byId.f).toEqual(trade('f', { settlement: 'FOREIGN', cashApplied: true }));
        expect(byId.t.settlement).toBeUndefined();
        expect('settlement' in byId.old).toBe(false);
        expect(() => applyBatch(db, { baseRev: 0, trades: { upsert: [trade('x', { settlement: 'USD' as never })] } })).toThrow(ValidationError);
    });

    it('stores bond terms (id derived from market:ticker) and accrued interest on trades', () => {
        const db = openDatabase(':memory:');
        const bond = { id: 'ignored', market: 'US', ticker: 'us91282cjl54', name: 'UST 4.5% 2033', couponRate: 0.045, frequency: 2, maturity: '2033-11-15', dayCount: 'ACT/ACT', note: '', createdAt: 1 };
        applyBatch(db, {
            baseRev: 0,
            bonds: { upsert: [bond as never] },
            trades: { upsert: [trade('b', { ticker: 'US91282CJL54', price: 0.985, quantity: 10000, accruedInterest: 100 }), trade('s')] },
        });
        const snap = readSnapshot(db);
        expect(snap.bonds).toEqual([{ ...bond, id: 'US:US91282CJL54', ticker: 'US91282CJL54' }]);
        expect(snap.trades.find(t => t.id === 'b')!.accruedInterest).toBe(100);
        expect('accruedInterest' in snap.trades.find(t => t.id === 's')!).toBe(false);
        expect(() => applyBatch(db, { baseRev: getRev(db), bonds: { upsert: [{ ...bond, frequency: 3 } as never] } })).toThrow(ValidationError);
        expect(() => applyBatch(db, { baseRev: getRev(db), bonds: { upsert: [{ ...bond, couponRate: 4.5 } as never] } })).toThrow(ValidationError);
    });

    it('stores the ledger: accounts, entries with optional fields, budgets, piggy banks, contacts', () => {
        const db = openDatabase(':memory:');
        const account = { id: 'a1', name: '信用卡A', type: 'credit_card', currency: 'TWD', openingBalance: 0, creditLimit: 50000, archived: false, sortOrder: 0, note: '', createdAt: 1 };
        const entry = { id: 'e1', time: '2026-11-09 18:30:00', type: 'expense', accountId: 'a1', amount: 40, fee: 0, currency: 'TWD', category: 'eat', subcategory: 'drink', counterparty: '', note: '', excludeFromBudget: false, importKey: 'icost|x', createdAt: 2 };
        const transfer = { ...entry, id: 'e2', type: 'transfer', toAccountId: 'a2', toAmount: 39, fee: 1, importKey: undefined };
        applyBatch(db, {
            baseRev: 0,
            ledgerAccounts: { upsert: [account as never] },
            ledgerEntries: { upsert: [entry as never, transfer as never] },
            ledgerBudgets: { upsert: [{ id: 'b', category: '', amount: 15000, createdAt: 1 }] },
            piggyBanks: { upsert: [{ id: 'p', name: '日本', target: 30000, currency: 'TWD', archived: false, note: '', createdAt: 1 }] },
            ledgerContacts: { upsert: [{ id: 'c', name: '日本旅行', kind: 'group', members: ['小明', '小華'], archived: false, note: '', createdAt: 1 }] },
        });
        const snap = readSnapshot(db);
        expect(snap.ledgerAccounts).toEqual([account]);
        expect(snap.ledgerEntries.find(e => e.id === 'e1')).toEqual(entry);
        expect(snap.ledgerEntries.find(e => e.id === 'e2')).toMatchObject({ toAccountId: 'a2', toAmount: 39, fee: 1 });
        expect(snap.ledgerContacts[0].members).toEqual(['小明', '小華']);
        expect(() => applyBatch(db, { baseRev: getRev(db), ledgerEntries: { upsert: [{ ...entry, id: 'e3', time: '2026-11-09' } as never] } })).toThrow(ValidationError);
        expect(() => applyBatch(db, { baseRev: getRev(db), ledgerEntries: { upsert: [{ ...entry, id: 'e4', type: 'lend' } as never] } })).toThrow(/counterparty/);
        // the same import key can only exist once
        expect(() => applyBatch(db, { baseRev: getRev(db), ledgerEntries: { upsert: [{ ...entry, id: 'e5' } as never] } })).toThrow();
    });

    it('upgrades a version-2 database without touching existing trades', () => {
        const db = new DatabaseSync(':memory:');
        db.exec(MIGRATIONS[0]); db.exec(MIGRATIONS[1]); db.exec('PRAGMA user_version = 2');
        db.prepare(`INSERT INTO trades (id, date, type, market, ticker, price, quantity, fee, tax, exchange_rate, note, created_at, updated_at)
                    VALUES ('legacy', '2025-01-02', 'BUY', 'US', 'AAPL', 200, 10, 1, 0, 32, '', 1, 1)`).run();
        migrate(db);
        expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(MIGRATIONS.length);
        expect(readSnapshot(db).trades).toEqual([trade('legacy', { date: '2025-01-02' })]);
    });

    it('updates in place and deletes by id', () => {
        const db = openDatabase(':memory:');
        applyBatch(db, { baseRev: 0, trades: { upsert: [trade('a'), trade('b')] } });
        const rev = getRev(db);
        applyBatch(db, { baseRev: rev, trades: { upsert: [trade('a', { quantity: 5 })], delete: ['b'] } });
        expect(readSnapshot(db).trades).toEqual([trade('a', { quantity: 5 })]);
    });

    it('reports a conflict when another writer committed since baseRev', () => {
        const db = openDatabase(':memory:');
        applyBatch(db, { baseRev: 0, trades: { upsert: [trade('a')] } }); // "someone else"
        expect(applyBatch(db, { baseRev: 0, settings: { cash_usd: 5 } }).conflict).toBe(true);
    });

    it('rejects invalid rows and unknown settings atomically', () => {
        const db = openDatabase(':memory:');
        expect(() => applyBatch(db, { baseRev: 0, trades: { upsert: [trade('a'), trade('b', { date: '2026/01/02' })] } }))
            .toThrow(ValidationError);
        expect(() => applyBatch(db, { baseRev: 0, settings: { nope: 1 } as never })).toThrow(ValidationError);
        expect(() => applyBatch(db, { baseRev: 0, settings: { prices: { AAPL: 'x' } } as never })).toThrow(ValidationError);
        expect(isEmpty(db)).toBe(true); // first valid row rolled back too
    });

    it('import replaces rows; reset keeps FX and preferences', () => {
        const db = openDatabase(':memory:');
        applyBatch(db, { baseRev: 0, trades: { upsert: [trade('old')] } });
        importAll(db, { trades: [trade('x')], journalNotes: [], settings: { fx_usd: 31, cash_twd: 9, risk_free: 0.02 } });
        expect(readSnapshot(db).trades.map(t => t.id)).toEqual(['x']);

        resetData(db);
        const snap = readSnapshot(db);
        expect(snap.trades).toEqual([]);
        expect(snap.settings).toEqual({ fx_usd: 31, risk_free: 0.02 });
    });

    it('stores theses with JSON reviews / outcome and the pre-trade warnings of a BUY', () => {
        const db = openDatabase(':memory:');
        const thesis = {
            id: 't1', market: 'TW' as const, ticker: '1234', kind: 'dividend' as const, status: 'active' as const,
            statement: '配息穩定成長', invalidation: '連兩年減配', targetWeight: 0.1, reviewEveryDays: 90,
            nextReview: '2026-04-01', openedAt: '2026-01-02',
            reviews: [{ date: '2026-01-05', verdict: 'OK' as const, note: '' }], createdAt: 1,
        };
        applyBatch(db, { baseRev: 0, theses: { upsert: [thesis] }, trades: { upsert: [trade('a', { preTrade: { warnings: ['no_thesis', 'no_thesis'] } })] } });
        const snap = readSnapshot(db);
        expect(snap.theses).toEqual([thesis]);
        expect(snap.trades[0].preTrade).toEqual({ warnings: ['no_thesis'] });

        // Closing drops the next review and needs closedAt
        expect(() => applyBatch(db, { baseRev: getRev(db), theses: { upsert: [{ ...thesis, status: 'closed' }] } })).toThrow(ValidationError);
        const outcome = { realizedPLTWD: 100, dividendsTWD: 5, returnPct: 0.1, holdingDays: 30, xirr: null, mae: null, mfe: null, lessons: '太早賣' };
        applyBatch(db, { baseRev: getRev(db), theses: { upsert: [{ ...thesis, status: 'closed', closedAt: '2026-02-01', outcome }] } });
        const closed = readSnapshot(db).theses[0];
        expect(closed.nextReview).toBeUndefined();
        expect(closed.outcome).toEqual(outcome);

        expect(() => applyBatch(db, { baseRev: getRev(db), theses: { upsert: [{ ...thesis, invalidation: ' ' }] } })).toThrow(ValidationError);
        expect(() => applyBatch(db, { baseRev: getRev(db), trades: { upsert: [trade('b', { preTrade: { warnings: ['nope'] } } as never)] } })).toThrow(ValidationError);
    });

    it('validates the trade rules and the browser snapshots', () => {
        const db = openDatabase(':memory:');
        const rules = { maxPositionWeight: 0.2, maxBroadEtfWeight: 0.6, broadEtfs: ['TW:0050', 'US:VTI'], maxSectorWeight: 0.4, requireThesis: false, revengeDays: 3, maxRiskPerTrade: 0.02 };
        applyBatch(db, { baseRev: 0, settings: { trade_rules: rules } });
        expect(readSetting(db, 'trade_rules')).toEqual(rules);
        expect(() => applyBatch(db, { baseRev: getRev(db), settings: { trade_rules: { ...rules, maxPositionWeight: 15 } } })).toThrow(ValidationError);
        expect(() => applyBatch(db, { baseRev: getRev(db), settings: { trade_rules: { ...rules, broadEtfs: ['0050'] } } })).toThrow(ValidationError);
        // rules saved before the broad-ETF fields existed are still valid
        const { maxBroadEtfWeight: _w, broadEtfs: _l, ...older } = rules;
        applyBatch(db, { baseRev: getRev(db), settings: { trade_rules: older as typeof rules } });
        applyBatch(db, { baseRev: getRev(db), settings: {
            holding_health: { 'TW:1234': { state: 'WARN', findings: [{ trigger: 'T2', level: 'WARN', message: '配息率 105%' }], asOf: '2026-01-02' } },
            market_regime: { TW: { symbol: '^TWII', state: 'bull', ceiling: 1, close: 100, ma50: 95, ma200: 90, slope200: 0.01, drawdown: -0.02, vol20: 0.15, date: '2026-01-02', asOf: '2026-01-02' } },
        } });
        expect(() => applyBatch(db, { baseRev: getRev(db), settings: { market_regime: { XX: {} } } as never })).toThrow(ValidationError);
    });
});
