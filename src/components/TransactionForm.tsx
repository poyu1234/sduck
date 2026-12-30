import React, { useState } from 'react';
import type { Bond, Holding, RealizedEvent, Transaction, TransactionType, Market, Settlement } from '../types';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Card } from './ui/Card';
import { fetchBondTerms, fetchHistoricalExchangeRate } from '../services/api';
import { fxSymbolFor, isPlausibleFxRate } from '../utils/fx';
import { generateId } from '../utils/id';
import { localISODate } from '../utils/format';
import { notify } from '../utils/notify';
import { usePrivacy } from '../hooks/usePrivacy';
import { findDuplicates } from '../utils/duplicates';
import { useCollection, useSetting } from '../services/dataStore';
import { preTradeCheck, type PreTradeFinding } from '../utils/preTradeCheck';
import { openThesisFor } from '../utils/theses';
import { CATEGORY_LABELS } from '../utils/sectors';
import { PreTradePanel } from './PreTradePanel';
import { applyDelta, cashEffect } from '../utils/cashEffect';
import { EMPTY_TERMS, FREQUENCY_LABEL, accruedInterest, bondFromDraft, draftFromBond, isValidBondIdentifier, yieldToMaturity, type BondTermsDraft } from '../utils/bonds';
import { BondTermsFields } from './BondTerms';
import type { LedgerAccount, LedgerEntry } from '../types/ledger';
import { defaultSettlementAccount, isCashOrBankAccount, settlementCandidates, settlementCurrency, tradeLedgerEntries } from '../utils/ledgerTrades';

interface TransactionFormProps {
    onAddTransaction: (transaction: Transaction) => void;
    editingTransaction?: Transaction | null;
    onUpdateTransaction?: (transaction: Transaction) => void;
    onCancelEdit?: () => void;
    /** Current holdings, for the "shares held" hint on sells */
    holdings?: Holding[];
    /** All trades, to warn before recording the same trade twice */
    existingTransactions?: Transaction[];
    /** Recorded bond terms; a bond trade saves its terms through onSaveBond */
    /** 生活記帳 accounts, to pick where the cash of the trade went */
    ledgerAccounts?: LedgerAccount[];
    ledgerEntries?: LedgerEntry[];
    ledgerBalances?: ReadonlyMap<string, number>;
    bonds?: Bond[];
    onSaveBond?: (bond: Bond) => void;
    /** For the pre-trade check on new buys */
    netWorthTWD?: number;
    realizedEvents?: RealizedEvent[];
    /** Fills the form for a new trade (庫存對帳 → 補記) */
    draft?: TradeDraft | null;
    /** The draft is in the form; without this it would come back on the next visit */
    onDraftUsed?: () => void;
}
export type TradeDraft = Pick<Transaction, 'type' | 'market' | 'ticker' | 'quantity' | 'date'> & { price?: number; note?: string };
const NO_EVENTS: RealizedEvent[] = [];

const NO_BONDS: Bond[] = [];
const NO_ACCOUNTS: LedgerAccount[] = [];
const NO_ENTRIES: LedgerEntry[] = [];
const BOND_TYPE_LABEL: Partial<Record<TransactionType, string>> = { BUY: '買入', SELL: '賣出／到期', DIVIDEND: '配息' };
const sameTerms = (a: Bond, b: Bond) =>
    a.name === b.name && a.couponRate === b.couponRate && a.frequency === b.frequency && a.maturity === b.maturity && a.dayCount === b.dayCount;

const TYPE_LABEL: Record<TransactionType, string> = { BUY: '買入', SELL: '賣出', DIVIDEND: '股利', DEPOSIT: '入金', WITHDRAW: '出金' };
const MARKET_LABEL: Record<Market, string> = { TW: '台股', US: '美股', JP: '日股' };
const CASH_LABEL = { cash_twd: '台幣現金', cash_usd: '美元現金', cash_jpy: '日圓現金' } as const;
const CASH_CURRENCY = { cash_twd: 'TWD', cash_usd: 'USD', cash_jpy: 'JPY' } as const;

/** Identity of a newly created transaction (module level: impure, so not computed during render). */
const newTxIdentity = () => ({ id: generateId(), createdAt: Date.now() });

export const TransactionForm: React.FC<TransactionFormProps> = ({ onAddTransaction, editingTransaction, onUpdateTransaction, onCancelEdit, holdings = [], existingTransactions = [], ledgerAccounts = NO_ACCOUNTS, ledgerEntries = NO_ENTRIES, ledgerBalances, bonds = NO_BONDS, onSaveBond, netWorthTWD = 0, realizedEvents = NO_EVENTS, draft = null, onDraftUsed }) => {
    const amounts = usePrivacy();
    const [type, setType] = useState<TransactionType>('BUY');
    const [market, setMarket] = useState<Market>('TW');
    const [date, setDate] = useState(() => localISODate());
    const [ticker, setTicker] = useState('');
    const [price, setPrice] = useState('');
    const [quantity, setQuantity] = useState('');
    const [fee, setFee] = useState('0');
    const [tax, setTax] = useState('0');
    const [exchangeRate, setExchangeRate] = useState('1');
    const [note, setNote] = useState('');
    const [isFetchingRate, setIsFetchingRate] = useState(false);
    const [rateMissing, setRateMissing] = useState(false);
    // Bond mode: quantity is the face value, prices are entered as % of face
    const [bondMode, setBondMode] = useState(false);
    const [terms, setTerms] = useState<BondTermsDraft>(EMPTY_TERMS);
    const [termsOpen, setTermsOpen] = useState(false);
    const [termsLookup, setTermsLookup] = useState<'idle' | 'loading' | 'filled' | 'not_found'>('idle');
    const [accrued, setAccrued] = useState('');
    const [accruedTouched, setAccruedTouched] = useState(false);
    // 生活記帳 account the cash came from / went to ('' = not synced); follows the last one used until chosen
    const [accountChoice, setAccountChoice] = useState('');
    const [accountTouched, setAccountTouched] = useState(false);
    // Settlement of foreign trades; the last choice is the next default
    const [lastSettlement, setLastSettlement] = useSetting('last_settlement');
    const [settlement, setSettlement] = useState<Settlement>(lastSettlement);
    const [autoCash, setAutoCash] = useSetting('auto_cash');
    const [cashTWD] = useSetting('cash_twd');
    const [cashUSD] = useSetting('cash_usd');
    const [cashJPY] = useSetting('cash_jpy');
    const [theses] = useCollection('theses');
    const [tradeRules] = useSetting('trade_rules');
    const [holdingHealth] = useSetting('holding_health');
    const [marketRegime] = useSetting('market_regime');
    const [stopDraft, setStopDraft] = useState('');

    const isEditing = !!editingTransaction;
    // date|market of a transaction loaded for editing: its stored rate is
    // kept until the user changes either, instead of being overwritten
    const loadedRateKey = React.useRef<string | null>(null);

    // Populate form when editingTransaction changes
    React.useEffect(() => {
        if (editingTransaction) {
            loadedRateKey.current = `${editingTransaction.date}|${editingTransaction.market}`;
            setType(editingTransaction.type);
            setMarket(editingTransaction.market);
            setDate(editingTransaction.date);
            setTicker(editingTransaction.ticker === 'CASH' ? '' : editingTransaction.ticker);
            const editingBond = bonds.some(b => b.market === editingTransaction.market && b.ticker === editingTransaction.ticker);
            setBondMode(editingBond);
            setPrice(editingBond ? String(Number((editingTransaction.price * 100).toFixed(6))) : editingTransaction.price.toString());
            setAccrued(editingTransaction.accruedInterest ? String(editingTransaction.accruedInterest) : '0');
            setAccruedTouched(true);
            setAccountChoice(editingTransaction.settlementAccountId ?? '');
            setAccountTouched(true);
            setQuantity(editingTransaction.quantity.toString());
            setFee(editingTransaction.fee.toString());
            setTax(editingTransaction.tax.toString());
            setExchangeRate(editingTransaction.exchangeRate.toString());
            setNote(editingTransaction.note);
            setSettlement(editingTransaction.settlement ?? 'TWD');
        }
        // bonds are read when a trade is loaded, not on every change to them
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editingTransaction]);

    React.useEffect(() => {
        if (!draft) return;
        setBondMode(false);
        setType(draft.type);
        setMarket(draft.market);
        setDate(draft.date);
        setTicker(draft.ticker);
        setQuantity(draft.quantity ? String(draft.quantity) : '');
        setPrice(draft.price ? String(draft.price) : '');
        setFee('0');
        setTax('0');
        setNote(draft.note ?? '');
        onDraftUsed?.();
    }, [draft, onDraftUsed]);

    // Foreign trades: fill the trade date's historical rate
    React.useEffect(() => {
        if (market === 'TW') {
            setExchangeRate('1');
            setRateMissing(false);
            return;
        }
        if (!date || loadedRateKey.current === `${date}|${market}`) { setRateMissing(false); return; }
        loadedRateKey.current = null;
        let cancelled = false;
        const timeoutId = setTimeout(async () => {
            setIsFetchingRate(true);
            const rate = await fetchHistoricalExchangeRate(date, fxSymbolFor(market));
            if (!cancelled) {
                if (rate) setExchangeRate(String(Number(rate.toFixed(4))));
                // Nothing found: drop a leftover that can't be this market's rate (the TW 1), keep one the user typed
                else setExchangeRate(prev => (isPlausibleFxRate(market, parseFloat(prev)) ? prev : ''));
                setRateMissing(!rate);
                setIsFetchingRate(false);
            }
        }, 500); // debounce date typing
        return () => { cancelled = true; clearTimeout(timeoutId); };
    }, [date, market]);

    const upperTicker = ticker.trim().toUpperCase();
    const knownBond = bondMode ? bonds.find(b => b.market === market && b.ticker === upperTicker) : undefined;
    // A known bond's terms fill in when its code is typed; a new ISIN/CUSIP auto-fetches from Treasury / OpenFIGI
    const knownBondId = knownBond?.id;
    React.useEffect(() => {
        if (!bondMode) return;
        const b = bonds.find(x => x.id === knownBondId);
        if (b) {
            setTerms(draftFromBond(b));
            setTermsOpen(false);
            setTermsLookup('idle');
            return;
        }
        setTerms(EMPTY_TERMS);
        setTermsOpen(false);
        if (!isValidBondIdentifier(upperTicker)) {
            setTermsLookup('idle');
            return;
        }
        let cancelled = false;
        setTermsLookup('loading');
        const timeoutId = setTimeout(async () => {
            const fetched = await fetchBondTerms(upperTicker);
            if (cancelled) return;
            if (fetched) {
                setTerms(fetched);
                setTermsLookup('filled');
            } else {
                setTermsLookup('not_found');
            }
        }, 250);
        return () => {
            cancelled = true;
            clearTimeout(timeoutId);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by bondMode, knownBondId, and upperTicker
    }, [bondMode, knownBondId, upperTicker]);

    const handleLookupTerms = async () => {
        if (!isValidBondIdentifier(upperTicker)) return;
        setTermsLookup('loading');
        const fetched = await fetchBondTerms(upperTicker);
        if (fetched) {
            setTerms(fetched);
            setTermsLookup('filled');
        } else {
            setTermsLookup('not_found');
            notify('查無此債券代號的公開條件，請手動填寫', { kind: 'info' });
        }
    };
    const termsBond = bondMode ? bondFromDraft(terms, market, upperTicker || 'X', knownBond) : null;
    const validTerms = termsBond && typeof termsBond !== 'string' ? termsBond : null;
    const held = holdings.find(h => h.ticker === upperTicker && h.market === market);
    // When editing a sell, its own shares are already out of the holding
    const available = (held?.quantity ?? 0) + (isEditing && editingTransaction?.type === 'SELL' && editingTransaction.ticker === upperTicker ? editingTransaction.quantity : 0);
    const qtyNum = parseFloat(quantity);
    // Accrued interest is suggested from the terms until the user edits it
    const suggestedAccrued = bondMode && validTerms && Number.isFinite(qtyNum) && qtyNum > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? Math.round(accruedInterest(validTerms, qtyNum, date) * 100) / 100
        : null;
    React.useEffect(() => {
        if (!accruedTouched && suggestedAccrued !== null) setAccrued(String(suggestedAccrued));
    }, [accruedTouched, suggestedAccrued]);
    // A coupon defaults to one period's interest
    const couponPct = bondMode && validTerms && validTerms.frequency > 0 ? validTerms.couponRate / validTerms.frequency * 100 : null;
    React.useEffect(() => {
        if (type === 'DIVIDEND' && couponPct !== null && price === '') setPrice(String(Number(couponPct.toFixed(6))));
    }, [type, couponPct, price]);
    const oversell = type === 'SELL' && upperTicker !== '' && Number.isFinite(qtyNum) && qtyNum > available + 1e-9;
    const rateNum = parseFloat(exchangeRate);
    const rateInvalid = market !== 'TW' && !isPlausibleFxRate(market, rateNum);
    const foreignSettled = market !== 'TW' && settlement === 'FOREIGN';

    // Settlement account: TWD accounts for TW and TWD-settled trades, USD / JPY accounts for foreign-settled ones
    const cashCurrency = settlementCurrency({ market, settlement });
    const accountOptions = settlementCandidates(ledgerAccounts, cashCurrency);
    const suggestedAccount = defaultSettlementAccount(existingTransactions, ledgerAccounts, cashCurrency, ledgerEntries) ?? '';
    const pickedAccount = accountTouched
        ? (accountChoice === '' ? '' : accountOptions.some(a => a.id === accountChoice) ? accountChoice : suggestedAccount)
        : (autoCash ? suggestedAccount : '');
    const settlementAccountId = accountOptions.some(a => a.id === pickedAccount) ? pickedAccount : '';

    // Cash this trade will move. With ledger cash / bank accounts, investment cash is their balance
    // (same rule as App), so the settlement account alone decides; otherwise new trades follow the
    // checkbox and edited trades keep their recorded cashApplied flag
    const ledgerCash = ledgerAccounts.some(isCashOrBankAccount);
    const movesCash = ledgerCash
        ? Boolean(settlementAccountId)
        : (isEditing ? !!editingTransaction?.cashApplied : autoCash);
    const priceDraft = parseFloat(price) / (bondMode ? 100 : 1);
    const bondTrade = bondMode && (type === 'BUY' || type === 'SELL');
    const accruedNum = bondTrade ? Math.max(parseFloat(accrued) || 0, 0) : 0;
    const draftEffect = !ledgerCash && movesCash && Number.isFinite(priceDraft) && Number.isFinite(qtyNum) && upperTicker
        ? cashEffect({
            id: '', date, type, market, ticker: upperTicker, price: priceDraft, quantity: qtyNum,
            fee: parseFloat(fee) || 0, tax: bondTrade ? 0 : parseFloat(tax) || 0, exchangeRate: market === 'TW' ? 1 : rateNum,
            note: '', createdAt: 0, settlement: market === 'TW' ? undefined : settlement, accruedInterest: accruedNum,
        })
        : null;
    const ledgerPreview = settlementAccountId && Number.isFinite(priceDraft) && Number.isFinite(qtyNum) && (type === 'BUY' || type === 'SELL' || type === 'DIVIDEND')
        ? tradeLedgerEntries([{
            id: 'draft', date, type, market, ticker: upperTicker || '?', price: priceDraft, quantity: qtyNum,
            fee: parseFloat(fee) || 0, tax: bondTrade ? 0 : parseFloat(tax) || 0, exchangeRate: market === 'TW' ? 1 : rateNum,
            note: '', createdAt: 0, settlement: market === 'TW' ? undefined : settlement, accruedInterest: accruedNum, settlementAccountId,
        }], ledgerAccounts)[0]
        : undefined;
    const oldLedgerEntry = isEditing && editingTransaction?.settlementAccountId === settlementAccountId && settlementAccountId
        ? tradeLedgerEntries([editingTransaction], ledgerAccounts)[0]
        : undefined;
    const oldAccountDelta = oldLedgerEntry ? (editingTransaction!.type === 'BUY' ? -oldLedgerEntry.amount : oldLedgerEntry.amount) : 0;
    const newAccountDelta = ledgerPreview ? (type === 'BUY' ? -ledgerPreview.amount : ledgerPreview.amount) : 0;
    const accountAfter = settlementAccountId && ledgerPreview && ledgerBalances
        ? applyDelta(ledgerBalances.get(settlementAccountId) ?? 0, newAccountDelta - oldAccountDelta)
        : null;
    const cashDigits = cashCurrency === 'USD' ? 2 : 0;
    const tradeYield = bondTrade && validTerms && priceDraft > 0 ? yieldToMaturity(validTerms, priceDraft, date) : null;
    const oldEffect = isEditing && (editingTransaction?.cashApplied || editingTransaction?.settlementAccountId) ? cashEffect(editingTransaction) : null;
    const balances = { cash_twd: cashTWD, cash_usd: cashUSD, cash_jpy: cashJPY };
    const cashAfter = draftEffect
        ? applyDelta(balances[draftEffect.key], draftEffect.amount - (oldEffect?.key === draftEffect.key ? oldEffect.amount : 0))
        : null;

    // 交易前檢查: new stock / ETF buys only (edits keep what was stored when they were saved)
    const checksBuy = type === 'BUY' && !isEditing && !bondMode;
    const preTradeFindings: PreTradeFinding[] = React.useMemo(() => {
        if (!checksBuy || !upperTicker || !(priceDraft > 0) || !(qtyNum > 0)) return [];
        const stopNum = parseFloat(stopDraft);
        const found = preTradeCheck(
            { market, ticker: upperTicker, date, price: priceDraft, quantity: qtyNum, fee: parseFloat(fee) || 0, rate: market === 'TW' ? 1 : rateNum, ...(stopNum > 0 ? { stopPrice: stopNum } : {}) },
            { holdings, netWorthTWD, theses, realizedEvents, rules: tradeRules, health: holdingHealth, regime: marketRegime, sectorLabel: k => CATEGORY_LABELS[k] ?? k },
        );
        // Cash: the previews below already know the balance the trade moves
        const short = (accountAfter !== null && accountAfter < 0) || (cashAfter !== null && cashAfter < 0);
        return short ? [...found, { code: 'cash_short' as const, message: '買進後現金餘額會變成負數' }] : found;
    }, [checksBuy, upperTicker, priceDraft, qtyNum, stopDraft, market, date, fee, rateNum, holdings, netWorthTWD, theses, realizedEvents, tradeRules, holdingHealth, marketRegime, accountAfter, cashAfter]);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();

        const priceNum = priceDraft;
        const problem = !upperTicker ? (bondMode ? '請填寫債券代號（ISIN 或 CUSIP）' : '請填寫代號')
            : typeof termsBond === 'string' ? termsBond
            : !Number.isFinite(priceNum) || priceNum <= 0 ? '請填寫正確的價格'
            : !Number.isFinite(qtyNum) || qtyNum <= 0 ? (bondMode ? '請填寫正確的面額' : '請填寫正確的股數')
            // A wrong rate silently distorts cost and P&L in TWD
            : rateInvalid ? `${MARKET_LABEL[market]}匯率 ${exchangeRate || '（空白）'} 看起來不合理，請確認後再送出`
            : null;
        if (problem) {
            notify(problem, { kind: 'warning' });
            return;
        }

        // Same date/type/ticker/price/quantity as an existing trade: most likely
        // entered twice, but identical fills do happen, so ask instead of refusing
        const duplicates = findDuplicates(
            existingTransactions,
            { date, type, market, ticker: upperTicker, price: priceNum, quantity: qtyNum },
            isEditing ? editingTransaction!.id : undefined
        );
        if (duplicates.length > 0 && !window.confirm(
            `已有 ${duplicates.length} 筆相同的交易：${date} ${TYPE_LABEL[type]} ${upperTicker} ${bondMode ? `${price}%` : priceNum} × ${amounts.qty(qtyNum)}\n\n確定還要${isEditing ? '儲存' : '新增'}嗎？`
        )) return;
        if (checksBuy && preTradeFindings.length > 0 && !window.confirm(
            `交易前檢查有 ${preTradeFindings.length} 項提醒：\n${preTradeFindings.map(f => `・${f.message}`).join('\n')}\n\n確定還要新增嗎？（提醒會記在這筆交易上，月檢討時回顧）`
        )) return;

        const identity = isEditing
            ? { id: editingTransaction!.id, createdAt: editingTransaction!.createdAt }
            : newTxIdentity();
        const txData: Transaction = {
            ...identity,
            date,
            type,
            market,
            ticker: upperTicker,
            price: priceNum,
            quantity: qtyNum,
            fee: parseFloat(fee) || 0,
            tax: bondTrade ? 0 : parseFloat(tax) || 0,
            exchangeRate: market === 'TW' ? 1 : rateNum,
            note,
            ...(market !== 'TW' ? { settlement } : {}),
            cashApplied: movesCash,
            ...(accruedNum > 0 ? { accruedInterest: accruedNum } : {}),
            ...(settlementAccountId ? { settlementAccountId } : {}),
            ...(checksBuy ? { preTrade: { warnings: preTradeFindings.map(f => f.code) } } : isEditing && editingTransaction!.preTrade ? { preTrade: editingTransaction!.preTrade } : {}),
        };
        // A bond trade records (or updates) the bond's terms with it
        if (validTerms && (!knownBond || !sameTerms(knownBond, validTerms))) onSaveBond?.(validTerms);
        if (market !== 'TW' && settlement !== lastSettlement) setLastSettlement(settlement);

        if (isEditing && onUpdateTransaction) {
            onUpdateTransaction(txData);
            notify('交易已更新', { kind: 'success' });
        } else {
            onAddTransaction(txData);
            notify(`已新增${bondMode ? BOND_TYPE_LABEL[type] : TYPE_LABEL[type]} ${upperTicker}`, { kind: 'success' });
        }

        resetForm();
    };

    const resetForm = () => {
        setTicker('');
        setPrice('');
        setQuantity('');
        setFee('0');
        setTax('0');
        setNote('');
        setAccrued('');
        setAccruedTouched(false);
        setStopDraft('');
        // after an edit, new trades go back to following the last account used
        if (isEditing) setAccountTouched(false);
        if (isEditing && onCancelEdit) {
            onCancelEdit();
        }
    };

    const handleCancel = () => {
        resetForm();
        setType('BUY');
        setMarket('TW');
        setBondMode(false);
        setAccountTouched(false);
        setDate(localISODate());
        if (onCancelEdit) onCancelEdit();
    };

    return (
        <Card title={isEditing ? '編輯交易' : '新增交易'}>
            <form onSubmit={handleSubmit} className="@container space-y-4">
                <div className="grid grid-cols-1 @md:grid-cols-2 gap-4">
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">類型</label>
                        <div className="flex rounded-md shadow-sm overflow-x-auto">
                            {(['BUY', 'SELL', 'DIVIDEND'] as const).map((t) => (
                                <button
                                    key={t}
                                    type="button"
                                    onClick={() => setType(t)}
                                    className={`flex-1 px-2 py-2 text-xs sm:text-sm font-medium border first:rounded-l-md last:rounded-r-md whitespace-nowrap
                            ${type === t
                                            ? 'bg-blue-600 text-white border-blue-600 z-10'
                                            : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700'
                                        }`}
                                >
                                    {bondMode ? BOND_TYPE_LABEL[t] : TYPE_LABEL[t]}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">市場</label>
                        <div className="flex rounded-md shadow-sm">
                            {(['TW', 'US', 'JP', 'BOND'] as const).map((m) => {
                                const active = m === 'BOND' ? bondMode : !bondMode && market === m;
                                return (
                                    <button
                                        key={m}
                                        type="button"
                                        onClick={() => {
                                            // Overseas bonds are recorded in USD
                                            setBondMode(m === 'BOND');
                                            setMarket(m === 'BOND' ? 'US' : m);
                                        }}
                                        aria-pressed={active}
                                        title={m === 'BOND' ? '海外個別債券（美元計價）' : undefined}
                                        className={`flex-1 px-2 py-2 text-sm font-medium border first:rounded-l-md last:rounded-r-md whitespace-nowrap
                                ${active
                                                ? 'bg-blue-600 text-white border-blue-600 z-10'
                                                : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700'
                                            }`}
                                    >
                                        {m === 'BOND' ? '債券' : MARKET_LABEL[m]}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>

                <div className="grid grid-cols-1 @sm:grid-cols-2 gap-4">
                    <Input
                        label="日期"
                        type="date"
                        required
                        value={date}
                        onChange={e => setDate(e.target.value)}
                    />

                    <Input
                        label={bondMode ? '債券代號（ISIN／CUSIP）' : '代號'}
                        placeholder={bondMode ? 'US91282CJL54' : market === 'TW' ? '2330' : market === 'JP' ? '7203' : 'AAPL'}
                        required
                        value={ticker}
                        onChange={e => setTicker(e.target.value)}
                        list={bondMode ? 'bond-tickers' : undefined}
                        hint={type === 'SELL' && upperTicker
                            ? (bondMode ? `目前持有面額 ${amounts.qty(available)}` : `目前持有 ${amounts.qty(available)} 股`)
                            : bondMode && upperTicker && !knownBond
                                ? (termsLookup === 'loading' ? '查詢債券條件中…'
                                    : termsLookup === 'filled' ? '已自動帶入債券條件（可於下方確認或修改）'
                                    : termsLookup === 'not_found' ? '查無公開條件，請在下方手動填寫'
                                    : '輸入完整 ISIN（12 碼）或 CUSIP（9 碼）可自動帶入條件')
                                : undefined}
                    />
                    {bondMode && (
                        <datalist id="bond-tickers">
                            {bonds.filter(b => b.market === market).map(b => <option key={b.id} value={b.ticker}>{b.name}</option>)}
                        </datalist>
                    )}
                </div>

                {bondMode && (knownBond && !termsOpen ? (
                    <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400 -mt-1">
                        <span className="truncate">
                            {knownBond.name && `${knownBond.name}・`}
                            {knownBond.frequency === 0 ? '零息' : `${(knownBond.couponRate * 100).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}% ${FREQUENCY_LABEL[knownBond.frequency]}`}
                            ・到期 {knownBond.maturity}
                        </span>
                        <button type="button" onClick={() => setTermsOpen(true)} className="text-blue-600 dark:text-blue-400 hover:underline shrink-0">修改條件</button>
                    </div>
                ) : (
                    <div className="rounded-md border border-gray-200 dark:border-gray-700 p-3">
                        <div className="flex items-center justify-between gap-2 text-xs text-gray-500 dark:text-gray-400 mb-2">
                            <span>債券條件（用來計算前手息、殖利率與每期配息）</span>
                            {isValidBondIdentifier(upperTicker) && (
                                <button
                                    type="button"
                                    disabled={termsLookup === 'loading'}
                                    onClick={handleLookupTerms}
                                    className="text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50 shrink-0"
                                >
                                    {termsLookup === 'loading' ? '查詢中…' : '自動帶入條件'}
                                </button>
                            )}
                        </div>
                        <BondTermsFields draft={terms} onChange={setTerms} />
                    </div>
                ))}

                <div className="grid grid-cols-2 @2xl:grid-cols-4 gap-4">
                    <Input
                        label={bondMode
                            ? (type === 'DIVIDEND' ? '每期利息（面額 %）' : '價格（面額 %）')
                            : (type === 'DIVIDEND' ? '每股股利' : '價格')}
                        type="number"
                        step={bondMode ? '0.001' : '0.0001'}
                        required
                        value={price}
                        onChange={e => setPrice(e.target.value)}
                        hint={tradeYield !== null ? `殖利率 ${(tradeYield * 100).toFixed(2)}%` : undefined}
                    />

                    <Input
                        label={bondMode ? '面額' : '股數'}
                        type="number"
                        step={bondMode ? '1000' : '0.0001'}
                        required
                        value={quantity}
                        onChange={e => setQuantity(e.target.value)}
                        error={oversell
                            ? (amounts.hidden ? `超過持有${bondMode ? '面額' : '股數'}` : `超過持有${bondMode ? '面額' : '股數'}（${available.toLocaleString()}）`)
                            : undefined}
                    />

                    <Input
                        label="手續費"
                        type="number"
                        step="0.01"
                        value={fee}
                        onChange={e => setFee(e.target.value)}
                    />
                    {bondTrade ? (
                        <Input
                            label={type === 'BUY' ? '前手息（支付）' : '前手息（收到）'}
                            type="number"
                            step="0.01"
                            value={accrued}
                            onChange={e => { setAccrued(e.target.value); setAccruedTouched(true); }}
                            hint={suggestedAccrued !== null && accruedTouched && Math.abs((parseFloat(accrued) || 0) - suggestedAccrued) > 0.005
                                ? `依條件計算 ${suggestedAccrued}`
                                : '依條件自動計算，可改成對帳單金額'}
                        />
                    ) : (
                        <Input
                            label={type === 'DIVIDEND' ? '預扣稅' : '交易稅'}
                            type="number"
                            step="0.01"
                            value={tax}
                            onChange={e => setTax(e.target.value)}
                        />
                    )}
                </div>

                {market !== 'TW' && (
                    <div className="space-y-2">
                        <div>
                            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">交割方式</label>
                            <div className="flex rounded-md shadow-sm">
                                {([['TWD', '台幣交割'], ['FOREIGN', '外幣交割']] as const).map(([value, label]) => (
                                    <button
                                        key={value}
                                        type="button"
                                        onClick={() => setSettlement(value)}
                                        aria-pressed={settlement === value}
                                        className={`flex-1 px-3 py-2 text-sm font-medium border first:rounded-l-md last:rounded-r-md
                                            ${settlement === value
                                                ? 'bg-blue-600 text-white border-blue-600 z-10'
                                                : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700'}`}
                                    >
                                        {label}
                                    </button>
                                ))}
                            </div>
                            <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                {foreignSettled
                                    ? `從${market === 'US' ? '美元' : '日圓'}帳戶付款／入帳。賣出所得留在外幣帳戶，匯率損益在換回台幣前算未實現；之後的外幣交割買入會先用這筆外幣的取得成本。`
                                    : '券商從台幣帳戶換匯付款／賣出後換回台幣，匯率損益在賣出時實現。'}
                            </div>
                        </div>
                        <Input
                            label={foreignSettled
                                ? `交易日匯率（${market === 'US' ? 'USD' : 'JPY'} → TWD）`
                                : `成交匯率（券商換匯，${market === 'US' ? 'USD' : 'JPY'} → TWD）`}
                            type="number"
                            step="0.0001"
                            value={exchangeRate}
                            onChange={e => setExchangeRate(e.target.value)}
                            hint={isFetchingRate
                                ? '正在查詢交易日歷史匯率…'
                                : rateMissing
                                    ? '查不到交易日匯率（報價來源暫時無回應），請照對帳單輸入'
                                : foreignSettled
                                    ? '用來換算台幣成本；外幣帳戶裡已有的外幣會改用它的取得成本'
                                    : '已帶入交易日匯率，請改成對帳單上券商實際換匯的匯率（含價差）'}
                            error={!isFetchingRate && rateInvalid ? '匯率不合理，請確認' : undefined}
                            disabled={isFetchingRate}
                        />
                    </div>
                )}

                {ledgerAccounts.length > 0 && (
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">交割帳戶（同步到生活記帳）</label>
                        <select
                            value={settlementAccountId}
                            onChange={e => {
                                setAccountChoice(e.target.value);
                                setAccountTouched(true);
                                if (!isEditing) setAutoCash(Boolean(e.target.value));
                            }}
                            aria-label="交割帳戶"
                            className="w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                            <option value="">不同步</option>
                            {accountOptions.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                        <div className={`text-xs mt-1 ${accountAfter !== null && accountAfter < 0 ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'}`}>
                            {accountOptions.length === 0
                                ? `記帳模式沒有 ${cashCurrency} 的現金或銀行帳戶`
                                : ledgerPreview
                                    ? `記帳：${ledgerAccounts.find(a => a.id === settlementAccountId)?.name} ${type === 'BUY' ? '扣款' : '入帳'} ${amounts.money(ledgerPreview.amount, cashCurrency, cashDigits)}${accountAfter !== null ? `，帳戶餘額變為 ${amounts.money(accountAfter, cashCurrency, cashDigits)}` : ''}（投資金流，不算生活收支）`
                                    : '選了帳戶，這筆交易的款項會出現在記帳模式的該帳戶並同步現金'}
                        </div>
                    </div>
                )}

                {checksBuy && (
                    <PreTradePanel
                        market={market}
                        ticker={upperTicker}
                        price={priceDraft}
                        rate={market === 'TW' ? 1 : rateNum}
                        findings={preTradeFindings}
                        thesis={openThesisFor(theses, market, upperTicker)}
                        holding={holdings.find(h => h.market === market && h.ticker === upperTicker && h.quantity > 0)}
                        netWorthTWD={netWorthTWD}
                        rules={tradeRules}
                        stop={stopDraft}
                        onStopChange={setStopDraft}
                        onUseQuantity={n => setQuantity(String(n))}
                    />
                )}

                <Input
                    label="備註"
                    placeholder="策略、想法…"
                    value={note}
                    onChange={e => setNote(e.target.value)}
                />

                <div className="text-sm">
                    {isEditing ? (
                        <div className="text-xs text-gray-500 dark:text-gray-400">
                            {movesCash ? '這筆交易已綁定交割帳戶／同步現金，修改後會一併調整差額。' : '這筆交易沒有連動現金，可在上方選擇交割帳戶以同步扣款／入帳。'}
                        </div>
                    ) : !ledgerCash && (
                        <label className="flex items-center gap-2 text-gray-700 dark:text-gray-300 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={autoCash}
                                onChange={e => {
                                    setAutoCash(e.target.checked);
                                    if (!e.target.checked) {
                                        setAccountChoice('');
                                        setAccountTouched(true);
                                    } else {
                                        setAccountChoice(suggestedAccount);
                                        setAccountTouched(false);
                                    }
                                }}
                                className="accent-blue-600"
                            />
                            同步調整現金餘額
                        </label>
                    )}
                    {draftEffect && cashAfter !== null && (
                        <div className={`text-xs mt-1 ${cashAfter < 0 ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'}`}>
                            {CASH_LABEL[draftEffect.key]} {amounts.signedMoney(draftEffect.amount - (oldEffect?.key === draftEffect.key ? oldEffect.amount : 0), CASH_CURRENCY[draftEffect.key], 2)}
                            ，之後為 {amounts.money(cashAfter, CASH_CURRENCY[draftEffect.key], 2)}
                            {cashAfter < 0 && '（會變成負數，請確認現金餘額已輸入）'}
                        </div>
                    )}
                </div>

                <div className="flex gap-2 mt-2">
                    <Button type="submit" className="flex-1" disabled={isFetchingRate}>
                        {isEditing ? '更新交易' : '新增交易'}
                    </Button>
                    {isEditing && (
                        <Button type="button" variant="secondary" onClick={handleCancel}>
                            取消
                        </Button>
                    )}
                </div>
            </form>
        </Card>
    );
};
