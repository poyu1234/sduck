// ------------------------------------------------------------
// What every MCP tool module needs: the settings with defaults, and the
// portfolio as the app computes it (ledger cash when the ledger has cash /
// bank accounts, else the settings cash).
// ------------------------------------------------------------

import type { DatabaseSync } from 'node:sqlite';
import { SETTING_DEFAULTS, type StoredSettings } from '../../src/types/data';
import { ledgerCashByCurrency } from '../../src/utils/ledgerTrades';
import { computePortfolio } from '../../src/utils/portfolio';
import { readSnapshot } from '../db/store';

export const round = (n: number, digits = 2) => Number(n.toFixed(digits));
export const pct = (fraction: number) => round(fraction * 100, 2);

export function settingsOf(db: DatabaseSync): StoredSettings {
    return { ...SETTING_DEFAULTS, ...readSnapshot(db).settings };
}

export function portfolioOf(db: DatabaseSync) {
    const snapshot = readSnapshot(db);
    const s = { ...SETTING_DEFAULTS, ...snapshot.settings };
    const fx = { USD: s.fx_usd, JPY: s.fx_jpy };
    const ledgerCash = ledgerCashByCurrency({
        accounts: snapshot.ledgerAccounts,
        entries: snapshot.ledgerEntries,
        trades: snapshot.trades,
        fx,
    });
    const summary = computePortfolio({
        transactions: snapshot.trades,
        splits: snapshot.splits,
        prices: s.prices,
        fx,
        cash: ledgerCash ?? { TWD: s.cash_twd, USD: s.cash_usd, JPY: s.cash_jpy },
    });
    return { snapshot, settings: s, fx, summary };
}

export const quotesAsOf = (s: StoredSettings) => (s.last_refresh > 0 ? new Date(s.last_refresh).toISOString() : null);
