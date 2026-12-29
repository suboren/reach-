# RepoPulse V2.0

GitHub 公開專案追蹤：用 GitHub 登入，清單和歷史存在資料庫，手機和電腦看到的一樣。線上的 V1.1（GitHub Pages）完全獨立，沒有被這個資料夾影響。

- 規格：[docs/SPEC.md](docs/SPEC.md)
- 上線步驟：[docs/DEPLOY.md](docs/DEPLOY.md)
- 驗收結果：[docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)

## 架構

瀏覽器 → Next.js Route Handlers → Supabase PostgreSQL；GitHub 只由伺服器去查。

- **登入**：Supabase Auth 的 GitHub PKCE，cookie 是 httpOnly。每個請求都向登入服務確認身分，再查允許名單。
- **資料庫**：`supabase/migrations/` 是唯一的 schema 來源。所有資料表都開 RLS，而且對每一種 API 角色都關閉，包括 service_role；程式只能呼叫 `rp_*` 函式，每個函式都綁定使用者。
- **同步**：先向資料庫取得世代和 60 秒冷卻，再查 GitHub，最後在同一筆交易核對世代後寫入。遲到或已移除的工作寫不進去。
- **額度**：全站共用、用資料庫行鎖計數。遇到限流會照 GitHub 給的時間全部停下。
- **部分失敗**：快照只存這次真的讀到的數字，畫面可以顯示舊值，但會標「快取」和時間。

## 本機執行

需要 Node 22 以上和 Docker。

```bash
npm ci
. scripts/local-env.sh && npx supabase start
bash scripts/restart-test.sh          # 編譯並啟動測試網站（假 GitHub、三個測試帳號）
npm test                              # 規則
npm run test:integration              # 登入、隔離、同步、匯入、備份還原
bash scripts/e2e-docker.sh app        # iPhone、Android、電腦的瀏覽器操作
```

## 還沒做

- 私人專案（需要 GitHub App）。沒有做，畫面上也沒有這個功能。
- 自動同步和外部通知，規格留到 V3。

## 日常維護

- **備份**：Supabase 免費方案不含自動備份。在「工作區 / 設定」匯出 JSON，或用 `supabase db dump` 備份整個資料庫。還原演練是 `scripts/restore-drill.sh`。
- **換金鑰**：在 Supabase 建新的 secret key，換到 Vercel 並重新部署，確認網站正常後再撤銷舊的。
- **移除**：「移除」是軟刪除，歷史會留著，重新加入就接回來。要刪除整個帳號的資料，在 Supabase 的 Authentication 刪掉該使用者，資料會一起刪除。
- **正式站**：https://repopulse-v2.vercel.app（2026-12-29 上線，GitHub 登入＋允許名單）。
