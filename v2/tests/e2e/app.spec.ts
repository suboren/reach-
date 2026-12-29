import { readFileSync } from 'node:fs';
import { expect, test as base } from '@playwright/test';
import type { Download, Page } from '@playwright/test';
import { sample } from '../backup-sample.ts';
import { clean, github, repo, skipCooldown, sql } from '../integration/kit.ts';

// 每個測試都檢查：網頁沒有報錯、沒有被安全規則擋下的內容、畫面沒有左右捲動。
const test = base.extend<{ page: Page }>({
  page: async ({ page }, provide) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push('pageerror ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|the server responded with/i.test(m.text())) problems.push(m.text()); });
    await clean();
    await provide(page);
    expect(problems).toEqual([]);
  },
});
const read = async (d: Download) => { const p = `test-results/${Date.now()}-${d.suggestedFilename()}`; await d.saveAs(p); return readFileSync(p); };
const login = async (page: Page, user = 'alice') => {
  await github({ user });
  await page.goto('/');
  await page.getByRole('button', { name: '用 GitHub 登入' }).click();
  await expect(page.getByRole(user === 'mallory' ? 'main' : 'heading', user === 'mallory' ? {} : { name: '總覽' })).toBeVisible();
};
const go = async (page: Page, name: string) => {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); // 重新整理後等畫面出來
  const menu = page.getByRole('button', { name: '選單' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('link', { name }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(new RegExp(name));
};
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const card = (page: Page, name: string) => page.getByRole('article', { name });
const add = async (page: Page, name: string) => { await page.getByLabel('新增追蹤專案').fill(name); await page.getByRole('button', { name: '新增追蹤' }).click(); };
const history = (id: number, points: [number, number][], origin = 'server') => sql(`insert into repo_snapshots(owner_id, repo_id, origin, generation, captured_at, stars, forks, open_issues, open_prs, metrics) select owner_id, id, '${origin}', -g, now() - make_interval(hours => h), s, 10, 5, 2, '{}' from tracked_repos, (values ${points.map(([h, s], i) => `(${i + 1}, ${h}, ${s})`).join(',')}) v(g, h, s) where github_id = ${id}`);

test('登入、加入專案、置頂收藏、篩選、移除、登出', async ({ page }) => {
  await github({ repos: [repo(1, 'facebook/react', { stars: 231456, language: 'JavaScript', release: { id: 1, tag: 'v19.3.1', at: '2026-12-20T00:00:00Z' } }), repo(2, 'openai/whisper', { stars: 71234, language: 'Python' })] });
  await login(page);
  await expect(page.getByText('還沒有追蹤的專案')).toBeVisible();
  await add(page, '不是專案'); await expect(page.getByRole('alert').filter({ hasText: '請輸入 owner/repo' })).toBeVisible();
  await add(page, 'https://github.com/facebook/react'); await expect(card(page, 'facebook/react')).toContainText('231k');
  await expect(card(page, 'facebook/react')).toContainText('完整同步'); await expect(card(page, 'facebook/react')).toContainText('v19.3.1'); await expect(card(page, 'facebook/react')).toContainText('即時 · 剛剛');
  await add(page, 'openai/whisper'); await expect(card(page, 'openai/whisper')).toContainText('沒有正式版');
  await add(page, 'openai/whisper'); await expect(page.getByText('已經在清單裡')).toBeVisible();
  await card(page, 'openai/whisper').getByRole('button', { name: '置頂' }).click();
  await expect(card(page, 'openai/whisper').getByRole('button', { name: '已置頂' })).toBeVisible();
  await expect(page.getByRole('article').first()).toHaveAccessibleName('openai/whisper');
  await card(page, 'facebook/react').getByRole('button', { name: '收藏' }).click();
  await page.getByLabel('只看收藏').check(); await expect(page.getByRole('article')).toHaveCount(1); await page.getByLabel('只看收藏').uncheck();
  await page.getByLabel('搜尋').fill('whis'); await expect(page.getByRole('article')).toHaveCount(1); await page.getByLabel('搜尋').fill('');
  await fits(page);
  page.once('dialog', (d) => d.accept());
  await card(page, 'openai/whisper').getByRole('button', { name: '移除' }).click(); await expect(page.getByRole('article')).toHaveCount(1);
  await page.reload(); await expect(card(page, 'facebook/react').getByRole('button', { name: '已收藏' })).toBeVisible();
  const menu = page.getByRole('button', { name: '選單' }); if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name: '登出' }).filter({ visible: true }).click(); await expect(page.getByRole('button', { name: '用 GitHub 登入' })).toBeVisible();
});
test('不在名單上的帳號看到識別碼，看不到資料', async ({ page }) => {
  await login(page, 'mallory'); await expect(page.getByText('cccccccc-0000-4000-8000-000000000003')).toBeVisible(); await fits(page);
});
test('部分失敗的同步：標快取、說明原因、不顯示 0', async ({ page }) => {
  await github({ repos: [repo(1, 'a/one'), repo(2, 'a/two')] }); await login(page); await add(page, 'a/one'); await expect(card(page, 'a/one')).toBeVisible(); await add(page, 'a/two'); await expect(card(page, 'a/two')).toBeVisible();
  skipCooldown(); await github({ fail: { prs: { status: 500 } }, repos: [repo(1, 'a/one', { stars: 120 }), repo(2, 'a/two')] });
  await page.getByRole('button', { name: '立即同步' }).click();
  await expect(page.getByText('同步：完整成功 0、部分成功 2')).toBeVisible();
  await expect(card(page, 'a/one')).toContainText('部分同步'); await expect(card(page, 'a/one')).toContainText('120'); await expect(card(page, 'a/one').getByText(/^快取/)).toHaveCount(2);
  await github({ fail: { prs: { status: 500 } }, repos: [repo(3, 'a/new')] }); await add(page, 'a/new');
  await expect(card(page, 'a/new').getByText('未知', { exact: true })).toHaveCount(4);
  skipCooldown(); await github({ fail: { repo: { status: 429, headers: { 'retry-after': '90' }, message: 'rate limit' } } });
  await page.getByRole('button', { name: '立即同步' }).click(); await expect(page.getByText(/未執行 3.*GitHub 額度暫時用完.*之後可以再試/)).toBeVisible();
});
test('詳情：標籤、工作區、Release、README 都是文字，不會執行', async ({ page }) => {
  await github({ repos: [repo(1, 'a/one', { release: { id: 1, tag: 'v1', at: '2026-12-01T00:00:00Z', body: '## 重點\n- **快** <img src=x onerror=alert(1)>\n- [壞連結](javascript:alert(1)) [好連結](https://github.com/a)' }, readme: '# 說明\n<script>alert(1)</script>\n```\nnpm i\n```' })] });
  await login(page); page.on('dialog', () => { throw new Error('不應該有彈窗'); });
  await page.getByRole('button', { name: '新增追蹤' }).scrollIntoViewIfNeeded(); await add(page, 'a/one'); await card(page, 'a/one').getByRole('button', { name: 'a/one' }).click();
  const sheet = page.getByRole('dialog'); await expect(sheet).toContainText('100');
  await sheet.getByLabel(/標籤/).fill('AI, 研究，AI'); await sheet.getByRole('button', { name: '儲存標籤' }).click(); await expect(page.locator('article')).toContainText('#研究');
  await sheet.getByText('看更新內容').click(); await expect(sheet.getByRole('link', { name: '好連結' })).toHaveAttribute('href', 'https://github.com/a'); await expect(sheet.getByRole('link', { name: '壞連結' })).toHaveCount(0);
  await sheet.getByRole('button', { name: '讀取 README' }).click(); await expect(sheet.getByText('npm i')).toBeVisible();
  await expect(sheet.getByText('<img src=x onerror=alert(1)> 問題 0')).toBeVisible();
  skipCooldown(); await sheet.getByRole('button', { name: '同步這個專案' }).click(); await expect(page.getByText('a/one：完整成功 1')).toBeVisible(); await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape'); await expect(sheet).toBeHidden(); await expect(card(page, 'a/one').getByRole('button', { name: 'a/one' })).toBeFocused();
});
test('趨勢與比較：真實點畫線，不足就寫資料不足', async ({ page }) => {
  await github({ repos: [repo(1, 'a/one', { stars: 1300 }), repo(2, 'b/two', { stars: 900 })] }); await login(page);
  await add(page, 'a/one'); await expect(card(page, 'a/one')).toBeVisible(); await go(page, '趨勢分析'); await expect(page.getByText('同一個專案至少要有兩次同步')).toBeVisible();
  await go(page, '總覽'); await add(page, 'b/two'); await expect(card(page, 'b/two')).toBeVisible();
  history(1, [[25, 1290], [73, 1250], [170, 1200], [400, 1000]]); history(2, [[30, 880], [172, 700]]);
  await page.reload(); await go(page, '趨勢分析'); await expect(page.getByTestId('chart').locator('path').first()).toBeAttached();
  await expect(page.getByRole('row', { name: /a\/one \+10/ })).toContainText(/\+100\s*8\.33%/); await expect(page.getByRole('row', { name: /b\/two/ }).last()).toContainText('資料不足');
  await page.getByText('用表格看這些數字').click(); await expect(page.getByRole('cell', { name: '1,290' })).toBeVisible();
  await page.getByLabel('時間範圍').selectOption('7'); await expect(page.getByRole('cell', { name: '1,000' })).toHaveCount(0);
  await page.getByRole('button', { name: '變化' }).click(); await expect(page.getByRole('cell', { name: '+50', exact: true })).toBeVisible(); await page.getByRole('button', { name: '總數' }).click();
  await page.getByLabel('指標').selectOption('openIssues'); await expect(page.getByTestId('chart')).toBeVisible(); await fits(page);
  await go(page, '多專案比較'); await page.getByLabel('a/one').check(); await expect(page.getByText('再選一個就能比較')).toBeVisible(); await page.getByLabel('b/two').check();
  await expect(page.getByRole('row', { name: /7 天 Stars/ })).toContainText(/\+100\s*8\.33%/); await fits(page);
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: '匯出 CSV' }).click()]); expect((await read(csv)).toString()).toContain('metric,a/one,b/two');
});
test('探索、通知、工作區、深色模式', async ({ page }) => {
  await github({ repos: [repo(1, 'a/one', { release: { id: 1, tag: 'v1', at: '2026-01-01T00:00:00Z' } }), repo(2, 'b/hot', { stars: 5000 })] }); await login(page);
  await go(page, '探索'); await page.getByRole('button', { name: '查詢' }).click(); await page.getByRole('listitem').filter({ hasText: 'a/one' }).getByRole('button', { name: '追蹤' }).click(); await expect(page.getByRole('button', { name: '已追蹤' })).toBeVisible(); await fits(page);
  skipCooldown(); await github({ repos: [repo(1, 'a/one', { release: { id: 2, tag: 'v2', at: '2026-02-01T00:00:00Z' } })] }); await page.getByRole('button', { name: '立即同步' }).click(); await expect(page.getByText('同步：完整成功 1')).toBeVisible();
  await go(page, '通知'); await expect(page.getByText('版本 v2')).toBeVisible(); await page.getByRole('button', { name: '全部標成已讀' }).click(); await expect(page.getByLabel('未讀', { exact: true })).toHaveCount(0); await fits(page);
  await go(page, '工作區 / 設定'); await page.getByLabel('新工作區名稱').fill('AI 研究'); await page.getByRole('button', { name: '建立' }).click(); await expect(page.getByRole('listitem').filter({ hasText: 'AI 研究' })).toBeVisible();
  page.once('dialog', (d) => d.accept('醫學')); await page.getByRole('button', { name: '改名' }).click(); await expect(page.getByRole('listitem').filter({ hasText: '醫學' })).toBeVisible();
  await go(page, '總覽'); await card(page, 'a/one').getByRole('button', { name: 'a/one' }).click(); await page.getByRole('dialog').getByLabel('醫學').check(); await expect(page.locator('article')).toContainText('醫學'); await page.keyboard.press('Escape');
  await go(page, '工作區 / 設定'); page.once('dialog', (d) => d.accept()); await page.getByRole('button', { name: '刪除' }).click(); await expect(page.getByText('還沒有工作區')).toBeVisible();
  await page.getByRole('button', { name: '深色', exact: true }).click(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); await page.reload(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); await fits(page);
  await go(page, '總覽'); await expect(card(page, 'a/one')).toBeVisible();
});
test('從線上 V1.1 真的匯出，匯入 V2，再匯出放回 V1.1', async ({ page, context }) => {
  const repos = [repo(1, 'a/one', { stars: 321 }), repo(2, 'b/two')]; await github({ repos });
  const old = await context.newPage();
  await old.route(/^https:\/\/(cdn|fonts)\./, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.tailwind={}' }));
  await old.route('https://suboren.github.io/reach-/', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: readFileSync(new URL('../../../index.html', import.meta.url), 'utf8') }));
  await old.route('https://api.github.com/**', async (r) => { const u = new URL(r.request().url()), res = await fetch('http://127.0.0.1:4010' + u.pathname + u.search); await r.fulfill({ status: res.status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: await res.text() }); });
  old.on('dialog', (d) => d.accept());
  await old.goto('https://suboren.github.io/reach-/');
  for (const n of ['a/one', 'b/two']) { await old.locator('#repoInput').fill(n); await old.locator('#addForm button[type=submit]').click(); await expect(old.locator('#banner')).toContainText('已加入 ' + n); }
  await old.locator('[data-act=pin][data-repo="a/one"]').click(); await old.locator('[data-tab=settings]').click();
  const [file] = await Promise.all([old.waitForEvent('download'), old.locator('#exportJsonBtn').click()]);
  const saved = await read(file), before = JSON.parse(saved.toString());
  await login(page); await go(page, '工作區 / 設定');
  await page.getByLabel('備份檔').setInputFiles({ name: 'repopulse-backup.json', mimeType: 'application/json', buffer: saved });
  await expect(page.getByText('這份備份裡有')).toBeVisible(); await page.getByRole('button', { name: '確認匯入' }).click(); await expect(page.getByText('這份備份已經全部匯入')).toBeVisible(); await fits(page);
  await go(page, '總覽'); await expect(card(page, 'a/one')).toContainText('321'); await expect(card(page, 'a/one').getByText(/^匯入/).first()).toBeVisible(); await expect(card(page, 'a/one').getByRole('button', { name: '已置頂' })).toBeVisible();
  await go(page, '工作區 / 設定'); const [out] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'JSON 完整備份' }).click()]);
  await old.locator('#resetBtn').click(); await expect(old.locator('article')).toHaveCount(0);
  await old.locator('#importJsonInput').setInputFiles({ name: 'v2.json', mimeType: 'application/json', buffer: await read(out) });
  await old.locator('[data-tab=overview]').click(); await expect(old.locator('article')).toHaveCount(2); await expect(old.locator('article').first()).toContainText('321');
  const [again] = await Promise.all([old.waitForEvent('download'), old.evaluate(() => (document.querySelector('#exportJsonBtn') as HTMLElement).click())]);
  const after = JSON.parse((await read(again)).toString()), pick = (b: typeof before) => [b.repos.map((r: { id: number; fullName: string; pinned: boolean; stars: { value: number } }) => [r.id, r.fullName, r.pinned, r.stars.value]).sort(), b.snapshots.map((s: { repositoryId: string; capturedAt: string; stars: number }) => [s.repositoryId, Date.parse(s.capturedAt), s.stars]).sort()];
  expect(pick(after)).toEqual(pick(before));
});
test('壞掉的備份檔：說明原因，資料不變', async ({ page }) => {
  await login(page); await go(page, '工作區 / 設定');
  const pick = (body: string) => page.getByLabel('備份檔').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(body) });
  await pick('{"a"'); await expect(page.getByRole('alert').filter({ hasText: '不是 JSON' })).toBeVisible();
  await pick(JSON.stringify(sample({ schemaVersion: 7 }))); await expect(page.getByRole('alert').filter({ hasText: '不支援這個備份版本' })).toBeVisible();
  await pick('x'.repeat(5 * 1024 * 1024 + 1)); await expect(page.getByRole('alert').filter({ hasText: '超過 5 MB' })).toBeVisible();
  await go(page, '總覽'); await expect(page.getByText('還沒有追蹤的專案')).toBeVisible();
});
