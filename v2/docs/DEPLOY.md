# RepoPulse V2.0 預覽網站：上線步驟

全部用免費方案。做完後會得到一個新的網址，原本的 V1.1 網站不變。金鑰只貼在 Vercel 和 Supabase 的設定頁，不要貼到對話或 GitHub。

## 只有你能做的

1. **決定資料庫放哪裡。** Supabase 免費方案一個人最多 2 個運作中的專案，暫停的不算。滿了就先暫停一個；暫停後資料會留著，一年內可以恢復。
2. **建立 Supabase 專案。** 名稱 `repopulse-v2`，地區選 Tokyo，方案選 Free。
3. **建立 GitHub OAuth App。** GitHub 的 Settings → Developer settings → OAuth Apps → New OAuth App。
   - Homepage URL：Vercel 網址
   - Authorization callback URL：`https://<Supabase 專案代號>.supabase.co/auth/v1/callback`
   - 按 Generate a new client secret
4. **填 Supabase 登入設定。** Authentication → Providers → GitHub，打開並貼上 client ID 和 secret。
5. **填 Vercel 環境變數。** 名稱照 `.env.example`，共 5 個必填、2 個選填。
6. **第一次登入。** 網站會顯示你的識別碼。把它填進 `REPOPULSE_ALLOWED_USER_IDS`，重新部署，再登入一次。
7. **搬資料。** 在 V1.1 的「工作區 / 設定」匯出 JSON 備份，到 V2 同一頁匯入。原本的資料不會被刪掉。

## 可以交給代理做的

1. 在新的 Supabase 專案依序執行 `supabase/migrations/001_core.sql`、`002_functions.sql`。
2. Supabase 的 Authentication → URL Configuration：Site URL 填 Vercel 網址，Redirect URLs 加上 `<Vercel 網址>/auth/callback`。
3. Vercel 匯入 `suboren/reach-`：Root Directory 選 `v2`，Production Branch 設成 `v2-fullstack`。不要動 GitHub Pages 的設定，也不要合併到 main。
4. 部署後檢查：
   - `/api/health` 回 `{"ok":true}`
   - 沒登入時 `/api/repos` 回 401
   - 用 publishable key 直接讀 `tracked_repos` 要被拒絕
   - 登入、加入一個公開專案、立即同步都成功

## 退回

V2 和 V1.1 完全分開。有問題就停掉 Vercel 專案，V1.1 不受影響。

## 要知道的

- 免費的 Supabase 專案一週沒什麼人用會自動暫停，要到後台按恢復。資料會留著。
- 免費方案沒有自動備份，請偶爾在設定頁匯出 JSON。
