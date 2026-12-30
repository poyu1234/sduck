import { Suspense, useState, useCallback, useEffect, useMemo, useRef } from 'react'
import type { Bond, Transaction, DailyNote } from './types'
import { useLocalStorage } from './hooks/useLocalStorage'
import { getStoreData, importStore, loadStore, resetStore, startSync, updateSetting, useCollection, useSetting, useStoreStatus } from './services/dataStore'
import { applyDelta, cashDelta, mergeDeltas, type CashDeltas, type CashKey } from './utils/cashEffect'
import { adjustForSplits, formatRatio } from './utils/splits'
import { detectSplits } from './services/splitDetection'
import { usePortfolioCalculation } from './hooks/usePortfolioCalculation'
import { OPEN_CALENDAR_EVENT, openCalendar } from './components/Calendar/calendarBus'
import { REQUEST_THESIS_EVENT, forwardThesisRequest, openThesis, type ThesisRequest } from './components/Theses/thesisBus'
import { openThesisFor, transitionThesis } from './utils/theses'
import { Button } from './components/ui/Button'
import { Card } from './components/ui/Card'
import { fetchBatchPrices, fetchExchangeRate, fetchHistoricalExchangeRate, expireCache, getStockName } from './services/api'
import { fetchDividendEvents } from './services/dividendDetection'
import { pendingDividends, type DividendEvent, type PendingDividend } from './utils/dividends'
import type { DividendDraft } from './components/DividendInbox'
import { generateId } from './utils/id'
import { bondCouponEvents } from './utils/bonds'
import { fxSymbolFor } from './utils/fx'
import { CalendarDays, CloudDownload, Eye, FileDown, FileUp, Palette, Plus, RefreshCw, SunMoon, ShieldCheck } from 'lucide-react'
import { INVEST_NAV, LEDGER_NAV, MODE_LABEL, resolveView, type AppMode, type AppView, type NavItem } from './components/shell/nav'
import { Sidebar } from './components/shell/Sidebar'
import { Topbar } from './components/shell/Topbar'
import { MobileNav } from './components/shell/MobileNav'
import { CommandPalette } from './components/shell/CommandPalette'
import { openHolding } from './components/holdingBus'
import { openTradeImport } from './components/tradeImportBus'
import { PageSkeleton } from './components/ui/Skeleton'
import { RateInput } from './components/ui/RateInput'
import { lazyPage } from './utils/lazyPage'
import type { Command } from './utils/commandSearch'
import { NEW_ENTRY_EVENT, type LedgerView } from './components/ledger/ledgerUi'
import { accountBalances, localTime, monthStats, type StockSide } from './utils/ledger'
import { buildLedgerEntries, cashFromBalances, defaultSettlementAccount, isCashOrBankAccount, settlementCurrency } from './utils/ledgerTrades'
import type { Market } from './types'
import { getColorClass, localISODate } from './utils/format'
import { backupFromSnapshot, importFromBackup, type ParsedBackup } from './utils/backup'
import { downloadJSON } from './utils/download'
import type { TradeTarget } from './hooks/useLedger'
import { requestCheck } from './components/ledger/ledgerUi'
import { useBackupWatch } from './hooks/useBackupWatch'
import { notify } from './utils/notify'
import { pendingRecurring } from './utils/ledgerRecurring'
import { hydratePersistCache } from './services/persistCache'
import { ThemeContext } from './hooks/useTheme'
import { PrivacyContext } from './hooks/usePrivacy'
import { amountFormatter } from './utils/privacy'
import { ToastViewport } from './components/ui/Toast'

// Each page's code loads on its own: the one being opened first, the rest while idle
const Dashboard = lazyPage(() => import('./components/Dashboard').then(m => m.Dashboard))
const Inventory = lazyPage(() => import('./components/Inventory').then(m => m.Inventory))
const MarketRegimeCard = lazyPage(() => import('./components/MarketRegimeCard').then(m => m.MarketRegimeCard))
const UpcomingEvents = lazyPage(() => import('./components/Calendar/UpcomingEvents').then(m => m.UpcomingEvents))
const BondPanel = lazyPage(() => import('./components/BondPanel').then(m => m.BondPanel))
const StrategyPage = lazyPage(() => import('./components/Strategy/StrategyPage').then(m => m.StrategyPage))
const DiversificationPage = lazyPage(() => import('./components/Diversification/DiversificationPage').then(m => m.DiversificationPage))
const ReturnsPage = lazyPage(() => import('./components/Returns/ReturnsPage').then(m => m.ReturnsPage))
const DividendInbox = lazyPage(() => import('./components/DividendInbox').then(m => m.DividendInbox))
const NewsPage = lazyPage(() => import('./components/News/NewsPage').then(m => m.NewsPage))
const TransactionForm = lazyPage(() => import('./components/TransactionForm').then(m => m.TransactionForm))
const TransactionList = lazyPage(() => import('./components/TransactionList').then(m => m.TransactionList))
const StatementImport = lazyPage(() => import('./components/StatementImport').then(m => m.StatementImport))
const ReviewRoutineBar = lazyPage(() => import('./components/ReviewRoutineBar').then(m => m.ReviewRoutineBar))
const ThesesPanel = lazyPage(() => import('./components/Theses/ThesesPanel').then(m => m.ThesesPanel))
const CalendarPanel = lazyPage(() => import('./components/Calendar/CalendarPanel').then(m => m.CalendarPanel))
const CalendarDrawer = lazyPage(() => import('./components/Calendar/CalendarDrawer').then(m => m.CalendarDrawer))
const TradeRulesSettings = lazyPage(() => import('./components/TradeRulesSettings').then(m => m.TradeRulesSettings))
const DataRepair = lazyPage(() => import('./components/DataRepair').then(m => m.DataRepair))
const AutoBackupCard = lazyPage(() => import('./components/AutoBackupCard').then(m => m.AutoBackupCard))
const Settings = lazyPage(() => import('./components/Settings').then(m => m.Settings))
const LedgerApp = lazyPage(() => import('./components/ledger/LedgerApp').then(m => m.LedgerApp))
const AdvisorChat = lazyPage(() => import('./components/AdvisorChat').then(m => m.AdvisorChat))

const PAGE_PARTS: Record<AppView, { preload: () => void }[]> = {
  overview: [Dashboard, Inventory, MarketRegimeCard, UpcomingEvents],
  diversification: [DiversificationPage],
  returns: [ReturnsPage],
  strategy: [StrategyPage],
  news: [NewsPage],
  transactions: [TransactionForm, TransactionList, StatementImport],
  journal: [ReviewRoutineBar, ThesesPanel, CalendarPanel],
  settings: [TradeRulesSettings, DataRepair, AutoBackupCard, Settings],
}
const preloadPage = (id: string) => (id in PAGE_PARTS ? PAGE_PARTS[id as AppView] : [LedgerApp]).forEach(p => p.preload())

// The page this browser was on starts loading now, not after the data arrives
try {
  const stored = (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null')
  preloadPage(stored('sduck_mode') === 'ledger' ? 'ledger' : resolveView(stored('sduck_view') ?? 'overview'))
} catch { /* loaded when rendered */ }

/** Detected splits already announced this session (DataRepair keeps listing them). */
const announcedSplits = new Set<string>()
/** Due fixed income / expenses already announced this session (the 固定收支 page keeps listing them) */
const announcedRecurring = new Set<string>()
/** Pending dividends already announced this session (the overview card keeps listing them). */
const announcedDividends = new Set<string>()
/** Bond coupons are generated over this many days back, so a recorded coupon
 *  finds its own event before the inbox's 60-day lookback applies. */
const COUPON_HISTORY_DAYS = 400
const couponEventsUpTo = (bonds: Bond[], today: string) =>
  bondCouponEvents(bonds, localISODate(new Date(Date.parse(today) - COUPON_HISTORY_DAYS * 86400000)), today)
/** Dismissals older than this are dropped from settings; the lookback window is far shorter. */
const DISMISSED_KEEP_MS = 365 * 86400000

/** Prices older than this are refreshed automatically when the app opens. */
const AUTO_REFRESH_AFTER_MS = 15 * 60 * 1000
const UNDO_MS = 6000
const TYPE_LABEL: Record<Transaction['type'], string> = { BUY: '買入', SELL: '賣出', DIVIDEND: '股利', DEPOSIT: '入金', WITHDRAW: '出金' }

/** The same frame index.html draws, so nothing moves while the data loads. */
const BootFrame = () => (
  <div className="boot" role="status" aria-label="正在讀取本機資料庫">
    <div className="boot-side"><i style={{ width: 120, marginBottom: 28 }} /><i /><i /><i /><i /><i /></div>
    <div className="boot-main"><i style={{ height: 300 }} /><i style={{ height: 180 }} /><i style={{ height: 240 }} /></div>
  </div>
)

/** Loads the SQLite store (via the local server) before the app renders. */
function App() {
  const { status, error } = useStoreStatus()
  // Cached series and tables (IndexedDB) are read synchronously by the hooks, so load them before rendering
  const [cacheReady, setCacheReady] = useState(false)

  useEffect(() => {
    // Theme comes from the database; until it loads, use this browser's mirror
    try { document.documentElement.classList.toggle('dark', localStorage.getItem('sduck_theme') === 'true') } catch { /* ignore */ }
    loadStore()
    // Never wait long for a cache: the app works without it
    Promise.race([hydratePersistCache(), new Promise(resolve => setTimeout(resolve, 1500))]).then(() => setCacheReady(true))
    return startSync()
  }, [])

  if (status === 'ready' && cacheReady) return <PortfolioApp />

  if (status !== 'error') return <BootFrame />

  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      {(
        <div className="max-w-md w-full bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6 space-y-3 text-sm">
          <h1 className="text-lg font-bold">無法連線到本機資料庫</h1>
          <p className="text-gray-600 dark:text-gray-300">
            交易資料存在 <code>data/sduck.db</code>，需要透過本機 server 讀取。請確認 <code>npm start</code> 或 <code>npm run dev</code> 正在執行，再重試。
          </p>
          <div className="text-xs font-mono text-red-500 bg-gray-100 dark:bg-gray-900 rounded p-2 break-all">{error}</div>
          <Button onClick={() => loadStore()}>重試</Button>
        </div>
      )}
    </div>
  )
}

function PortfolioApp() {
  // Everything lives in the shared SQLite store except the current view,
  // which is per tab
  const [darkMode, setDarkMode] = useSetting('dark_mode')
  const [colorMode, setColorMode] = useSetting('color_mode')
  const [storedView, setView] = useLocalStorage<string>('sduck_view', 'overview');
  const view = resolveView(storedView);
  // Two modes: investments and day-to-day bookkeeping, each with its own pages (per tab)
  const [mode, setMode] = useLocalStorage<AppMode>('sduck_mode', 'invest');
  const [ledgerView, setLedgerView] = useLocalStorage<LedgerView>('sduck_ledger_view', 'ledger_overview');
  const [ledgerEntries] = useCollection('ledgerEntries');
  const [ledgerAccounts] = useCollection('ledgerAccounts');
  const [ledgerRecurring] = useCollection('ledgerRecurring');
  // Fixed income / expenses that came due: ask once per session, whichever mode is open
  useEffect(() => {
    const fresh = pendingRecurring(ledgerRecurring, localISODate()).filter(p => !announcedRecurring.has(p.id));
    if (fresh.length === 0) return;
    fresh.forEach(p => announcedRecurring.add(p.id));
    // These two pages already list them
    if (mode === 'ledger' && (ledgerView === 'ledger_overview' || ledgerView === 'ledger_recurring')) return;
    notify(`有 ${fresh.length} 筆固定收支到期，要記錄嗎？`, {
      kind: 'info',
      duration: 0,
      details: fresh.slice(0, 5).map(p => `${p.date} ${p.rule.name}`),
      action: { label: '查看', onClick: () => { setMode('ledger'); setLedgerView('ledger_recurring'); } },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- where the user is only matters when something is due
  }, [ledgerRecurring, setMode, setLedgerView]);
  /** The settlement account an automatic trade (dividend, bond redemption) uses: the last one used in that currency */
  const autoSettlement = useCallback((t: Pick<Transaction, 'market' | 'settlement'>) => {
    const data = getStoreData()
    if (!data.settings.auto_cash) return {}
    const id = defaultSettlementAccount(data.trades, data.ledgerAccounts, settlementCurrency(t), data.ledgerEntries)
    return id ? { settlementAccountId: id } : {}
  }, [])
  // Per browser: depends on the screen it's shown on
  const [sidebarCollapsed, setSidebarCollapsed] = useLocalStorage<boolean>('sduck_sidebar_collapsed', false);
  // Per browser on purpose: it's about who can see this screen right now
  const [hideAmounts, setHideAmounts] = useLocalStorage<boolean>('sduck_hide_amounts', false);
  const amounts = amountFormatter(hideAmounts);
  const [transactions, setTransactions] = useCollection('trades')
  const [dailyNotes, setDailyNotes] = useCollection('journalNotes')
  const [splits] = useCollection('splits')
  const [bonds, setBonds] = useCollection('bonds')
  const [, setTheses] = useCollection('theses')
  // Bonds have no market quotes, dividends or splits: keep them out of every market-data fetch
  const bondTickers = useMemo(() => new Set(bonds.map(b => b.ticker)), [bonds])
  const marketTrades = useMemo(() => transactions.filter(t => !bondTickers.has(t.ticker)), [transactions, bondTickers])
  const [dividendDismissed, setDividendDismissed] = useSetting('dividend_dismissed')
  const [lastSettlement] = useSetting('last_settlement')
  const [autoCash] = useSetting('auto_cash')
  const [dividendEvents, setDividendEvents] = useState<DividendEvent[]>([])
  const [prices, setPrices] = useSetting('prices')
  const [prevClose, setPrevClose] = useSetting('prev_close')
  const [lastRefresh, setLastRefresh] = useSetting('last_refresh')
  const [fxRate, setFxRate] = useSetting('fx_usd') // TWD per USD
  const [fxRateJPY, setFxRateJPY] = useSetting('fx_jpy') // TWD per JPY
  const [manualCashTWD, setManualCashTWD] = useSetting('cash_twd')
  const [manualCashUSD, setManualCashUSD] = useSetting('cash_usd')
  const [manualCashJPY, setManualCashJPY] = useSetting('cash_jpy')
  const [riskFree, setRiskFree] = useSetting('risk_free')
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [staleTickers, setStaleTickers] = useState<string[]>([]);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [tradeDraft, setTradeDraft] = useState<TradeTarget | null>(null);
  const clearTradeDraft = useCallback(() => setTradeDraft(null), []);
  // The calendar drawer any investment page can open (calendarBus)
  const [calendar, setCalendar] = useState<{ open: boolean; date?: string }>({ open: false });
  useEffect(() => {
    const onOpen = (e: Event) => setCalendar({ open: true, date: (e as CustomEvent<{ date?: string }>).detail?.date });
    window.addEventListener(OPEN_CALENDAR_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CALENDAR_EVENT, onOpen);
  }, [])
  const closeCalendar = useCallback(() => setCalendar({ open: false }), [])

  // Thesis forms live on 日曆與日誌; other pages ask for one through the bus
  useEffect(() => {
    const onRequest = (e: Event) => {
      const request = (e as CustomEvent<ThesisRequest>).detail;
      setMode('invest');
      setView('journal');
      setTimeout(() => forwardThesisRequest(request), 120);
    };
    window.addEventListener(REQUEST_THESIS_EVENT, onRequest);
    return () => window.removeEventListener(REQUEST_THESIS_EVENT, onRequest);
  }, [setMode, setView])

  useEffect(() => {
    // Free text (AI replies, journal) can't be masked number by number; CSS blurs it
    document.documentElement.classList.toggle('privacy-on', hideAmounts)
  }, [hideAmounts])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', darkMode ? '#111615' : '#f5f7f6')
    try { localStorage.setItem('sduck_theme', String(darkMode)) } catch { /* mirror only */ }
  }, [darkMode])

  useEffect(() => {
    document.documentElement.classList.toggle('mode-ledger', mode === 'ledger')
  }, [mode])

  // Once this page is up, fetch the other pages' code so switching is instant
  useEffect(() => {
    const load = () => {
      Object.keys(PAGE_PARTS).forEach(preloadPage)
      LedgerApp.preload()
      CalendarDrawer.preload()
    }
    if (!('requestIdleCallback' in window)) { const t = setTimeout(load, 2500); return () => clearTimeout(t) }
    const id = requestIdleCallback(load, { timeout: 6000 })
    return () => cancelIdleCallback(id)
  }, [])

  const fx = useMemo(() => ({ USD: fxRate, JPY: fxRateJPY }), [fxRate, fxRateJPY]);
  const allLedgerEntries = useMemo(
    () => buildLedgerEntries({ entries: ledgerEntries, accounts: ledgerAccounts, trades: transactions }),
    [ledgerEntries, ledgerAccounts, transactions],
  );
  const ledgerBalances = useMemo(
    () => accountBalances(ledgerAccounts, allLedgerEntries, fx),
    [ledgerAccounts, allLedgerEntries, fx],
  );
  const ledgerCash = useMemo(
    () => cashFromBalances(ledgerAccounts, ledgerBalances),
    [ledgerAccounts, ledgerBalances],
  );
  const cashTWD = ledgerCash ? ledgerCash.TWD : manualCashTWD;
  const cashUSD = ledgerCash ? ledgerCash.USD : manualCashUSD;
  const cashJPY = ledgerCash ? ledgerCash.JPY : manualCashJPY;

  // Keep settings.cash_* mirrored when ledger cash + bank accounts are the source of truth
  useEffect(() => {
    if (!ledgerCash) return;
    if (Math.abs(ledgerCash.TWD - manualCashTWD) >= 0.005) setManualCashTWD(ledgerCash.TWD);
    if (Math.abs(ledgerCash.USD - manualCashUSD) >= 0.005) setManualCashUSD(ledgerCash.USD);
    if (Math.abs(ledgerCash.JPY - manualCashJPY) >= 0.005) setManualCashJPY(ledgerCash.JPY);
  }, [ledgerCash, manualCashTWD, manualCashUSD, manualCashJPY, setManualCashTWD, setManualCashUSD, setManualCashJPY]);

  // Trades restated in today's shares (after stock splits) for everything that
  // compares them with current quotes; lists and forms keep the recorded values
  const currentShareTrades = useMemo(() => adjustForSplits(transactions, splits), [transactions, splits]);
  const portfolioSummary = usePortfolioCalculation(currentShareTrades, prices, fxRate, fxRateJPY, cashTWD, cashUSD, cashJPY);

  /** Manual cash, used only while the ledger has no cash / bank accounts (otherwise it is read-only and comes from them) */
  const handleUpdateCash = useCallback((currency: 'TWD' | 'USD' | 'JPY', value: number) => {
    if (ledgerCash) return;
    if (currency === 'USD') setManualCashUSD(value);
    else if (currency === 'JPY') setManualCashJPY(value);
    else setManualCashTWD(value);
  }, [ledgerCash, setManualCashTWD, setManualCashUSD, setManualCashJPY])

  /** `silent`: the automatic refresh on open only speaks up about problems. */
  const handleRefreshData = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    setIsRefreshing(true);
    try {
      // Mark cache expired (keeps last-good data available as stale fallback)
      expireCache();

      // Unique quotable tickers (legacy cash records have none)
      const seen = new Map<string, Transaction['market']>();
      marketTrades.forEach(t => {
        if (t.type === 'DEPOSIT' || t.type === 'WITHDRAW' || t.ticker === 'CASH') return;
        if (!seen.has(t.ticker)) seen.set(t.ticker, t.market);
      });

      // FX rates (JPY→TWD via cross-rate) and quotes together; failed tickers keep their previous price
      const [newFxUSD, newFxJPY, batch] = await Promise.all([
        fetchExchangeRate('TWD=X'),
        fetchExchangeRate('JPYTWD=X'),
        fetchBatchPrices(Array.from(seen, ([ticker, market]) => ({ ticker, market }))),
      ]);
      if (newFxUSD) setFxRate(newFxUSD);
      if (newFxJPY) setFxRateJPY(newFxJPY);
      const fxFailed = !newFxUSD && !newFxJPY;

      setPrices(prev => ({ ...prev, ...batch.prices }));
      setPrevClose(prev => ({ ...prev, ...batch.prevClose }));
      setStaleTickers(batch.stale);

      // Ex-dividend dates that passed on held positions → offer to record them
      fetchDividendEvents(marketTrades).then(events => {
        setDividendEvents(events);
        const data = getStoreData();
        const pending = pendingDividends({ events: [...events, ...couponEventsUpTo(data.bonds, localISODate())], trades: data.trades, splits: data.splits, dismissed: data.settings.dividend_dismissed ?? {}, today: localISODate() });
        const fresh = pending.filter(p => !announcedDividends.has(p.id));
        if (fresh.length === 0) return;
        fresh.forEach(p => announcedDividends.add(p.id));
        notify(`有 ${fresh.length} 筆${fresh.every(p => p.kind === 'coupon') ? '債券配息' : '除息'}待記帳：${fresh.map(p => `${p.ticker}（${p.exDate}）`).join('、')}`, {
          kind: 'info',
          duration: 0,
          action: { label: '查看', onClick: () => { setView('returns'); setTimeout(() => document.getElementById('dividend-inbox')?.scrollIntoView({ behavior: 'smooth' }), 100) } },
        });
      }).catch(error => console.warn('[dividends] detection failed', error));

      // Splits the quotes already reflect but the trades don't (JP, from Yahoo!ファイナンス)
      detectSplits(marketTrades, getStoreData().splits).then(found => {
        const fresh = found.filter(s => !announcedSplits.has(`${s.ticker}|${s.date}`));
        if (fresh.length === 0) return;
        fresh.forEach(s => announcedSplits.add(`${s.ticker}|${s.date}`));
        notify(`偵測到股票分割：${fresh.map(s => `${s.ticker}（${s.date}，${formatRatio(s.ratio)}）`).join('、')}`, {
          kind: 'warning',
          details: ['報價已是分割後的價格，但你分割前的交易還是舊股數，持股與損益會失真', '到「資料與設定」的資料修復確認套用'],
          duration: 0,
          action: { label: '前往確認', onClick: () => setView('settings') },
        });
      }).catch(error => console.warn('[splits] detection failed', error));
      setLastRefresh(Date.now());

      const successCount = Object.keys(batch.prices).length;
      const issues: string[] = [];
      if (fxFailed) issues.push('匯率更新失敗，沿用上次數值');
      if (batch.stale.length > 0) issues.push(`快取舊價（資料源限流中）：${batch.stale.join('、')}`);
      if (batch.errors.length > 0) issues.push(`更新失敗：${batch.errors.join('、')}`);

      if (issues.length > 0) {
        notify(`已更新 ${successCount} 檔價格，${issues.length} 項問題`, { kind: 'warning', details: issues, duration: 8000 });
      } else if (!silent) {
        notify(`已更新 ${successCount} 檔價格與匯率`, { kind: 'success' });
      }
    } catch (error) {
      console.error('Failed to refresh data', error);
      notify('更新失敗，請確認網路連線與 dev server 是否正常。', { kind: 'error' });
    } finally {
      setIsRefreshing(false);
    }
  }, [marketTrades, setFxRate, setFxRateJPY, setPrices, setPrevClose, setLastRefresh, setView])

  // Refresh once on open when the stored prices are stale
  const autoRefreshed = useRef(false);
  useEffect(() => {
    if (autoRefreshed.current) return;
    autoRefreshed.current = true;
    if (transactions.length > 0 && Date.now() - lastRefresh > AUTO_REFRESH_AFTER_MS) {
      handleRefreshData({ silent: true });
    } else if (transactions.length > 0) {
      // No refresh due: still load ex-dividend events for the inbox (cached server-side)
      fetchDividendEvents(marketTrades).then(setDividendEvents).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount
  }, []);

  const pendingDividendList = useMemo(
    () => {
      const today = localISODate();
      return pendingDividends({ events: [...dividendEvents, ...couponEventsUpTo(bonds, today)], trades: transactions, splits, dismissed: dividendDismissed, today });
    },
    [dividendEvents, bonds, transactions, splits, dividendDismissed]
  );

  const handleDismissDividend = useCallback((item: PendingDividend) => {
    const now = Date.now();
    setDividendDismissed(prev => Object.fromEntries([
      ...Object.entries(prev).filter(([, at]) => now - at < DISMISSED_KEEP_MS),
      [item.id, now],
    ]));
    notify(`已忽略 ${item.ticker} ${item.exDate} 的${item.kind === 'coupon' ? '配息' : '除息'}`, { kind: 'info' });
  }, [setDividendDismissed]);

  // Trades flagged cashApplied move the cash balances when no ledger cash/bank accounts exist;
  // when ledger accounts exist, cash is derived directly from ledgerBalances (including settled trades)
  const applyCash = useCallback((deltas: CashDeltas) => {
    if (getStoreData().ledgerAccounts.some(isCashOrBankAccount)) return;
    for (const [key, delta] of Object.entries(deltas) as [CashKey, number][]) {
      updateSetting(key, prev => applyDelta(prev, delta))
    }
  }, [])

  const handleAddTransaction = useCallback((tx: Transaction) => {
    const heldBefore = getStoreData().trades
      .filter(t => t.market === tx.market && t.ticker === tx.ticker)
      .reduce((s, t) => s + (t.type === 'BUY' ? t.quantity : t.type === 'SELL' ? -t.quantity : 0), 0)
    setTransactions((prev) => [...prev, tx])
    applyCash(cashDelta(null, tx))
    setPrices(prev => (prev[tx.ticker] ? prev : { ...prev, [tx.ticker]: tx.price }))
    // A thesis waiting for a buy, or one whose position was just sold out: ask, never change it silently
    const thesis = openThesisFor(getStoreData().theses, tx.market, tx.ticker)
    if (!thesis) return
    if (tx.type === 'BUY' && thesis.status !== 'active') {
      notify(`${tx.ticker} 有一個「${thesis.status === 'idea' ? '想法' : '觀察中'}」的論點，要轉為持有中嗎？`, {
        kind: 'info', duration: 0,
        action: { label: '轉為持有中', onClick: () => setTheses(prev => prev.map(t => (t.id === thesis.id ? transitionThesis(t, 'active', tx.date) : t))) },
      })
    } else if (tx.type === 'SELL' && heldBefore > 0 && heldBefore - tx.quantity <= 1e-6 && thesis.status === 'active') {
      notify(`${tx.ticker} 已全部賣出：寫下這個論點的結果與教訓？`, {
        kind: 'info', duration: 0,
        action: { label: '結案', onClick: () => openThesis({ action: 'close', id: thesis.id }) },
      })
    }
  }, [setTransactions, setPrices, applyCash, setTheses])

  /** Trade-date FX: today's rate for recent dates, else the historical one. */
  const rateOn = useCallback(async (market: Transaction['market'], date: string) => {
    if (market === 'TW') return 1;
    const current = market === 'JP' ? fxRateJPY : fxRate;
    const daysAgo = (Date.parse(localISODate()) - Date.parse(date)) / 86400000;
    return daysAgo <= 3 ? current : (await fetchHistoricalExchangeRate(date, fxSymbolFor(market))) ?? current;
  }, [fxRate, fxRateJPY]);

  const handleRecordDividend = useCallback(async (item: PendingDividend, draft: DividendDraft) => {
    const exchangeRate = await rateOn(item.market, draft.date);
    const coupon = item.kind === 'coupon';
    handleAddTransaction({
      id: generateId(),
      createdAt: Date.now(),
      date: draft.date,
      type: 'DIVIDEND',
      market: item.market,
      ticker: item.ticker,
      price: draft.cashPerShare,
      quantity: draft.shares,
      fee: draft.fee,
      tax: draft.tax,
      exchangeRate,
      note: coupon ? `債券配息 ${item.exDate}（依債券條件）` : `除息 ${item.exDate}（自動偵測）`,
      ...(item.market !== 'TW' ? { settlement: lastSettlement } : {}),
      cashApplied: autoCash,
      ...autoSettlement({ market: item.market, settlement: item.market !== 'TW' ? lastSettlement : undefined }),
    });
    notify(`已記帳 ${item.ticker} ${coupon ? '利息' : '股利'}`, { kind: 'success' });
  }, [handleAddTransaction, rateOn, lastSettlement, autoCash, autoSettlement]);

  const handleSaveBond = useCallback((bond: Bond) => {
    setBonds(prev => [...prev.filter(b => b.id !== bond.id), bond]);
  }, [setBonds]);

  /** A matured bond still held: record the principal coming back (a sell at 100). */
  const handleRedeemBond = useCallback(async (bond: Bond, face: number) => {
    const date = bond.maturity;
    handleAddTransaction({
      id: generateId(),
      createdAt: Date.now(),
      date,
      type: 'SELL',
      market: bond.market,
      ticker: bond.ticker,
      price: 1,
      quantity: face,
      fee: 0,
      tax: 0,
      exchangeRate: await rateOn(bond.market, date),
      note: '到期還本',
      ...(bond.market !== 'TW' ? { settlement: lastSettlement } : {}),
      cashApplied: autoCash,
      ...autoSettlement({ market: bond.market, settlement: bond.market !== 'TW' ? lastSettlement : undefined }),
    });
    notify(`已記帳 ${bond.ticker} 到期還本`, { kind: 'success' });
  }, [handleAddTransaction, rateOn, lastSettlement, autoCash, autoSettlement]);

  const handleImportParsedTransactions = useCallback((txs: Transaction[]) => {
    setTransactions(prev => [...prev, ...txs]);
    setPrices(prev => {
      const next = { ...prev };
      txs.forEach(tx => { if (!next[tx.ticker]) next[tx.ticker] = tx.price; });
      return next;
    });
  }, [setTransactions, setPrices])

  const handleDeleteTransaction = useCallback((id: string) => {
    const removed = transactions.find(t => t.id === id);
    if (!removed) return;
    setTransactions((prev) => prev.filter(t => t.id !== id));
    applyCash(cashDelta(removed, null));
    notify(`已刪除 ${removed.date} ${TYPE_LABEL[removed.type]} ${removed.ticker}${removed.cashApplied || removed.settlementAccountId ? '，現金已退回' : ''}`, {
      kind: 'info',
      duration: UNDO_MS,
      action: {
        label: '復原',
        onClick: () => {
          if (getStoreData().trades.some(t => t.id === id)) return;
          setTransactions(prev => [...prev, removed]);
          applyCash(cashDelta(null, removed));
        },
      },
    });
  }, [transactions, setTransactions, applyCash])

  const handleEditTransaction = useCallback((tx: Transaction) => {
    setEditingTransaction(tx);
    // Scroll to the form
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [])

  const handleUpdateTransaction = useCallback((updatedTx: Transaction) => {
    const before = getStoreData().trades.find(t => t.id === updatedTx.id) ?? null;
    setTransactions((prev) => prev.map(t => t.id === updatedTx.id ? updatedTx : t));
    applyCash(cashDelta(before, updatedTx));
    setEditingTransaction(null);
  }, [setTransactions, applyCash])

  const handleUpdateTransactions = useCallback((updatedTxs: Transaction[]) => {
    const current = new Map(getStoreData().trades.map(t => [t.id, t]));
    const byId = new Map(updatedTxs.map(t => [t.id, t]));
    setTransactions((prev) => prev.map(t => byId.get(t.id) ?? t));
    applyCash(mergeDeltas(updatedTxs.map(t => cashDelta(current.get(t.id) ?? null, t))));
  }, [setTransactions, applyCash])

  const handleCancelEdit = useCallback(() => {
    setEditingTransaction(null);
  }, [])

  const handleSaveNote = useCallback((note: DailyNote) => {
    setDailyNotes(prev => {
      const idx = prev.findIndex(n => n.id === note.id);
      if (idx >= 0) {
        const updated = [...prev];
        updated[idx] = note;
        return updated;
      }
      return [...prev, note];
    });
  }, [setDailyNotes])

  const handleUpdatePrice = useCallback((ticker: string, price: number) => {
    if (!Number.isFinite(price) || price <= 0) return;
    setPrices((prev) => ({ ...prev, [ticker]: price }))
  }, [setPrices])

  const handleImport = useCallback(async (backup: ParsedBackup) => {
    try {
      if (backup.kind === 'legacy') {
        // Old backups only held trades: keep the journal and settings
        await importStore({ trades: backup.transactions, journalNotes: dailyNotes, settings: {} })
      } else {
        await importStore(importFromBackup(backup.data))
      }
      notify('備份已還原', { kind: 'success' })
    } catch (error) {
      notify('還原失敗，資料庫內容未變更', { kind: 'error', details: [error instanceof Error ? error.message : String(error)] })
    }
  }, [dailyNotes])

  const handleExport = useCallback(() => {
    downloadJSON(backupFromSnapshot(getStoreData()), `sduck_backup_${localISODate()}.json`)
  }, [])

  const handleExportCSV = useCallback(() => {
    const headers = ['Ticker/company', 'Transaction type', 'Date', 'Shares', 'Price'];
    const rows = transactions.map(t => {
      const ticker = `${t.market}:${t.ticker}`;
      const type = t.type.charAt(0).toUpperCase() + t.type.slice(1).toLowerCase();
      const date = t.date.replace(/-/g, '/'); // YYYY-MM-DD -> YYYY/MM/DD
      return [ticker, type, date, t.quantity, t.price].join(',');
    });

    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `transactions_${localISODate()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [transactions]);

  const handleReset = useCallback(() => {
    resetStore().catch(error => {
      notify('重置失敗', { kind: 'error', details: [error instanceof Error ? error.message : String(error)] })
    })
  }, [])

  const theme = useMemo(() => ({ darkMode, colorMode }), [darkMode, colorMode])

  const navItems: NavItem[] = mode === 'ledger' ? LEDGER_NAV : INVEST_NAV;
  const currentView: string = mode === 'ledger' ? ledgerView : view;
  const goTo = useCallback((to: AppMode, id: string) => {
    setMode(to);
    if (to === 'ledger') setLedgerView(id as LedgerView); else setView(id);
    window.scrollTo({ top: 0 });
  }, [setMode, setLedgerView, setView]);
  const go = (id: string) => goTo(mode, id);
  /** From the ledger's checks: an existing trade to edit, or a new one filled in */
  const handleOpenTrade = useCallback((target: TradeTarget | { id: string }) => {
    if ('id' in target) {
      const found = getStoreData().trades.find(t => t.id === target.id);
      if (!found) return;
      setEditingTransaction(found);
    } else {
      setEditingTransaction(null);
      setTradeDraft(target);
    }
    goTo('invest', 'transactions');
  }, [goTo]);
  const [autoBackup] = useSetting('auto_backup');
  useBackupWatch(autoBackup.enabled, () => goTo('invest', 'settings'));
  const activeNav = navItems.find(n => n.id === currentView) ?? navItems[0];
  // Ledger net worth adds the stock side: holdings by market, and the stock mode's cash (only when not already using ledger cash)
  const stockSide: StockSide = useMemo(() => {
    const byMarket: Partial<Record<Market, number>> = {};
    for (const h of portfolioSummary.holdings) byMarket[h.market] = (byMarket[h.market] ?? 0) + h.marketValueTWD;
    // Ledger cash/bank accounts already are that cash; without them, the stock mode's cash counts
    return { byMarket, cashTWD: ledgerCash ? 0 : portfolioSummary.totalCashInTWD };
  }, [portfolioSummary, ledgerCash]);
  const ledgerMonth = useMemo(() => (mode === 'ledger'
    ? monthStats(allLedgerEntries, fx, localTime().slice(0, 7))
    : null), [mode, allLedgerEntries, fx]);
  const totalPL = portfolioSummary.totalPLTWD;
  const lastRefreshLabel = lastRefresh > 0
    ? new Date(lastRefresh).toLocaleString('zh-TW', localISODate(new Date(lastRefresh)) === localISODate()
      ? { hour: '2-digit', minute: '2-digit', hour12: false }
      : { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    : null;

  const commands = useMemo((): Command[] => {
    const pages = (m: AppMode, items: NavItem[]) => items.map(n => ({
      id: n.id, label: n.label, keywords: n.hint, group: `${MODE_LABEL[m]}頁面`, icon: n.icon, run: () => goTo(m, n.id),
    }));
    const [here, there] = mode === 'ledger'
      ? [pages('ledger', LEDGER_NAV), pages('invest', INVEST_NAV)]
      : [pages('invest', INVEST_NAV), pages('ledger', LEDGER_NAV)];
    const newEntry = () => {
      const wait = mode === 'ledger' ? 0 : 150; // the ledger has to mount before it can listen
      if (wait) setMode('ledger');
      setTimeout(() => window.dispatchEvent(new Event(NEW_ENTRY_EVENT)), wait);
    };
    return [
      ...here,
      { id: 'act-trade', label: '新增交易', group: '動作', icon: Plus, run: () => goTo('invest', 'transactions') },
      { id: 'act-trade-import', label: '匯入股票交易紀錄', keywords: '對帳單 券商 成交 CSV Excel PDF', group: '動作', icon: FileUp, run: () => { goTo('invest', 'transactions'); openTradeImport(); } },
      { id: 'act-entry', label: '記一筆收支', group: '動作', icon: Plus, run: newEntry },
      { id: 'act-check-holdings', label: '用庫存市值表對帳', keywords: '券商 庫存 持股 對帳 檢查', group: '動作', icon: ShieldCheck, onlyWhenSearching: true, run: () => { requestCheck('holdings'); goTo('ledger', 'ledger_checks'); } },
      { id: 'act-check-bank', label: '用存摺對帳', keywords: '銀行 明細 對帳 檢查', group: '動作', icon: ShieldCheck, onlyWhenSearching: true, run: () => { requestCheck('bank'); goTo('ledger', 'ledger_checks'); } },
      { id: 'act-refresh', label: '更新報價與匯率', group: '動作', icon: RefreshCw, run: () => { handleRefreshData(); } },
      { id: 'act-calendar', label: '開啟日曆', group: '動作', icon: CalendarDays, onlyWhenSearching: true, run: () => { setMode('invest'); openCalendar(); } },
      { id: 'act-privacy', label: hideAmounts ? '顯示金額' : '隱藏金額', group: '動作', icon: Eye, onlyWhenSearching: true, run: () => setHideAmounts(v => !v) },
      { id: 'act-dark', label: darkMode ? '切換為淺色' : '切換為深色', keywords: 'dark light 外觀', group: '動作', icon: SunMoon, onlyWhenSearching: true, run: () => setDarkMode(v => !v) },
      { id: 'act-color', label: colorMode === 'TW' ? '改為綠漲紅跌' : '改為紅漲綠跌', keywords: '漲跌顏色', group: '動作', icon: Palette, onlyWhenSearching: true, run: () => setColorMode(v => (v === 'TW' ? 'US' : 'TW')) },
      { id: 'act-export', label: '匯出備份', keywords: 'backup json', group: '動作', icon: CloudDownload, onlyWhenSearching: true, run: handleExport },
      { id: 'act-csv', label: '匯出交易 CSV', group: '動作', icon: FileDown, onlyWhenSearching: true, run: handleExportCSV },
      ...there.map(c => ({ ...c, onlyWhenSearching: true })),
      ...portfolioSummary.holdings.map(h => ({
        id: `h-${h.market}-${h.ticker}`, label: h.ticker, detail: getStockName(h.market, h.ticker), group: '持股', onlyWhenSearching: true,
        run: () => { goTo('invest', 'overview'); openHolding(h.ticker); },
      })),
    ];
  }, [mode, goTo, setMode, handleRefreshData, hideAmounts, setHideAmounts, darkMode, setDarkMode, colorMode, setColorMode, handleExport, handleExportCSV, portfolioSummary.holdings]);

  return (
    <ThemeContext.Provider value={theme}>
    <PrivacyContext.Provider value={hideAmounts}>
    <div className="min-h-screen flex">
      <Sidebar
        mode={mode}
        onMode={setMode}
        items={navItems}
        current={currentView}
        onNavigate={go}
        onIntent={preloadPage}
        collapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed(c => !c)}
        footer={mode === 'invest' ? (
          <>
            <div className="text-xs text-gray-500 dark:text-gray-400">總淨值</div>
            <div className="text-lg font-semibold tabular-nums">{amounts.money(portfolioSummary.totalNetWorthTWD, 'TWD')}</div>
            <div className={`text-xs tabular-nums ${getColorClass(totalPL, colorMode)}`}>{amounts.signedMoney(totalPL, 'TWD')}</div>
          </>
        ) : ledgerMonth && (
          <>
            <div className="text-xs text-gray-500 dark:text-gray-400">本月支出</div>
            <div className="text-lg font-semibold tabular-nums">{amounts.money(ledgerMonth.spent, 'TWD')}</div>
            <div className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">收入 {amounts.money(ledgerMonth.income, 'TWD')}</div>
          </>
        )}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <Topbar
          mode={mode}
          onMode={setMode}
          title={activeNav.label}
          onNewEntry={() => window.dispatchEvent(new Event(NEW_ENTRY_EVENT))}
          onCalendar={() => openCalendar()}
          refresh={{ run: () => { handleRefreshData(); }, busy: isRefreshing, lastLabel: lastRefreshLabel }}
          fx={{ USD: fxRate, JPY: fxRateJPY, setUSD: setFxRate, setJPY: setFxRateJPY }}
          hideAmounts={hideAmounts}
          onHideAmounts={() => setHideAmounts(v => !v)}
          darkMode={darkMode}
          onDarkMode={setDarkMode}
          colorMode={colorMode}
          onColorMode={setColorMode}
        />

        <main className="flex-1 w-full max-w-[1600px] px-4 sm:px-6 lg:px-8 pt-1 pb-28 lg:pb-12 space-y-6">
          <Suspense fallback={<PageSkeleton />}>
          {mode === 'ledger' ? <LedgerApp view={ledgerView} onNavigate={setLedgerView} stock={stockSide} entries={allLedgerEntries} balances={ledgerBalances} fx={fx} onDeleteTrade={handleDeleteTransaction} onOpenTrade={handleOpenTrade} /> : (<>
          {view === 'overview' && (
            <>
              <Dashboard
                summary={portfolioSummary}
                transactions={currentShareTrades}
                prevClose={prevClose}
                onUpdateCash={handleUpdateCash}
                hasLedgerCash={ledgerCash !== null}
                onOpenLedgerAccounts={() => goTo('ledger', 'ledger_accounts')}
                bondTickers={bondTickers}
                onOpenRepair={() => setView('settings')}
              >
                <Inventory
                  bonds={bonds}
                  holdings={portfolioSummary.holdings}
                  transactions={currentShareTrades}
                  fx={fx}
                  prevClose={prevClose}
                  staleTickers={staleTickers}
                  riskFree={riskFree}
                  onUpdatePrice={handleUpdatePrice}
                />
              </Dashboard>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
                <MarketRegimeCard summary={portfolioSummary} bondTickers={bondTickers} />
                <UpcomingEvents holdings={portfolioSummary.holdings} currentShareTrades={currentShareTrades} fx={fx} bonds={bonds} bondTickers={bondTickers} />
              </div>

              {pendingDividendList.length > 0 && (
                <button
                  onClick={() => { setView('returns'); setTimeout(() => document.getElementById('dividend-inbox')?.scrollIntoView({ behavior: 'smooth' }), 100) }}
                  className="w-full text-left p-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 text-sm text-blue-800 dark:text-blue-200 hover:bg-blue-100 dark:hover:bg-blue-900/30"
                >
                  有 {pendingDividendList.length} 筆{pendingDividendList.every(p => p.kind === 'coupon') ? '債券配息' : '股利'}待記帳：{pendingDividendList.slice(0, 4).map(p => p.ticker).join('、')}{pendingDividendList.length > 4 ? ' 等' : ''}，到「損益與股利」記錄 →
                </button>
              )}

              {bonds.length > 0 && (
                <section id="bond-panel">
                  <BondPanel bonds={bonds} holdings={portfolioSummary.holdings} onSaveBond={handleSaveBond} onRedeem={handleRedeemBond} />
                </section>
              )}

            </>
          )}

          {view === 'diversification' && (
            <section>
              <DiversificationPage summary={portfolioSummary} transactions={currentShareTrades} riskFree={riskFree} bondTickers={bondTickers} />
            </section>
          )}

          {view === 'returns' && (
            <section>
              <ReturnsPage
                summary={portfolioSummary}
                transactions={currentShareTrades}
                bondTickers={bondTickers}
                bonds={bonds}
                riskFree={riskFree}
                dividendInbox={pendingDividendList.length > 0 && (
                  <section id="dividend-inbox">
                    <DividendInbox pending={pendingDividendList} onRecord={handleRecordDividend} onDismiss={handleDismissDividend} />
                  </section>
                )}
              />
            </section>
          )}

          {view === 'strategy' && (
            <StrategyPage summary={portfolioSummary} transactions={currentShareTrades} riskFree={riskFree} bondTickers={bondTickers} />
          )}

          {view === 'news' && (
            <section>
              <NewsPage holdings={portfolioSummary.holdings.filter(h => !bondTickers.has(h.ticker))} />
            </section>
          )}

          {view === 'transactions' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-1 space-y-6">
                <TransactionForm
                  onAddTransaction={handleAddTransaction}
                  editingTransaction={editingTransaction}
                  onUpdateTransaction={handleUpdateTransaction}
                  onCancelEdit={handleCancelEdit}
                  holdings={portfolioSummary.holdings}
                  existingTransactions={transactions}
                  ledgerAccounts={ledgerAccounts}
                  ledgerEntries={ledgerEntries}
                  ledgerBalances={ledgerBalances}
                  bonds={bonds}
                  onSaveBond={handleSaveBond}
                  netWorthTWD={portfolioSummary.totalNetWorthTWD}
                  realizedEvents={portfolioSummary.realizedEvents}
                  draft={tradeDraft}
                  onDraftUsed={clearTradeDraft}
                />
                <StatementImport existingTransactions={transactions} onImportTransactions={handleImportParsedTransactions} />
              </div>
              <div className="lg:col-span-2">
                <TransactionList
                  transactions={transactions}
                  realizedEvents={portfolioSummary.realizedEvents}
                  bondTickers={bondTickers}
                  onDelete={handleDeleteTransaction}
                  onEdit={handleEditTransaction}
                />
              </div>
            </div>
          )}

          {view === 'journal' && (
            <div className="space-y-4">
              <ReviewRoutineBar
                summary={portfolioSummary}
                trades={currentShareTrades}
                bondTickers={bondTickers}
                onSaveNote={handleSaveNote}
              />
              <Card title="投資論點">
                <ThesesPanel holdings={portfolioSummary.holdings} trades={currentShareTrades} realizedEvents={portfolioSummary.realizedEvents} fx={fx} netWorthTWD={portfolioSummary.totalNetWorthTWD} bondTickers={bondTickers} />
              </Card>
              <Card title="日曆與日誌">
                <CalendarPanel holdings={portfolioSummary.holdings} trades={transactions} currentShareTrades={currentShareTrades} fx={fx} bondTickers={bondTickers} />
              </Card>
            </div>
          )}

          {view === 'settings' && (
            <div className="max-w-xl xl:max-w-none xl:columns-2 gap-6 [&>*]:mb-6 [&>*]:break-inside-avoid">
              <Card title="交易前檢查規則">
                <TradeRulesSettings />
              </Card>
              <Card title="匯率與分析設定">
                <div className="space-y-3">
                  {/* FX inputs live in the topbar on desktop; repeated here for mobile */}
                  {([['USD/TWD 匯率', fxRate, '0.01', setFxRate], ['JPY/TWD 匯率', fxRateJPY, '0.001', setFxRateJPY]] as const).map(([label, value, step, set]) => (
                    <div key={label} className="lg:hidden flex items-center justify-between">
                      <span className="text-sm font-medium text-gray-600 dark:text-gray-300">{label}</span>
                      <RateInput value={value} step={step} onCommit={set} label={label} className="w-28" />
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-gray-600 dark:text-gray-300">無風險利率（年，%）</div>
                      <div className="text-xs text-gray-500 dark:text-gray-400">用於 Sharpe 與 Alpha，預設 1.5%（約台灣定存利率）</div>
                    </div>
                    <RateInput
                      value={Number((riskFree * 100).toFixed(3))}
                      step="0.1"
                      onCommit={v => setRiskFree(v / 100)}
                      allowZero
                      label="無風險利率"
                    />
                  </div>
                </div>
              </Card>

              <DataRepair transactions={transactions} onUpdateTransactions={handleUpdateTransactions} onDeleteTransaction={handleDeleteTransaction} />

              <AutoBackupCard onImport={handleImport} />
              <Settings onImport={handleImport} onExport={handleExport} onExportCSV={handleExportCSV} onReset={handleReset} />
            </div>
          )}
          </>)}
          </Suspense>
        </main>
      </div>
      <MobileNav mode={mode} items={navItems} current={currentView} onNavigate={go} />
      <CommandPalette commands={commands} />

      <Suspense fallback={null}>
      {mode === 'invest' && calendar.open && (
        <CalendarDrawer
          open={calendar.open}
          date={calendar.date}
          onClose={closeCalendar}
          holdings={portfolioSummary.holdings}
          trades={transactions}
          currentShareTrades={currentShareTrades}
          fx={fx}
          bondTickers={bondTickers}
        />
      )}
        <AdvisorChat summary={portfolioSummary} transactions={transactions} mode={mode} />
      </Suspense>
      <ToastViewport />
    </div>
    </PrivacyContext.Provider>
    </ThemeContext.Provider>
  )
}

export default App
