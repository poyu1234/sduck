import { describe, it, expect } from 'vitest';
import { openDatabase } from '../db/schema';
import { applyBatch, readSnapshot, ValidationError } from '../db/store';
import { addSplit, listSplits, addTrades, deleteTrade, listBonds, listHoldings, listTrades, portfolioSummary, querySql, realizedPL, saveBond, saveNote, setCash, updateTrade } from './tools';

const TODAY = '2026-10-29';

function seeded() {
    const db = openDatabase(':memory:');
    applyBatch(db, { baseRev: 0, settings: { fx_usd: 32, prices: { AAPL: 250, '2330': 1100 } } });
    addTrades(db, [
        { date: '2026-01-05', type: 'BUY', market: 'US', ticker: 'aapl', price: 200, quantity: 10, exchangeRate: 30 },
        { date: '2026-02-01', type: 'BUY', market: 'TW', ticker: '2330', price: 1000, quantity: 100, fee: 100 },
    ], TODAY);
    return db;
}

describe('MCP tools', () => {
    it('adds trades with normalized tickers and reports holdings in TWD', () => {
        const db = seeded();
        const holdings = listHoldings(db).holdings;
        expect(holdings.map(h => h.ticker)).toEqual(['2330', 'AAPL']); // by TWD value
        const aapl = holdings.find(h => h.ticker === 'AAPL')!;
        expect(aapl.marketValueTWD).toBe(250 * 10 * 32);
        expect(aapl.costTWD).toBe(200 * 10 * 30);
        expect(aapl.fxPartTWD).toBe(200 * 10 * (32 - 30));
        expect(portfolioSummary(db).holdingsCount).toBe(2);
    });

    it('requires a trade-date FX rate for older foreign trades, defaults recent ones', () => {
        const db = seeded();
        expect(() => addTrades(db, [{ date: '2026-03-01', type: 'BUY', market: 'US', ticker: 'MSFT', price: 400, quantity: 1 }], TODAY))
            .toThrow(/exchangeRate is required/);
        expect(() => addTrades(db, [{ date: '2026-03-01', type: 'BUY', market: 'US', ticker: 'MSFT', price: 400, quantity: 1, exchangeRate: 1 }], TODAY))
            .toThrow(/not a plausible/);
        const { added } = addTrades(db, [{ date: '2026-10-28', type: 'BUY', market: 'US', ticker: 'MSFT', price: 400, quantity: 1 }], TODAY);
        expect(added[0].exchangeRate).toBe(32);
    });

    it('rejects oversells on add, update and delete', () => {
        const db = seeded();
        expect(() => addTrades(db, [{ date: '2026-03-01', type: 'SELL', market: 'TW', ticker: '2330', price: 1200, quantity: 101 }], TODAY))
            .toThrow(ValidationError);
        const { added } = addTrades(db, [{ date: '2026-03-01', type: 'SELL', market: 'TW', ticker: '2330', price: 1200, quantity: 40 }], TODAY);
        const buy = listTrades(db, { ticker: '2330', type: 'BUY' }).trades[0];
        expect(() => updateTrade(db, buy.id, { quantity: 10 }, TODAY)).toThrow(/2330/);
        expect(() => deleteTrade(db, buy.id)).toThrow(/2330/);
        expect(deleteTrade(db, added[0].id).deleted.id).toBe(added[0].id);
    });

    it('rejects trades already recorded unless allowDuplicate is set', () => {
        const db = seeded();
        const again = { date: '2026-02-01', type: 'BUY' as const, market: 'TW' as const, ticker: '2330', price: 1000, quantity: 100 };
        expect(() => addTrades(db, [again], TODAY)).toThrow(/already recorded/);
        // two identical rows in one call clash with each other too
        const pair = { ...again, date: '2026-03-01' };
        expect(() => addTrades(db, [pair, pair], TODAY)).toThrow(/already recorded/);
        expect(listTrades(db).total).toBe(2); // nothing was written
        expect(addTrades(db, [again], TODAY, { allowDuplicate: true }).added).toHaveLength(1);
    });

    it('points out an added trade that closely resembles a recorded one', () => {
        const db = seeded();
        const near = { date: '2026-02-03', type: 'BUY' as const, market: 'TW' as const, ticker: '2330', price: 1002, quantity: 100 };
        const result = addTrades(db, [near], TODAY);
        expect(result.likelyDuplicates).toEqual([{ added: result.added[0].id, resembles: [expect.objectContaining({ date: '2026-02-01', price: 1000 })] }]);
        expect(addTrades(db, [{ ...near, date: '2026-03-20' }], TODAY)).not.toHaveProperty('likelyDuplicates');
    });

    it('moves cash for new trades and moves it back on edit and delete', () => {
        const db = openDatabase(':memory:');
        applyBatch(db, { baseRev: 0, settings: { cash_twd: 100000, cash_usd: 5000, fx_usd: 32 } });
        const { added } = addTrades(db, [
            { date: '2026-10-28', type: 'BUY', market: 'US', ticker: 'AAPL', price: 100, quantity: 10, fee: 1, settlement: 'FOREIGN' },
            { date: '2026-10-28', type: 'BUY', market: 'TW', ticker: '2330', price: 1000, quantity: 10, fee: 20 },
        ], TODAY);
        expect(added[0]).toMatchObject({ settlement: 'FOREIGN', cashApplied: true });
        expect(readSnapshot(db).settings).toMatchObject({ cash_usd: 5000 - 1001, cash_twd: 100000 - 10020 });

        updateTrade(db, added[0].id, { quantity: 12 }, TODAY);
        expect(readSnapshot(db).settings.cash_usd).toBe(5000 - 1201);
        // switching to TWD settlement refunds the dollars and charges TWD at the trade rate
        updateTrade(db, added[0].id, { settlement: 'TWD' }, TODAY);
        expect(readSnapshot(db).settings).toMatchObject({ cash_usd: 5000, cash_twd: 100000 - 10020 - 1201 * 32 });

        deleteTrade(db, added[1].id);
        expect(readSnapshot(db).settings.cash_twd).toBe(100000 - 1201 * 32);
    });

    it('leaves cash alone for adjustCash: false and for older trades', () => {
        const db = openDatabase(':memory:');
        applyBatch(db, { baseRev: 0, settings: { cash_twd: 1000 } });
        const { added } = addTrades(db, [{ date: '2026-10-28', type: 'BUY', market: 'TW', ticker: '2330', price: 100, quantity: 1 }], TODAY, { adjustCash: false });
        expect(added[0].cashApplied).toBe(false);
        deleteTrade(db, added[0].id);
        expect(readSnapshot(db).settings.cash_twd).toBe(1000);
    });

    it('counts trades before a recorded split in new shares', () => {
        const db = openDatabase(':memory:');
        applyBatch(db, { baseRev: 0, settings: { fx_jpy: 0.21, prices: { '1321': 657 } } });
        addTrades(db, [{ date: '2026-03-02', type: 'BUY', market: 'JP', ticker: '1321', price: 60000, quantity: 3, exchangeRate: 0.21 }], TODAY, { adjustCash: false });
        addSplit(db, { market: 'JP', ticker: '1321', date: '2026-10-05', ratio: 100 });
        expect(listHoldings(db).holdings[0]).toMatchObject({ quantity: 300, averageCostNative: 600, priceNative: 657 });
        // selling 250 new shares is fine; 301 would oversell
        addTrades(db, [{ date: '2026-10-28', type: 'SELL', market: 'JP', ticker: '1321', price: 660, quantity: 250 }], TODAY, { adjustCash: false });
        expect(() => addTrades(db, [{ date: '2026-10-29', type: 'SELL', market: 'JP', ticker: '1321', price: 660, quantity: 51 }], TODAY, { adjustCash: false }))
            .toThrow(/post-split/);
        expect(() => addSplit(db, { market: 'JP', ticker: '1321', date: '2026-10-05', ratio: 100 })).toThrow(/already recorded/);
        expect(listSplits(db).splits[0].label).toBe('1→100');
    });

    it('computes period realized P&L from the engine', () => {
        const db = seeded();
        addTrades(db, [{ date: '2026-03-01', type: 'SELL', market: 'TW', ticker: '2330', price: 1200, quantity: 50, fee: 50, tax: 180 }], TODAY);
        const r = realizedPL(db, { from: '2026-03-01', to: '2026-03-31' });
        // cost of 50 sh = (100000 + 100) / 2 = 50050; proceeds = 60000 − 230
        expect(r.realizedPL).toBe(60000 - 230 - 50050);
        expect(r.sells).toHaveLength(1);
        expect(realizedPL(db, { from: '2026-04-01', to: '2026-04-30' }).realizedPL).toBe(0);
    });

    it('keeps the stored FX rate when an update does not touch date or market', () => {
        const db = seeded();
        const aapl = listTrades(db, { ticker: 'AAPL' }).trades[0];
        expect(updateTrade(db, aapl.id, { note: '加碼' }, TODAY).after.exchangeRate).toBe(30);
    });

    it('saves notes and cash', () => {
        const db = seeded();
        const { note } = saveNote(db, { date: '2026-10-29', content: '觀察台積電' });
        saveNote(db, { id: note.id, content: '更新' });
        expect(readSnapshot(db).journalNotes.map(n => n.content)).toEqual(['更新']);
        expect(setCash(db, { currency: 'USD', amount: 500 }).after).toBe(500);
        expect(portfolioSummary(db).cash.byCurrency.USD).toBe(500);
    });

    it('allows only read-only SQL', () => {
        const db = seeded();
        expect(querySql(db, 'SELECT ticker, quantity FROM trades ORDER BY ticker;').rows).toEqual([
            { ticker: '2330', quantity: 100 }, { ticker: 'AAPL', quantity: 10 },
        ]);
        expect(() => querySql(db, 'DELETE FROM trades')).toThrow(ValidationError);
        expect(() => querySql(db, 'SELECT 1; DELETE FROM trades')).toThrow(ValidationError);
    });
});

describe('MCP bond tools', () => {
    it('records terms, takes bond trades in face value and reports yield and cash flows', () => {
        const db = seeded();
        saveBond(db, { market: 'US', ticker: 'us91282cjl54', name: 'UST 4% 2030', couponRatePercent: 4, couponsPerYear: 2, maturity: '2030-05-15' });
        expect(() => addTrades(db, [{ date: TODAY, type: 'BUY', market: 'US', ticker: 'US91282CJL54', price: 98.5, quantity: 10000 }], TODAY))
            .toThrow(/per 1 of face/);
        expect(() => addTrades(db, [{ date: TODAY, type: 'BUY', market: 'US', ticker: 'MSFT', price: 400, quantity: 1, accruedInterest: 5 }], TODAY))
            .toThrow(ValidationError);

        addTrades(db, [{ date: TODAY, type: 'BUY', market: 'US', ticker: 'US91282CJL54', price: 0.985, quantity: 10000, accruedInterest: 180.43, settlement: 'FOREIGN' }], TODAY);
        const trade = listTrades(db, { ticker: 'US91282CJL54' }).trades[0];
        expect(trade.accruedInterest).toBe(180.43);

        const holding = listHoldings(db).holdings.find(h => h.ticker === 'US91282CJL54')!;
        expect(holding.quantity).toBe(10000);
        expect(holding.bond?.couponRatePercent).toBe(4);
        expect(holding.bond?.ytmAtAverageCostPercent).toBeGreaterThan(4);

        const bonds = listBonds(db);
        expect(bonds.held).toHaveLength(1);
        expect(bonds.cashFlowsNext12Months.map(f => f.coupon)).toEqual([200, 200]);
        expect(bonds.notHeld).toEqual([]);

        // terms update in place
        expect(saveBond(db, { market: 'US', ticker: 'US91282CJL54', couponRatePercent: 4, couponsPerYear: 2, maturity: '2030-05-15', dayCount: '30/360' }).saved)
            .toMatchObject({ id: 'US:US91282CJL54', name: 'UST 4% 2030', dayCount: '30/360' });
        expect(readSnapshot(db).bonds).toHaveLength(1);
    });
});
