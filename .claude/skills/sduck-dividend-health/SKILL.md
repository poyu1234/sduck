---
name: sduck-dividend-health
description: Sduck 的存股健檢：用減配、配息率超過 EPS、EPS 連續衰退、配息不定期等觸發條件，把每檔配息持股分成 OK／WARN／REVIEW，產生需要人工確認的檢討清單，不會自動賣出。使用者說「存股健檢」「減配」「配息安全嗎」「配息率」「股利還穩嗎」時使用。
---

# 存股健檢（sduck-dividend-health）

改寫自 tradermonty/claude-trading-skills 的 kanchi-dividend-review-monitor（MIT，見 `../THIRD_PARTY_NOTICES.md`）。原版只做美股並用 FMP 與 SEC 8-K；這裡用 Sduck app 已經抓到的台、美、日股資料。

## 不可違反

- **REVIEW 不是賣出訊號**，是「這檔需要你重新看一次」。不要建議自動賣出，也不要替使用者決定。
- WARN：暫停加碼，下次檢查點再看。REVIEW：現在就人工檢討，暫停加碼。

## 資料怎麼來

健檢結果是 app 算好的快照（打開「損益與股利」時更新），用 `dividend_health` 讀：
- `asOf` / `daysOld`：快照日期。超過 7 天，請使用者先到 app 的「損益與股利」重新整理。
- 每檔：`state`（OK／WARN／REVIEW／N/A）、`findings`（觸發條件與訊息）、`payoutRatioPercent`、`stability`、`sector`。
- `not checked yet`：還沒算過，請使用者打開那一頁。

觸發條件見 `references/triggers.md`。原版的 T3（信用壓力）、T4（治理／會計警訊）在台日股沒有免費資料來源，**沒有涵蓋**：遇到 REVIEW 時提醒使用者自己看公開資訊觀測站（台股）、8-K／10-Q（美股）或適時開示（日股）。

## 流程

1. 叫 `dividend_health`，確認 `daysOld`。
2. 依嚴重度排序：REVIEW → WARN → OK。OK 的只需要一句話帶過。
3. 每一檔 REVIEW／WARN 寫一張檢討單：
   - **觸發**：哪幾條、具體數字（訊息原文）。
   - **部位**：用 `list_holdings` 查占比與損益（這檔有多重要）。
   - **論點**：用 `list_theses`（ticker 篩選）看它的失效條件是否已經被這個觸發條件碰到。
   - **要確認的事**：例如「減配是一次性（去年有特別股利）還是常態」「配息率超過 100% 是因為獲利一時下滑還是長期」。
   - **建議的下一步**：暫停加碼／檢討論點（`sduck-thesis`）／維持觀察。只建議，不下單。
4. 多個觸發同時成立時全部列出，狀態取最嚴重的那個。

## 輸出格式

- 繁體中文，### 小標、- 清單，不要用表格與表情符號。
- 開頭一行說明快照日期與 REVIEW／WARN 的數量。
