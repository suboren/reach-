// 真實 GitHub 資料的手機畫面。先跑 test:live 把專案加進清單，再執行：REAL_GITHUB=1 SHOTS=資料夾 scripts/e2e-docker.sh live
import { expect, test } from '@playwright/test';
import { github } from '../integration/kit.ts';

const dir = process.env.SHOTS;
test.skip(!dir || !process.env.REAL_GITHUB, '只在接真的 GitHub 時執行');
test('真實資料畫面', async ({ page }, info) => {
  const shot = (n: string, fullPage = false) => page.screenshot({ path: `${dir}/${info.project.name}-真實${n}.png`, fullPage });
  await github({ user: 'alice' }); await page.goto('/'); await page.getByRole('button', { name: '用 GitHub 登入' }).click();
  await expect(page.getByRole('article', { name: 'facebook/react' })).toBeVisible(); await shot('總覽', true);
  await page.getByRole('button', { name: 'facebook/react', exact: true }).click(); await page.waitForTimeout(600); await shot('詳情'); await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = 'compare'; }); await page.getByLabel('facebook/react').check(); await page.getByLabel('openai/whisper').check(); await page.waitForTimeout(500); await shot('比較', true);
  await page.evaluate(() => { location.hash = 'explore'; }); await page.getByRole('button', { name: '查詢' }).click(); await expect(page.locator('ol li').first()).toBeVisible(); await shot('探索');
});
