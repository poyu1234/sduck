---
name: sduck-pre-trade
description: Sduck 的交易前檢查與部位大小：買進前檢查買後的持股與產業占比、新部位有沒有論點、是不是虧損後立刻買回、是否在論點或存股健檢有疑慮時攤平、空頭市場、現金與停損風險，並依目標占比或停損風險試算股數（台股整張／零股）。使用者說「可以買嗎」「要買多少」「部位大小」「position size」「幫我記一筆買進」時使用。
---

# 交易前檢查（sduck-pre-trade）

改寫自 tradermonty/claude-trading-skills 的 pre-trade-discipline-gate 與 position-sizer（MIT，見 `../THIRD_PARTY_NOTICES.md`）。

## 原則

- **提醒不擋單。** 檢查結果告訴使用者，決定權在使用者。
- **你不能下單。** Sduck 只記錄已經成交的交易。`add_trades` 是記帳，不是下單。
- 記錄前一定先確認內容；`add_trades` 會把當下的檢查結果存在交易上，供之後的績效檢討回顧。

## 流程

1. **論點**：`list_theses`（market、ticker）。沒有進行中的論點、又是新部位時，先用 `sduck-thesis` 的方式幫使用者寫一個（至少 statement 與 invalidation）。
2. **檢查**：`pre_trade_check`（market、ticker、price、quantity，選填 stopPrice、fee、exchangeRate）。逐條說明 `warnings`，門檻在 `rules`：
   - position_weight／sector_weight：買後占淨值超過上限。`rules.broadEtfs` 裡的大盤 ETF 用 `maxBroadEtfWeight`，不用單一持股上限，也不算進任何產業。
   - no_thesis：新部位沒有論點。
   - revenge：虧損賣出後幾天內又買回。
   - average_down：論點最近的判斷是 WARN／REVIEW／BROKEN，或存股健檢 REVIEW，還在往下攤平。
   - health_review：存股健檢要求重新評估。
   - bear_market：該市場是空頭還開新部位（見 `market_regime`）。
   - cash_short：現金不夠。
   - risk_per_trade：停損出場會虧掉超過單筆上限的淨值。
3. **部位大小**（使用者沒給股數，或想知道合理大小時），公式見 `references/sizing.md`。淨值從 `portfolio_summary` 取，現有部位從 `list_holdings`。
4. **記錄**：使用者確認已成交、要記帳時才叫 `add_trades`。回應的 `preTradeWarnings` 再提醒一次。

## 輸出格式

繁體中文，- 清單，不要表格與表情符號。先給結論（沒有提醒／有幾項提醒），再列細節。
