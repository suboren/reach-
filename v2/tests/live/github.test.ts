// 向真的 GitHub 查公開專案，再和直接問 GitHub 的答案對照。只在 GitHub Actions 跑（REAL_GITHUB=1）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, login } from '../integration/kit.ts';

const NAMES = ['facebook/react', 'openai/whisper', 'suboren/reach-'];
const token = process.env.GITHUB_TOKEN;
const ask = async (path: string) => {
  const r = await fetch('https://api.github.com' + path, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'RepoPulse-V2-test', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  return { status: r.status, body: await r.json() };
};
let c: Client;
const ids: Record<string, string> = {};
test('真的專案：數字和 GitHub 一致', { skip: !process.env.REAL_GITHUB }, async (t) => {
  c = await login('alice');
  for (const name of NAMES) {
    const added = await c.post('/api/repos', { name });
    assert.equal(added.status, 201, `${name} ${JSON.stringify(added.body)}`);
    const m = (await c.repos()).find((r: { id: string }) => r.id === added.body.id)!;
    // 直接問 GitHub 也用現在的正式名稱；舊名稱會轉到新名稱（例如專案搬家）。
    const real = await ask(`/repos/${name}`), now = real.body.full_name as string;
    const prs = await ask(`/search/issues?per_page=1&q=${encodeURIComponent(`repo:${now} is:pr is:open`)}`), rel = await ask(`/repos/${now}/releases/latest`);
    assert.equal(m.fullName, now); assert.equal(m.githubId, real.body.id); ids[name] = m.id;
    const got = { stars: m.metrics.stars.value, forks: m.metrics.forks.value, issues: m.metrics.openIssues.value, prs: m.metrics.openPRs.value, release: m.metrics.latestRelease.value?.tagName ?? null, status: m.lastStatus };
    const want = { stars: real.body.stargazers_count, forks: real.body.forks_count, prs: prs.body.total_count, issues: real.body.open_issues_count - prs.body.total_count, release: rel.status === 404 ? null : rel.body.tag_name };
    t.diagnostic(`${name}${now === name ? '' : `（現在叫 ${now}）`} 網站 ${JSON.stringify(got)} GitHub ${JSON.stringify(want)}`);
    // 兩次查詢之間數字可能剛好變動，留一點點差距。
    for (const k of ['stars', 'forks', 'issues', 'prs'] as const) assert.ok(Math.abs(got[k] - want[k]) <= 5, `${name} ${k} ${got[k]} ${want[k]}`);
    assert.equal(got.release, want.release); assert.equal(got.status, 'complete');
  }
});
test('真的探索、README 和不存在的專案', { skip: !process.env.REAL_GITHUB }, async (t) => {
  const e = await c.get('/api/explore?days=30&minStars=50&page=1');
  assert.equal(e.status, 200, JSON.stringify(e.body)); assert.ok(e.body.items.length > 0); t.diagnostic(`探索找到 ${e.body.total} 個`);
  const readme = await c.get(`/api/repos/${ids['facebook/react']}/readme`); assert.equal(readme.status, 200, JSON.stringify(readme.body)); assert.match(readme.body.text, /React/);
  const missing = await c.post('/api/repos', { name: 'suboren/this-repo-does-not-exist-000' }); assert.equal(missing.status, 404, JSON.stringify(missing.body));
});
