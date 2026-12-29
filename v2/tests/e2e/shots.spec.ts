// 產生說明用的畫面，不算驗收。執行：SHOTS=資料夾 scripts/e2e-docker.sh shots
import { expect, test } from '@playwright/test';
import { sample } from '../backup-sample.ts';
import { clean, github, repo, skipCooldown, sql } from '../integration/kit.ts';

const dir = process.env.SHOTS;
test.skip(!dir, '只在需要畫面時執行');
test('畫面', async ({ page }, info) => {
  test.setTimeout(90000);
  await clean();
  const shot = (n: string, fullPage = false) => page.screenshot({ path: `${dir}/${info.project.name}-${n}.png`, fullPage });
  const go = async (n: string) => { await page.evaluate((h) => { location.hash = h; }, n); await page.waitForTimeout(700); };
  await github({ user: 'mallory' }); await page.goto('/'); await expect(page.getByRole('button', { name: '用 GitHub 登入' })).toBeVisible(); await shot('登入');
  await github({ user: 'alice', repos: [repo(1, 'demo/long-running-research-toolkit', { stars: 23145, forks: 4711, issues: 812, prs: 96, language: 'TypeScript', release: { id: 1, tag: 'v19.3.1', at: '2026-12-20T00:00:00Z' }, description: '測試用的虛構專案，說明文字比較長的時候會自動換行，最多顯示兩行。' }),
    repo(2, 'demo/speech', { stars: 7123, forks: 830, language: 'Python' }), repo(3, 'demo/vision', { stars: 940, forks: 61, language: 'Python', archived: true })] });
  await page.getByRole('button', { name: '用 GitHub 登入' }).click(); await expect(page.getByText('還沒有追蹤的專案')).toBeVisible(); await shot('空清單');
  for (const n of ['demo/long-running-research-toolkit', 'demo/speech', 'demo/vision']) { await page.getByLabel('新增追蹤專案').fill(n); await page.getByRole('button', { name: '新增追蹤' }).click(); await expect(page.getByRole('article', { name: n })).toBeVisible(); }
  sql(`insert into repo_snapshots(owner_id, repo_id, origin, generation, captured_at, stars, forks, open_issues, open_prs, metrics) select owner_id, id, 'server', -h, now() - make_interval(hours => h * 24 + 1), (current_metrics->'stars'->>'value')::int - h * github_id * 9 - (h % 4) * 5, 10, 5, 2, '{}' from tracked_repos, generate_series(1, 30) h`);
  skipCooldown(); await github({ fail: { prs: { status: 500 } } }); await page.getByRole('button', { name: '立即同步' }).click(); await expect(page.getByText('同步：完整成功 0、部分成功 3')).toBeVisible(); await shot('同步訊息');
  await page.getByRole('button', { name: '關閉訊息' }).last().click(); await page.reload(); await expect(page.getByRole('article').first()).toBeVisible(); await page.waitForTimeout(800); await shot('總覽', true);
  await page.getByRole('button', { name: 'demo/speech', exact: true }).click(); await page.waitForTimeout(800); await shot('詳情'); await page.keyboard.press('Escape');
  await go('trends'); await page.waitForTimeout(1200); await shot('趨勢', true);
  await go('compare'); for (const n of ['demo/speech', 'demo/vision']) await page.getByLabel(n).check(); await page.waitForTimeout(6000); await shot('比較', true);
  await go('explore'); await page.getByRole('button', { name: '查詢' }).click(); await page.waitForTimeout(600); await shot('探索', true);
  await go('notify'); await shot('通知', true); await go('settings');
  await page.getByLabel('備份檔').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample())) }); await expect(page.getByText('這份備份裡有')).toBeVisible(); await shot('設定', true);
  const menu = page.getByRole('button', { name: '選單' }); if (await menu.isVisible()) { await menu.click(); await shot('選單'); await menu.click().catch(() => page.getByRole('button', { name: '選單' }).click()); }
  await page.getByRole('button', { name: '改成深色' }).click(); await go('trends'); await page.waitForTimeout(800); await shot('深色趨勢', true); await go('overview'); await page.waitForTimeout(500); await shot('深色總覽');
});
