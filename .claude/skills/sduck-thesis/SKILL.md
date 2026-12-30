---
name: sduck-thesis
description: 管理 Sduck 的投資論點：替持股或候選標的寫下為什麼持有、什麼情況代表看錯（invalidation）、檢討週期，到期時逐一檢討，部位出清或論點失效時結案並記錄教訓。使用者說「寫論點」「為什麼買這檔」「檢討持股」「論點到期」「結案」「投資日誌」「thesis」時使用。
---

# 投資論點（sduck-thesis）

改寫自 tradermonty/claude-trading-skills 的 trader-memory-core（MIT，見 `../THIRD_PARTY_NOTICES.md`）。資料都在 Sduck 的 SQLite，透過 `sduck` MCP server 讀寫。

## 核心原則

- **論點只存想法，不存部位。** 股數、成本、損益一律從交易紀錄推算（`list_theses` 的 `position`、`duringThesis`）。不要叫使用者另外記部位。
- **一定要有失效條件。** 沒有「什麼情況代表看錯」的論點永遠不會失效。條件要具體、之後能拿資料檢查。
- **只能往前走**：idea（想法）→ watching（觀察中）→ active（持有中）→ closed（已結案）／invalidated（論點失效）。不能倒退；想法變了就結案、寫新的。
- **同一檔證券同時只有一個進行中的論點。**
- **結案不會賣出任何東西**，賣出是使用者自己在券商做的事。
- 寫入（`save_thesis`、`review_thesis`、`close_thesis`）之前，先把內容給使用者確認。

## 流程

### 1. 先看現況

叫 `list_theses`（不帶參數）。回應裡：
- `theses`：每個論點的狀態、下次檢討日、最後一次判斷、目前部位。
- `holdingsWithoutThesis`：有持股但沒有論點的證券。主動提醒使用者，從占比最大的開始補。

### 2. 寫一個新論點

問使用者（或從對話整理），用繁體中文：
1. **kind**：dividend 存股、growth 成長、value 價值、cyclical 景氣循環、event 事件、allocation ETF 配置、other。
2. **statement**：為什麼持有，什麼必須成立。一到三句，寫事實與預期，不寫「長期看好」這種無法檢查的話。
3. **invalidation**：看錯的條件。參考 `references/lifecycle.md` 各類型的範例。
4. 選填：targetPrice、stopPrice、targetWeight（占淨值的比例，10% = 0.1）、reviewEveryDays（預設存股／ETF 90 天、事件 14 天、其他 30 天）。
5. status：已經持有就是 active；還在研究是 idea；等價格是 watching。

確認後叫 `save_thesis`。

### 3. 到期檢討

叫 `theses_due`。對每一個：
1. 把 `invalidation` 當檢查清單，逐條對照能拿到的資料：`list_holdings`（價格、損益、占比）、`dividend_health`（減配、配息率）、`list_notes`（使用者自己的觀察）、`realized_pl`。
2. 給出判斷與理由：
   - **OK**（照計畫）：條件都沒觸發。
   - **WARN**（留意）：有跡象但還沒觸發。
   - **REVIEW**（需要重新評估）：資料不足以判斷，或部分條件觸發。
   - **BROKEN**（論點已破）：失效條件成立。
3. 使用者同意後叫 `review_thesis`。OK 照原週期排下次；其他判斷兩週內再看。
4. BROKEN 不會自動結案：問使用者要不要 `close_thesis`（status invalidated），以及要不要調整部位（由使用者自己決定、自己下單）。

你沒有即時新聞與財報；資料不夠時說清楚缺什麼，請使用者補充，不要猜。

### 4. 結案

部位出清（`position` 為 null）或論點失效時：
1. 問使用者學到什麼：哪裡判斷對、哪裡錯、下次會怎麼做。用使用者自己的話。
2. 叫 `close_thesis`（closed 或 invalidated，加上 lessons）。outcome（已實現損益、股利、報酬、持有天數、XIRR）由交易算出；MAE/MFE 需要價格序列，只有 app 內結案才會算。
3. 把結果和教訓簡短複述給使用者。

## 輸出格式

- 繁體中文，簡單 Markdown（### 小標、- 清單、粗體），不要用表格，不要用表情符號。
- 金額用 TWD，數字一律來自工具。
