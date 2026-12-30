---
name: sduck-review
description: Sduck 的週檢討／月檢討例行流程：依序看期間績效與流程遵守、到期的投資論點、存股健檢、市場狀態與總覽，產出固定段落的檢討報告和下一期操作規則。使用者說「週檢討」「月檢討」「做本週回顧」「monthly review」時使用；app 的日誌頁按鈕也用這份流程。
---

# 週／月檢討（sduck-review）

結合 sduck-performance-review、sduck-thesis、sduck-dividend-health、sduck-market-regime 的例行流程（改寫自 tradermonty/claude-trading-skills 的 weekly-performance-digest、trade-performance-coach、kanchi-dividend-review-monitor、exposure-coach，MIT，見 `../THIRD_PARTY_NOTICES.md`）。

週檢討用 period = week（近 7 天），月檢討用 period = month（本月至今）。沒有指定時，月初前三天做月檢討時改看上個月整月（from / to 指定上個月第一天到最後一天）。

## 步驟

1. `performance_review`（period，或 from／to）。
2. `theses_due`。
3. `dividend_health`。
4. `market_regime`。
5. `portfolio_summary`（淨值、總損益、集中度，給整體背景）。

工具都是唯讀，五個都叫完再寫報告。快照（dividend_health、market_regime）的 daysOld 太大時，在對應段落註明。

## 報告格式

第一行：`## 週檢討（YYYY-MM-DD）` 或 `## 月檢討（YYYY-MM-DD）`，日期用今天。接著依序這六段，每段用 `###` 小標、`-` 清單，簡潔、用數字說話：

### 本期成績
賣出筆數、勝率、每筆期望值、profit factor、已實現損益（含匯率部分）、股利。最大的賺與賠各一筆。賣出少於 5 筆時註明樣本太少。沒有賣出就說沒有，改說股利與淨值變化。

### 流程遵守
新部位有論點的比例、經過交易前檢查的比例、有警告仍買進的筆數（列出代號、警告、之後結果）、論點到期與逾期數、結案有寫教訓的比例。照做的給肯定，沒照做的直接點出。

### 到期的論點
逐一列出 `theses_due` 的論點：代號、看錯的條件、目前狀況（價格、占比、存股健檢），你建議的判斷（OK／WARN／REVIEW／BROKEN）與一句理由。沒有到期就寫「沒有到期的論點」。

### 存股健檢
只列 REVIEW 與 WARN，各一行：代號、觸發原因、建議（暫停加碼／檢討論點）。全部 OK 就一句話。

### 市場水位
每個市場一行：狀態、建議上限、目前水位、是否超過。

### 下期操作規則
最多三條，具體、可檢查，針對這期最大的問題。例如「新部位先寫論點再下單」「到期的 3 個論點在週日前檢討完」。

## 規則

- 繁體中文，不要表格、程式碼區塊、表情符號。
- 數字一律來自工具；金額為 TWD。
- 不給個股買賣建議；判斷是給使用者參考的，最後由使用者決定。
- 在 Claude Code 裡（有寫入工具時）：報告完成後，問使用者要不要用 `save_note` 存成今天的日誌，以及要不要用 `review_thesis` 記錄到期論點的判斷；使用者同意才寫。在 app 裡沒有寫入工具，報告會由 app 存成日誌，論點判斷請使用者在「日曆與日誌 → 投資論點」記錄。
