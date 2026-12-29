# RepoPulse V2.0 — Full-Stack Repository Intelligence Platform
日期：2026-12-29｜供 Muse / Claude Code 實作與驗收
現有網站：https://suboren.github.io/reach-/
Repository：https://github.com/suboren/reach-
前置版本：REPOPULSE_V1.1_DEBUG_SPEC.md / 修正版 ZIP。V1.1 的 65 項本機測試通過，但真實瀏覽器/API 仍待驗收，不能當成已正式部署。

## 0. 執行原則
建立新 branch v2-fullstack；先取得目前 main 與 V1.1 修正版，完成 V1.1 驗收後再移植。不要覆寫 GitHub Pages、不要刪除 V1 原始資料。V2.0 不導入 AI、多代理、全天候 worker、外部通知服務（留 V3/V4/V5）。每個功能須真實串接，未完成顯示停用或不提供，不填造數據。不要求一次部署到 production。

## 1. 系統架構（單一 PostgreSQL）
```mermaid
flowchart LR
 U[使用者] --> FE[Next.js App Router + TypeScript]
 FE --> API[Route Handlers - server only]
 U --> AUTH[Supabase Auth GitHub PKCE]
 AUTH --> API
 API --> G[GitHub REST API 公開專案]
 API --> P[授權 GitHub App 私人專案 - 待實作]
 API --> DB[(Supabase PostgreSQL)]
 DB --> API
 API --> FE
 OLD[V1.1 JSON 匯出] --> MIG[匯入預覽與驗證]
 MIG --> DB
```
| 元件 | 選擇 |
|---|---|
| UI | Next.js + TypeScript；正式版導入 Refine + shadcn/ui、ECharts，保留原導覽與繁體中文 |
| API | Route Handlers、server-only GitHub adapter |
| 資料庫 | 一個 Supabase PostgreSQL；SQL migrations 作唯一 schema 來源（不另導 Prisma，避免雙重 schema） |
| Session | Supabase Auth + GitHub OAuth PKCE、cookie、server getUser |
| 部署 | Vercel 前後端、Supabase 資料庫；GitHub Actions CI |
| 監控 | request ID、同步狀態、資料取得時間、DB 健康檢查 |
| 背景工作 | V2 手動同步；V3 才加持久 worker/cron |

## 2. V2.0 功能矩陣（完整驗收版）
| 模組 | 具體需求 |
|---|---|
| Dashboard | 專案數、已知 Stars/Issues/PRs、資料覆蓋率、最後完整/部分同步、配額類別 |
| Repo | 新增、收藏、置頂、標籤、移除（軟刪除）、搜尋、排序；GitHub 數字 ID 唯一 |
| Details | README/Release/事件、各指標 live/cache/unknown/source/fetchedAt；Release 404 明確為無正式版 |
| Trends | 24h/7d/30d、7/30/90/365 天圖表、真實多次快照、基準容差、缺值不補造 |
| Compare | 2–5 專案並排、CSV 輸出、缺資料覆蓋率 |
| Workspace | 建立/改名/刪除、多對多、跨裝置同步；刪工作區不刪專案 |
| Explore | GitHub Search，熱門新專案累計 Stars，標示不是每日成長榜 |
| Notification | Release tag/封存/異常成長去重、站內已讀；V2 只在手動同步產生 |
| Auth | GitHub 登入、登出、管理者允許清單；跨裝置登入後看到自己的資料 |
| Private repo | GitHub App 安裝授權與最小權限讀取，明確識別私人資料；未完成前不顯示支持 |
| Data | V1.1 JSON 驗證預覽、可重試匯入、CSV/JSON 匯出、軟刪除保留歷史 |
| Settings | 自動同步尚未接入全天候後端，V2 UI 不暗示 V3 已上線；RLS、錯誤提示、備份 |

## 3. 資料模型
所有資料集中同一 PostgreSQL，而不是所有使用者共享可讀的資料。
- tracked_repos: UUID 主鍵、owner_id、github_id、canonical full_name、active、removed_at、favorite、pinned、tags、sync_generation、last_attempt_at、last_success_at、last_status；unique(owner_id,github_id)。
- repo_snapshots: owner_id、repo_id、generation、captured_at、stars/forks/open_issues/open_prs、metrics JSONB；unique(repo_id,generation)；FK(owner_id,repo_id)。多次真實採樣保留，時間窗口以 UTC。
- workspaces / workspace_repos：複合 owner FK，不能跨使用者關聯。
- preferences: owner_id PK + validated JSON；notifications：owner_id、repo_id、kind、dedupe_key、read_at。
- sync_attempts: generation、狀態、reason；api_budget: core/search 分類、window、used、blocked_until。
- V2 完整版新增 repo_identity_aliases、source_metadata、import_jobs/import_items（唯一內容雜湊）、github_installations（安裝 ID/owner/repository 授權，不存臨時 access token）、release_events 去重、repository_visibility 及 audit_events；這些尚非 starter 全部實作。

## 4. V1.1 修復繼承與資料正確性
每個指標獨立取得時間與來源；API 部分成功時新快照只存本次成功數值，失敗欄位 null，不複製快取。UI 可另顯示最近成功欄位但註明舊時間，不寫回新快照。
- 保留真實多次快照，不再只取每日最後值；24h/7d/30d 必須有接近目標的真實採樣（前段沿 V1.1 12h/24h 容差），明示實際起迄。端點資料過舊顯示未知。
- Repo ID 才是身分，不能將舊名稱被其他 repository 重用當成同一 repo。
- 0 是合法值；null 未知；Search 結果 incomplete 或 PR 數超過 total，Issues 未知。
- 同步先取得 DB generation/60 秒 cooldown，再取外部 API，最後在同一 DB transaction 核對 generation + active 並寫入 snapshot/attempt。刪除軟刪並遞增 generation；舊工作不得復活，重追蹤保留歷史。
- 404 Release 是已知缺少，不通知舊事件；首次由已知無正式版轉為有發佈通知。每個 immutable release ID + repo ID 去重。
- 限流 403/429 根據 body、Retry-After、reset 分類，server budget 使用 DB 行鎖；初始匿名上限保守設 core 40/search 8 每小時，外部實際額度依 GitHub response 而定，不保證可呼叫次數。V2 full 再做按憑證/安裝 ID 分流、ETag、Cache-Control、search 分頁、退避與可重試 job。
- 健康評分維持透明自訂：資料覆蓋不足 50% 禁止打分；license 不得代替 README 品質。
- 不把使用者匯入的舊快照標為 server-verified live；原始匯出中 live 是來源聲明，不是伺服器證據。

## 5. API 合約
全站 API 禁止接收 owner_id；身份從已驗證 session 獲得。UUID 驗證；POST/DELETE 同源檢查；no-store；一般錯誤不回傳 upstream secret。
| Endpoint | 操作 |
|---|---|
| GET/POST /api/repos | 列表／新增公開 repository |
| GET/DELETE /api/repos/:id | 詳情、歷史／軟移除 |
| POST /api/repos/:id/sync | 手動同步；complete/partial/failed |
| PATCH /api/repos/:id | 收藏、置頂、標籤（待實作） |
| GET /api/repos/:id/trends | 依 UTC 範圍、metric（待實作） |
| CRUD /api/workspaces | 工作區及關聯（待實作） |
| GET /api/explore | GitHub 搜尋（待實作） |
| GET/PATCH /api/notifications | 站內通知（待實作） |
| GET/PATCH /api/preferences | 使用者偏好（待實作） |
| POST /api/import/preview + /commit | 驗證與遷移（待實作） |
| GET /api/export | JSON/CSV（待實作） |
| /auth/login, /auth/callback, /auth/logout | GitHub PKCE 登入登出 |
錯誤碼：400 格式；401 未授權；403 CSRF／禁止；404 無法存取；409 同步冷卻/過期；429 限流；502 上游失敗；500 server/DB 錯誤。統一 correlation ID 與 log 需補強。

## 6. 授權與安全
- Starter 以 GitHub OAuth 做 Supabase Auth，僅允許 REPOPULSE_ALLOWED_USER_IDS 中的 auth UUID。OAuth 登入不等於取得私人 repository 權限，不要求 repo 廣泛 scope。
- 所有 DB 寫入（包含「真實」資料）只允許 server service role；SQL 對 anon/authenticated 撤銷權限且開啟 RLS，starter API 本身必須先驗證 session、每個 query/rpc 綁定 owner_id。Service role 本身可繞過 RLS，因此這不是單靠 RLS 的安全架構。正式版改用限定 DB role/專用 RPC 並以跨租戶測試作驗收；不得把 service role key 放前端、log、JSON、Git。
- 使用固定 GitHub API host，僅允許官方 API 內的 redirect，限制呼叫數、時限、回傳資料結構，防止任意 SSRF。
- 私人 repository：建立 GitHub App，至少 Metadata read；按功能加 contents/issues/pull requests read。明確安裝及 repository 選擇、伺服器驗證安裝所有權、短效 installation token、權限撤銷立刻停止同步及禁止顯示不再授權內容。先完成測試再啟用，不使用共用高權限 PAT。
- 限定 APP_ORIGIN，Supabase OAuth callback allowlist，生產 HTTPS；不根據請求 Host 動態構建跳轉。
- CSP、依賴 lock、SBOM、rate limit per owner、CSRF/跨租戶、session refresh/expiry、服務金鑰輪換、備份刪除政策都屬正式部署前驗收。

## 7. V1.1 → V2.0 遷移（尚未實作，必做）
GitHub Pages 和 Vercel 為不同 origin，不能直接讀取 V1 LocalStorage。由使用者在 V1.1 匯出 JSON；V2 登入後上傳。
1. 限制 5 MB、嚴格 schemaVersion 1/2、逐欄校驗與日期/數值/來源驗證；拒絕 demo、惡意 URL、重複 stable ID 及無法對應的工作區。不要嘗試從 origin 讀取未授權 storage。
2. 預覽 repos、snapshots、workspace、通知、被拒資料數，明示「匯入」非 server-verified；不向 GitHub 批次查詢超出額度。
3. 逐項核對 GitHub numeric ID；舊名與 canonical name 追蹤 alias；無法驗證置為 pending，不以虛構 ID 入庫。
4. 匯入 transaction + import hash unique；相同檔案重送不增加記錄。只合併，禁止靜默覆蓋；來源不明 Issues/PRs 保留空值。
5. 匯入前後對帳，保留舊 JSON 與原網站；失敗回滾整批，完整驗收才切換 V2。
6. 匯出權限、備份還原演練及刪除策略應先完成，才可生產使用。

## 8. UI 遷移
保持 V1.1 的總覽、趨勢、比較、探索、通知、設定六頁；桌面側欄／手機收合導覽。Repo detail 為抽屜或詳情頁。所有 live/cache/source 旁顯示時間，卡片及表格不得把缺值顯示 0。Refine/ECharts 是完整版方向，不把 starter 原生 React 表格誤認為已完成的 UI。以使用者原有工作流及繁體中文為優先。

## 9. 開發里程碑
- M1 建立 V2 分支、OAuth、DB migration、隔離測試。
- M2 公開 repo CRUD、同步交易、限流、快照；錯誤情境回歸。
- M3 工作區、標籤、收藏、比較、探索、通知、UI/表格/圖表全部遷移。
- M4 V1.1 匯入/匯出、私人 repo GitHub App、跨使用者測試、權限撤銷。
- M5 真實瀏覽器、真實 GitHub API 小量測試、備份/還原、部署 preview；通過才 release。

## 10. Starter 交付實際範圍
ZIP 包含 Next.js App Router / TypeScript server APIs、基礎 React UI、SQL migration、GitHub OAuth cookie route、公開 repo 清單/新增/軟移除/同步/快照、風險保護、workspace/notification 等 schema、12 個 domain unit tests。**這是可交給開發代理接續的程式骨架，不是已完整替代 V1.1 的成品。**
已實際執行 12/12 domain unit tests、純 JS 語法檢查。尚未安裝 npm 套件、next build、執行 SQL migration、真實 OAuth/API、跨租戶 E2E 或瀏覽器驗收（此環境無配置的 Supabase/外部依賴下載）。沒有建立 Supabase 專案、不需現在交出金鑰、不推 GitHub。

## 11. 發佈驗收與測試矩陣
| 測試 | 應有結果 |
|---|---|
| 原 V1.1 65 項與 14 瀏覽器回歸 | 對應 V2 重寫並全部通過 |
| 2 名測試帳號、第三個未授權帳號 | A 不得讀/改 B，未授權不可存取 |
| Anon/Auth 直接呼叫 Data API 或 RPC | 禁止 authoritative data 寫入 |
| 同步時刪除、重新追蹤、舊 job 遲到 | 不復活、不新增錯誤快照 |
| 部分 API 回應失敗 | 部分成功，來源及 null 正確 |
| 403/429 和 Retry-After | DB 全域退避、停止請求，非限流 403 不誤判 |
| V1.1 備份遷移兩次、格式錯誤 | 冪等、預覽、原資料不被覆蓋 |
| 私人 repo 撤銷/安裝 ID 不屬該使用者 | 立即停止存取 |
| SQL 遷移、備份還原 | 在測試 DB 驗證、資料一致 |
| Next build、手機 UI、OAuth refresh、真實公開 repo | 整合與 E2E 通過 |
| GitHub Actions | lint/typecheck/unit/integration/build + preview |

V2 結束後：可開始 V3 全天候後台同步與外部通知；不在 V2 啟動自動 agent。

## 官方文件
- https://supabase.com/docs/guides/auth/server-side/creating-a-client
- https://supabase.com/docs/guides/auth/social-sign-in/auth-github
- https://docs.github.com/en/rest/repos/repos
- https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
