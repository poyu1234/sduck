---
name: sduck-performance-review
description: Sduck 的績效與流程檢討：一段期間內每筆賣出的勝率、期望值、profit factor，依市場、論點類型、產業拆開，出清部位的持有天數，以及流程是否照做（新部位有沒有論點、有交易前檢查警告還照買的結果、論點有沒有準時檢討），最後產出下一期的操作規則。使用者說「績效檢討」「這個月做得怎樣」「勝率」「交易檢討」「postmortem」時使用。
---

# 績效檢討（sduck-performance-review）

改寫自 tradermonty/claude-trading-skills 的 weekly-performance-digest、trade-performance-coach、signal-postmortem（MIT，見 `../THIRD_PARTY_NOTICES.md`）。

## 資料

叫 `performance_review`：`period: "week"`（近 7 天）或 `"month"`（本月至今），或 `from` / `to` 自訂。回應：
- `sells`：每筆賣出（含部分減碼）算一筆。count、wins、losses、winRate、avgWinTWD、avgLossTWD、expectancyTWD、profitFactor、totalTWD、fxTWD。
- `byMarket`、`byKind`（論點類型，「沒有論點」單獨一組）、`bySector`。
- `closedPositions`：期間內全部出清的部位，持有天數、報酬、有沒有寫教訓。
- `buys`：新部位數、其中有論點的數量、經過交易前檢查的買進、有警告的買進與各警告次數。
- `warnedBuys`：有警告仍買進的每一筆，和之後同一個部位已實現的損益。
- `theses`：進行中、到期、逾期兩週、期間內檢討次數、結案與寫了教訓的數量。

## 流程

1. **成績**：勝率、期望值、profit factor、已實現與股利。賣出少於 5 筆時明說「樣本太少，不要從這裡下結論」。
2. **拆解**：哪個市場／論點類型／產業貢獻最多、虧最多。「沒有論點」那一組的結果要特別點出來。
3. **流程遵守**：逐項看 `buys` 與 `theses`，指出沒照做的地方，用數字說（例如「4 個新部位只有 1 個有論點」）。
4. **行為模式**（只在有證據時提出，不是心理診斷，語氣用「可能」）：
   - revenge：`warnedBuys` 裡有 revenge 警告。
   - 攤平：average_down 警告。
   - 集中：position_weight / sector_weight 警告。
   - 過早出場：出清部位持有天數很短且報酬小，論點沒有觸發失效。
   - 沒寫教訓：結案沒有 lessons。
   每個模式附上證據與一個反思問題，例如「如果上一筆是賺錢的，你還會買這筆嗎？」。
5. **下一期操作規則**：最多三條，具體可檢查（例如「新部位先寫論點再下單」「虧損賣出後 5 天內不買回同一檔」「到期論點本週內檢討完」）。規則由使用者決定要不要採用；可以建議到 app 的「設定 → 交易前檢查規則」調整門檻。

## 輸出格式

- 繁體中文，### 小標、- 清單、粗體，不要表格與表情符號。
- 數字都來自工具，金額是 TWD。不給個股買賣建議。
