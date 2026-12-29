# RepoPulse — GitHub 專案追蹤儀表板

單檔前端（Tailwind CDN + Vanilla JS，繁體中文、Indigo/Slate、深淺色、響應式），
直接用瀏覽器開啟 `index.html` 即可使用，不需建置、不需後端、不儲存任何 Token。
資料存於瀏覽器 localStorage（追蹤清單、偏好、工作區、歷史快照、通知）。

依 `RepoPulse_Development_Spec.md` 升級：P0 全部修復、P1 全部實作、
P2 以前端可行的範圍實作、P3 明確標示尚未連線（需後端）。

## 啟動方式

- 直接開啟 `index.html`，或 `python3 -m http.server` 後瀏覽。
- 測試：`node tests/logic.test.js`（33 個純函式測試，擷取 index.html 內 LOGIC 段落）。

## 規格完成對照

### P0（BUG-01 ~ BUG-16）— 全部完成
| ID | 實作 |
|---|---|
| BUG-01/02 | Search API `is:pr is:open` total_count 取得真實 Open PR；Issues = open_issues_count − PR；失敗顯示未知，0 正確顯示 |
| BUG-03 | 同步失敗保留最後成功快取並標「快取」，永不以示範資料覆蓋 |
| BUG-04 | 每區塊 Metric{value,source,status,fetchedAt} 分開標示 live/cache/demo/unknown |
| BUG-05 | releases/latest 404 = 無正式 Release（not_applicable），不冒充 tag/branch |
| BUG-06 | 真實 /events 時間軸（含時間、類型、來源連結），註明公開事件限制 |
| BUG-07 | 區分未初始化/空陣列/損毀；空清單重新整理仍為空 |
| BUG-08 | 以正規化名稱合併更新、保留使用者欄位、同步中移除不復活、syncSeq 取消舊同步、防重複新增 |
| BUG-09 | 讀 X-RateLimit-* 顯示額度與重設時間；403 權限 vs 429/限流區分，Retry-After 退避 |
| BUG-10 | 快照儲存層（localStorage，同專案同日去重保留最新，demo 不入歷史） |
| BUG-11 | Release notes 完整儲存、escape 後極簡 Markdown、折疊展開、原文連結、惡意 URL 剝除 |
| BUG-12 | AbortController 逾時（10s）+ try/finally 恢復按鈕狀態 |
| BUG-13 | lastAttemptAt / lastSuccessfulSyncAt / 各區塊 fetchedAt 分開 |
| BUG-14 | 連線模式與資料來源分離；關閉 API 後 live 轉 cache，不變 mock |
| BUG-15 | 新增 404 repo 直接拒絕並提示，不生成假數據 |
| BUG-16 | UI 偏好持久化（搜尋/排序/語言/工作區/標籤/收藏/自動同步）；重設雙重確認 |

### P1（F01 ~ F06）— 全部完成
| ID | 實作 |
|---|---|
| F01 | 原生 SVG 趨勢圖 7/30/90/365 天、多專案、tooltip、24h/7d/30d 成長量與率、資料不足顯示（不填造） |
| F02 | 自動同步 關/15m/30m/1h/6h、單一 timer、頁面可見補同步、額度顯示、限流退避 |
| F03 | 2–5 專案比較表（Stars/Forks/Issues/PRs/成長/Release/push/授權/健康分）、CSV 匯出、缺失不顯示 0 |
| F04 | 工作區 CRUD（多對多）、標籤、收藏、置頂、篩選，全部持久化；刪工作區不刪 repo |
| F05 | CSV（UTF-8 BOM + 公式注入防護）/歷史 CSV/JSON 備份（schemaVersion、驗證、大小上限、合併/取代） |
| F06 | 分頁導航、來源標籤、空狀態、離線提示、ESC 關抽屜、焦點還原、破壞性動作確認、響應式 |

### P2（F07 ~ F12）— 前端可行範圍
| ID | 狀態 |
|---|---|
| F07 探索 | ✅ Search API 熱門新專案（今日/週/月建立、主題、語言、最低 Stars、一鍵追蹤）；明確標示累計排行非成長排行 |
| F08 健康評分 | ✅ 透明自訂評分（權重、拆解、覆蓋率、<50% 不評分、缺資料重分配）；Issue/PR 效率需後端採樣，標示無資料 |
| F09 熱力圖 | ❌ 未實作：需 commits/stats 分頁採集與額度控管，建議後端 |
| F10 Contributors | ❌ 未實作：同上，需後端採樣（中位數/樣本數） |
| F11 通知中心 | 🟡 站內版完成（新 Release、Stars 門檻異常成長、封存、已讀/未讀、去重）；外部通道與全天候監控需後端，介面已標示 |
| F12 安全監控 | ❌ 未實作：需 GHSA 依套件版本匹配，建議後端 |

### P3（F13 ~ F16）— 尚未連線（需後端，介面停用並說明）
AI Release 摘要、AI 專案分析、GitHub OAuth/私人 repo、跨裝置雲端同步與全天候監控：
設定頁以停用按鈕 + 「尚未連線」標示呈現，不假裝完成、不放無作用按鈕充數。
原因：LLM Key / OAuth Token 不得放前端，需後端代理與憑證管理。

## 資料可信度規則
- 0 是合法數字；null 顯示「未知」且不參與加總；總覽顯示「已知 X/Y」涵蓋率。
- 示範資料永遠標「示範」、不計入真實統計、不進入歷史快照。
- 舊版 localStorage 清單會遷移專案名稱（不遷移舊估算數值，需重新同步）。

## 限制
- 未登入 GitHub API 約 60 次/小時（每專案同步約 4 次請求：repo、PR 搜尋、release、events），
  專案多時請拉長自動同步間隔；Search API 有獨立限流且索引可能延遲。
- 歷史快照存 localStorage（容量有限）；長期大量專案建議改 IndexedDB 或後端。
- Tailwind 以 CDN 載入；正式部署建議改建置流程並加 CSP。


---

## V1.1 Debug Edition (2026-12-29)
V1.0 說明供歷史參考；與本節不同的地方以本節為準。V1.1 不新增後端、外部通知或 AI 功能。

- 新資料存在 `repopulse.v1.1.state`。第一次開啟會帶入 V1.0 的資料，舊 key 不改也不刪，所以可以退回 V1.0；但 V1.1 之後的新資料不會寫回 V1.0。
- 匯出格式為 schemaVersion 2，也能匯入欄位完整的 V1.0 備份。V1.0 快照沒有逐欄來源，其中的 Issues/PRs 會留空。
- 成長率只用接近目標日期的快照；健康分需要足夠資料。資料不夠時顯示「資料不足」，不估算。

在 V1.1 修正版上另外修了 5 個問題：
1. V1.0 專案更名後留下的重複項目會讓整份舊清單讀不進來。現在會合併；少數壞掉的項目只略過該筆並提示。
2. 新增專案時 Release 沒讀到，下次同步會把舊版誤報成「新 Release」。
3. 合併匯入較舊的備份，會用舊數字或示範資料蓋掉較新的真實資料。
4. 詳情開著時若剛好同步，新加的標籤會遺失；關掉的詳情會自己再打開。
5. 匯入失敗或取消後，再選同一個檔案沒有反應。

### 測試
```bash
node tests/logic.test.js
node tests/integration.test.js
npm install --no-save playwright && npx playwright install chromium webkit
node tests/browser.test.js
node tests/acceptance.test.js                  # 手機尺寸，從畫面實際操作
BROWSER=webkit node tests/acceptance.test.js   # Safari 核心
# 從 V1.0 真正升級：
git show 1145292:index.html > /tmp/v10.html && V10_HTML=/tmp/v10.html node tests/acceptance.test.js
```
