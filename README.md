<div align="center">

<img src="public/duck.svg" width="88" alt="Sduck logo">

# Sduck

**Your investments and your daily spending in one app, stored in one file on your own machine.**

台股、美股、日股投資組合 + 生活記帳，資料只存在自己的電腦。

![React 19](https://img.shields.io/badge/React-19-4d60c0)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-4d60c0)
![SQLite](https://img.shields.io/badge/SQLite-local--first-27805f)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A5%2022.13-27805f)
![MCP server](https://img.shields.io/badge/MCP-server-e8a317)
[![MIT License](https://img.shields.io/badge/license-MIT-66716e)](LICENSE)

[Screenshots](#screenshots) · [Quick start](#getting-started) · [How it works](#how-it-works) · [All features](#all-features) · [Privacy](#privacy)

<img src="docs/screenshots/tour.gif" alt="A tour of Sduck: net worth, a stock chart with trades, the sector Sankey, a stress test, and the bookkeeping mode">

<sub>Every screenshot uses made-up demo data.</sub>

</div>

## Why Sduck

- **One net worth.** Stocks, ETFs, bonds, bank accounts and debts add up in one place. A trade shows up in the bank account that paid for it, not as spending.
- **Honest returns.** Every trade keeps its own exchange rate, so profit splits into price and FX. Performance is time-weighted and compared with the same money in an index.
- **Local first.** One SQLite file, no account, no hosted backend. Quote requests contain only ticker symbols; AI features are optional and run only when you use them.
- **Ask your own data.** An MCP server gives Claude Code the same numbers the app shows; the built-in advisor can only read them.

The interface is in Traditional Chinese (zh-TW), and many details assume a Taiwan-based user (TWSE / TPEx data, 二代健保 on dividends, TWD as the base currency).

## Screenshots

### 投資 (investments)

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/stock.webp" alt="Per-stock analysis">
<br><b>Per-stock analysis</b><br>Candles with your own buys, average cost and indicators, next to valuation, risk and your investment thesis.
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/performance.webp" alt="Actual performance">
<br><b>Actual performance</b><br>Monthly returns against an index, drawdowns, and where the profit came from.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/sankey.webp" alt="Where the money really is">
<br><b>Where the money really is</b><br>Portfolio to sector to industry to holding, looking through ETFs.
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/stress.webp" alt="Stress test">
<br><b>Stress test</b><br>What 2000, 2008, 2020 or 2022 would do to today's holdings.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/calendar.webp" alt="One calendar">
<br><b>One calendar</b><br>Notes, trades, dividends, earnings, macro releases and thesis reviews.
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/overview-dark.webp" alt="Dark mode">
<br><b>Dark mode</b><br>The overview: net worth, money put in, and the same money in the S&amp;P 500.
</td>
</tr>
</table>

### 生活記帳 (bookkeeping)

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/ledger.webp" alt="Overview">
<br><b>Overview</b><br>What is left to spend today, and net worth with stocks included.
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/ledger-calendar.webp" alt="Spending calendar">
<br><b>Spending calendar</b><br>Each day against the daily budget.
</td>
</tr>
</table>

### AI advisor

<table>
<tr>
<td width="34%" valign="top">
<img width="280" src="docs/screenshots/advisor.webp" alt="AI advisor chat answering a question about concentration">
</td>
<td valign="top">

**"Am I too concentrated? Where should next month's money go?"**

The advisor runs your local Claude Code CLI. It looks the answer up with Sduck's read-only MCP tools instead of guessing: holdings, target weights, dividend health and market state.

- No file, shell or write access from the chat.
- Uses your existing Claude login, no API key. Gemini is the alternative.
- The same tools work from Claude Code or Claude Desktop, where they can also record trades and expenses.

</td>
</tr>
</table>

## How it works

```mermaid
flowchart TB
    UI["Web app<br>React + TypeScript"]
    subgraph local["Your machine"]
        GW["API gateway<br>Vite plugin on Node.js"]
        CACHE[("Market cache<br>SQLite")]
        DB[("sduck.db<br>SQLite")]
        CC["Claude Code CLI"]
        MCP["MCP server"]
    end
    SRC["Market data<br>TWSE, Finnhub, Nasdaq ..."]
    AI["Claude / Gemini<br>optional"]
    UI <--> GW
    GW <--> CACHE
    GW <--> DB
    GW -- "advisor chat" --> CC
    CC -- "read-only tools" --> MCP
    MCP <--> DB
    GW -- "ticker symbols only" --> SRC
    GW -- "Gemini requests" --> AI
    CC -- "question + looked-up data" --> AI
```

- **Gateway:** one queue per upstream host with priorities and cooldowns. When a source fails, the next one is tried or the last good copy is shown.
- **Shared math:** the app and the MCP server use the same tested pure functions, so their numbers match.

## Requirements

- **Node.js 22.13 or newer.** The database uses the built-in `node:sqlite`, and reading PDF statements needs 22.13. Node 22 prints an ExperimentalWarning, which is harmless.
- **`curl` on your PATH.** Market data is fetched through curl subprocesses.
- **Optional:**
  - API keys: see [`.env.local.example`](.env.local.example).
  - The Claude Code CLI, logged in, for the Claude advisor.
  - The Antigravity CLI (`agy`), logged in, for Gemini without an API key.

## Getting started

```bash
git clone https://github.com/poyu1234/sduck.git
cd sduck
npm install
cp .env.local.example .env.local   # optional: add API keys
npm run dev
```

Open http://localhost:5173. Your data is created in `data/sduck.db`; turn on 自動備份 in 資料與設定, or back it up there by hand (JSON).

For everyday use, `npm start` builds the app and serves it on the same port. It opens faster than the dev server and uses the same data; run one or the other.

**The app only runs on your own machine.** Market data and the data API are served by a Vite plugin inside `npm run dev` / `npm start`, so copying `dist/` to a web server gives a page with no backend. This is intentional for a single-user local app.

Press Cmd/Ctrl+K to jump to a page, a holding or an action. Price history is kept in `node_modules/.cache/sduck-market.db`; deleting it only means downloading it again.

## All features

The sidebar switches between **投資** (investments) and **生活記帳** (bookkeeping). They share one database, so the two stay consistent:

- Stock holdings are valued from the investment side and show up in the bookkeeping net worth.
- Once you create cash or bank accounts in bookkeeping, investment cash is computed from their balances.
- A trade recorded with a settlement account (交割帳戶) appears in that account as cash moving to or from investments — not as living income or spending.

<details>
<summary><b>投資 (investments)</b></summary>

- Holdings in native currency and TWD, with the profit and loss split into price and FX parts (each trade keeps its own exchange rate). Foreign trades can be settled in TWD or from a USD / JPY account.
- Realtime prices with automatic fallbacks: TWSE for Taiwan, Finnhub for the US, Yahoo!ファイナンス for Japan, Yahoo as the last resort.
- Pages: 資產總覽, 分散與風險, 損益與股利, 策略工具, 新聞, 交易紀錄, 日曆與日誌, 資料與設定.
- Per-stock analysis in each holdings row: a candlestick chart (day / week / month, with volume) with switchable moving averages, Bollinger bands, a trend channel, your own buy / sell points, average cost, quarterly EPS, RSI and a benchmark comparison; valuation, fundamentals and risk metrics; and a P/E band chart.
- Overview: net worth over time, replayed from your own trades, against the money you put in and against the same money in an index; an allocation donut that shows each holding's weight, value and 1Y / 7D return on hover, and the next two weeks of events.
- Diversification and risk:
  - A Sankey diagram from the portfolio through sectors and industries to each holding, with ETF look-through.
  - Revenue by geography, estimated per holding by Gemini (labelled as an estimate, editable by hand).
  - Correlation between holdings (weekly returns) with the most and least correlated pairs.
  - Each holding's share of the portfolio's risk next to its share of the money.
  - A transparent 0–100 risk score, volatility, max drawdown, top-three concentration, Beta, Sharpe and Sortino against a benchmark, and per-holding bars.
- Strategy tools (策略工具):
  - Rebalancing to target weights, by trading both ways or only with new money, with a tolerance band and Taiwan fees and tax.
  - A stress test: what past crashes (2000, 2008, 2020, 2022) or your own numbers would do to today's holdings, FX included.
  - A long-term projection: thousands of random futures for a monthly contribution, and the chance of reaching a goal.
- Returns and dividends:
  - Actual performance: time-weighted return by month and year, against an index, with drawdowns.
  - A waterfall of unrealized, realized, dividend and FX P&L since inception, this year or the last year, and the biggest contributors.
  - Dividend income for the next 12 months (announced ex-dates first, then last year's payments), current yield, yield on cost, monthly history and outlook.
  - 存股健檢 (dividend health): each payer marked OK / WARN / REVIEW for a dividend cut, a payout above earnings, falling EPS, or irregular payments. It never sells anything; REVIEW means look again.
  - A performance review for the last week, this month or any period: win rate, expectancy and profit factor per sell, by market, thesis type and sector, positions closed with how long they were held, and whether the process was followed.
  - Period P&L, a trading heatmap, and a what-if simulator for positions you sold.
- One calendar for journal notes, trades, dividends, bond coupons, earnings, Taiwan investor conferences (法說會), splits, macro releases (Fed, CPI, BoJ, ECB …) and Taiwan reporting deadlines, with filters. It has its own page and a drawer any page can open.
- News from an allowlist of established news organizations only (Reuters, Bloomberg, WSJ, FT, CNBC, 中央社, 經濟日報, 工商時報, 日本経済新聞, NHK …), tagged by topic, with a daily Gemini digest.
- Corporate actions:
  - Ex-dividend detection with a "record this dividend?" inbox. Taiwan dividends come from TWSE / TPEx and US dividends from Nasdaq; Japan has no free source and is entered by hand.
  - Stock splits are recorded once on their date and applied to earlier trades, never rewritten into them.
- Individual bonds: face value and price as a % of face, accrued interest (前手息), yield to maturity, duration, coupon reminders and redemption at maturity. Terms can be looked up by ISIN / CUSIP from US Treasury Fiscal Data and OpenFIGI.
- Investment process (adapted from [claude-trading-skills](https://github.com/tradermonty/claude-trading-skills), MIT):
  - Investment theses (投資論點): why you own each position, what would prove you wrong, and when to look again. Due reviews show on the calendar; closing one records the result and what you learned. Positions are never typed twice: results come from your trades.
  - A pre-trade check in the trade form: the holding's and its sector's weight after the buy, a new position without a thesis, buying back right after a losing sell, averaging down while in doubt, a bear market, cash and stop risk. It warns, never blocks, and remembers the warnings for the review. It can also size a buy to a target weight or a stop-loss budget (Taiwan board lots).
  - Market state per market (Taiwan, US, Japan) from the index trend, with a suggested ceiling for the stock share of that market, next to your actual share.
- Broker statement import: paste or upload a statement and Gemini parses it into trades. CSV (UTF-8 or Big5), Excel and PDF (with a password too) are supported. The import only adds rows. Trades already recorded are left out: identical ones, ones a few days or a rounding apart, several fills recorded as one, and rows printed twice in the statement; you can tick any of them back in.

</details>

<details>
<summary><b>生活記帳 (bookkeeping)</b></summary>

- Accounts: cash, bank, credit card (with limit), e-wallet and investment accounts, in TWD / USD / JPY. Each account has a running balance and 對帳 (reconcile against the real balance).
- Entries: expense, income, transfer (with fee), and splitting a bill among people or a group. Amount fields take arithmetic (`120+85*2`).
- Lending and borrowing per person or group, with collect / repay, and 結清 to turn the part someone won't pay back into your own expense.
- A daily spending calendar: a monthly budget split per day, with "how much is left for today".
- 收支分析 (monthly analysis): a month's income, spending, net and saving rate; spending by category and subcategory against last month and the 3-month average, with the categories that moved most; income by category; the largest expenses; budgets; and a 12-month trend.
- Monthly overall and per-category budgets, and piggy banks (savings goals).
- Fixed income and expenses (固定收支): salary, rent, subscriptions on a weekly / monthly / yearly schedule. When one is due the app asks whether to record it — nothing is recorded on its own, and the amount can be changed first. A subscription you pay for other people too records your own share as an expense and theirs as money they owe you.
- Net worth across all accounts, debts and the stock portfolio, with a 12-month history.
- 帳務檢查 (sanity checks):
  - Impossible balances and cards over their limit.
  - Likely duplicates, including a trade's cash also recorded by hand.
  - Stale debts, frequent balance corrections and unusually large expenses.
  - Budget overruns.
  - 庫存對帳: a broker's holdings table (庫存市值表; several brokers can be added up) against the shares and average cost your trades add up to on that day, with the likely cause of each difference: a trade recorded twice, an unrecorded split or stock dividend, a missing buy or sell.
  - 存摺對帳: a bank's transaction list against one account, line by line. It finds what is missing on either side, amounts typed wrong and the difference in the balance, settles a day's trades against one line, and can record the missing lines after you check them.
- Import from the iCost app's "Income & Expense Table" CSV:
  - Transfers are paired and loans become debts.
  - Importing a newer export again only adds what is new.

</details>

<details>
<summary><b>Backup</b></summary>

- 自動備份 (資料與設定): a full JSON backup to a folder of your choice every 6 hours, day or week, while Sduck is running; a missed one is made at the next start. It keeps the newest 7 / 30 / 90 files plus the last one of each of the past 12 months, and restores from the same card.
- Pick a folder that iCloud Drive or another service syncs to have a copy elsewhere. The files are not encrypted.

</details>

<details>
<summary><b>AI (optional)</b></summary>

- **Advisor chat**: a floating chat on every page.
  - By default it asks your local [Claude Code](https://docs.claude.com/en/docs/claude-code) CLI. It uses your Claude login, and the CLI reads your data through the Sduck MCP server, read-only.
  - Gemini is the alternative when Claude Code isn't available.
- **Gemini** answers through your local [Antigravity CLI](https://antigravity.google) (`agy`) by default, with your Google login and no API key. It runs in an isolated folder with no file, shell or MCP access (web search only for the revenue-by-region estimate). The model follows the task: Gemini Neon for reviews, the advisor and revenue estimates, Gemini Helium for stock reports, statement parsing and the news digest; you can also pin one model for everything. Without agy, or when it fails, the `GEMINI_API_KEY` is used; the chat's options panel switches between the two.
- **週／月檢討 (weekly / monthly review)**: a routine that goes through the period's results and process, due theses, dividend health and market state, and ends with rules for the next period. Claude runs it with the Sduck tools; Gemini gets the same numbers when Claude isn't available. The report is saved to the journal.
- **Gemini reports**: a short report per stock built from news headlines and locally computed technical indicators.
- **Gemini estimates and digests**: revenue by geography per holding (from the latest annual reports when Google Search grounding is available), and a daily summary of the news page. Both are generated only when you press the button, and stored.
- **MCP server** (`npm run mcp`): read and write tools over the same database, for Claude Code or Claude Desktop. This repo's `.mcp.json` registers it for Claude Code.
- **Claude Code skills** (`.claude/skills/sduck-*`): the investment-process workflows (theses, dividend health, performance review, pre-trade check, market state, weekly / monthly review) for Claude Code in this folder, running on the MCP server.

</details>

## Privacy

- **What stays local:** your trades, ledger and settings live in `data/sduck.db` (gitignored).
- **What goes out:**
  - Quote requests contain only ticker symbols.
  - AI requests send summaries of your data to Gemini or Claude, only when you use those features.
  - Statement files are read on your machine. Importing broker trades sends the text to Gemini; holdings and bank statements go there only when you press the Gemini button because their layout wasn't recognized. Account and ID numbers are masked first, except in pictures, which are sent as they are.
- **Hiding amounts:** the eye icon in the top bar masks amounts on screen.

## Development

```bash
npm test        # Vitest, pure functions and the SQLite store (in-memory)
npx tsc -b      # type check (the root tsconfig only references the others)
npm run lint
```

[`CLAUDE.md`](CLAUDE.md) documents the architecture in detail: data flow, fallback chains, the cash sync rules, and conventions for adding features.

Set `SDUCK_DB=/path/to/scratch.db` when running a second dev server or the MCP server for testing, so the real database is never touched.

## Data sources and disclaimer

- **Where data comes from:** the public endpoints of TWSE, TPEx, MOPS (公開資訊觀測站), FinMind, Nasdaq.com, Yahoo Finance, Yahoo!ファイナンス, FRED, Finnhub, open.er-api.com, Google News RSS, US Treasury Fiscal Data and OpenFIGI. Some are web pages rather than official APIs, and their terms of use apply to you.
- **Caching:** the local gateway throttles and caches requests to stay light on them.
- **Not investment advice:** Sduck is a personal tool, and AI output is no exception.

## License

[MIT](LICENSE)
