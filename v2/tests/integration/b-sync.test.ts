import assert from 'node:assert/strict';
import { before, beforeEach, test } from 'node:test';
import { Client, IDS, clean, github, githubLog, login, repo, skipCooldown, sql } from './kit.ts';

let c: Client;
before(async () => { await clean(); c = await login('alice'); });
beforeEach(clean);
const snaps = () => Number(sql('select count(*) from repo_snapshots'));
const old = (days: number, stars: number, hours = 0) => sql(`insert into repo_snapshots(owner_id, repo_id, origin, generation, captured_at, stars, metrics) select owner_id, id, 'server', ${-Math.round(days * 100 + hours)}, now() - interval '${days} days ${hours} hours', ${stars}, '{}' from tracked_repos`);
const notes = async () => (await c.get('/api/notifications')).body.items as { kind: string; title: string; body: string }[];

test('加入專案：立刻同步、拆開 Issues 與 PR、留下一筆快照', async () => {
  await github({ repos: [repo(1, 'a/one', { stars: 0, forks: 0 })] });
  for (const bad of ['', 'one', 'https://evil.test/a/b', 'a/..', 'a/b/c', 5, null]) assert.equal((await c.post('/api/repos', { name: bad })).status, 400, String(bad));
  const r = await c.post('/api/repos', { name: 'https://github.com/A/One.git' });
  assert.equal(r.status, 201); assert.deepEqual(r.body.sync, { state: 'done', status: 'complete', reason: null, retryAt: null });
  const [x] = await c.repos();
  assert.equal(x.fullName, 'a/one'); assert.equal(x.metrics.stars.value, 0, '0 是合法值'); assert.equal(x.metrics.openIssues.value, 7); assert.equal(x.metrics.openPRs.value, 3);
  assert.equal(x.metrics.latestRelease.status, 'not_applicable'); assert.equal(x.metrics.stars.source, 'live'); assert.ok(x.metrics.stars.fetchedAt);
  assert.equal(snaps(), 1);
  assert.equal((await c.post('/api/repos', { name: 'a/one' })).body.error.code, 'already_tracked');
  assert.equal((await c.post('/api/repos', { name: 'no/such' })).status, 404);
  await github({ repos: [repo(5, 'p/secret', { private: true })] });
  assert.notEqual((await c.post('/api/repos', { name: 'p/secret' })).status, 201, '私人專案不收');
});
test('部分失敗：快照只存這次成功的，畫面留舊值並標快取', async () => {
  await github({ repos: [repo(1, 'a/one')] });
  const id = await c.add('a/one'), first = (await c.repos())[0].metrics.openIssues.fetchedAt;
  skipCooldown();
  await github({ repos: [repo(1, 'a/one', { stars: 120, issues: 50 })], fail: { prs: { status: 500 } } });
  assert.deepEqual((await c.sync(id)).body, { status: 'partial', reason: 'upstream' });
  const m = (await c.repos())[0].metrics;
  assert.equal(m.stars.value, 120); assert.deepEqual([m.openIssues.value, m.openIssues.source, m.openIssues.fetchedAt], [7, 'cache', first]);
  assert.equal(sql(`select stars || '|' || coalesce(open_issues::text, 'null') || '|' || coalesce(open_prs::text, 'null') || '|' || (metrics->'openIssues'->>'source') from repo_snapshots order by id desc limit 1`), '120|null|null|unknown');
});
test('搜尋結果不完整，或 PR 數比總數多：Issues 是未知，不估算', async () => {
  await github({ repos: [repo(1, 'a/one')], incomplete: true });
  await c.add('a/one');
  assert.equal((await c.repos())[0].metrics.openIssues.source, 'unknown');
  await github({ repos: [repo(2, 'a/two', { issues: -2, prs: 5 })], incomplete: false });
  await c.add('a/two');
  const two = (await c.repos()).find((r: { githubId: number }) => r.githubId === 2);
  assert.equal(two.metrics.openPRs.value, 5); assert.equal(two.metrics.openIssues.value, null); assert.equal(two.lastStatus, 'partial');
});
test('整個失敗：不寫快照，全部標快取', async () => {
  await github({ repos: [repo(1, 'a/one')] });
  const id = await c.add('a/one');
  skipCooldown(); await github({ fail: { all: { status: 503 } } });
  assert.equal((await c.sync(id)).status, 502);
  const [r] = await c.repos();
  assert.equal(r.lastStatus, 'failed'); assert.equal(r.metrics.stars.source, 'cache'); assert.equal(r.metrics.stars.value, 100); assert.equal(snaps(), 1);
});
test('60 秒冷卻；兩個裝置同時按只會有一個成功', async () => {
  await github({ repos: [repo(1, 'a/one')] });
  const id = await c.add('a/one');
  const r = await c.sync(id);
  assert.equal(r.status, 409); assert.equal(r.body.error.code, 'cooldown'); assert.ok(r.body.error.retryAt);
  skipCooldown();
  const both = await Promise.all([c.sync(id), c.sync(id), c.sync(id)]);
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 409, 409]); assert.equal(snaps(), 2);
});
test('同步時刪除：不復活、不寫快照；重新追蹤接回歷史，遲到的舊工作不算數', async () => {
  await github({ repos: [repo(1, 'a/one')] });
  const id = await c.add('a/one');
  await c.patch(`/api/repos/${id}`, { tags: ['keep'], pinned: true });
  skipCooldown(); await github({ delay: 250, repos: [repo(1, 'a/one', { stars: 999 })] });
  const late = c.sync(id);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await c.del(`/api/repos/${id}`)).status, 200);
  await github({ delay: 0 });
  skipCooldown();
  const again = await c.post('/api/repos', { name: 'a/one' });
  assert.equal(again.status, 201); assert.equal(again.body.state, 'restored'); assert.equal(again.body.id, id);
  assert.equal((await late).body.error.code, 'superseded');
  const [r] = await c.repos();
  assert.deepEqual([r.tags, r.pinned], [['keep'], true]); assert.equal(snaps(), 2, '一開始一筆，重新追蹤一筆，遲到的沒有');
  await c.del(`/api/repos/${id}`);
  assert.equal((await c.repos()).length, 0); assert.equal(snaps(), 2, '移除後歷史還在');
});
test('世代不符的寫入直接被資料庫拒絕', async () => {
  await github({ repos: [repo(1, 'a/one')] });
  const id = await c.add('a/one');
  const raw = `'{"githubId":1,"fullName":"a/one"}'`;
  assert.equal(sql(`select rp_finish_sync('${IDS.alice}', '${id}', 0, 'complete', ${raw}, now(), '{}', null)`), 'f');
  assert.equal(sql(`select rp_finish_sync('${IDS.bob}', '${id}', 1, 'complete', ${raw}, now(), '{}', null)`), 'f'); assert.equal(snaps(), 1);
});
test('限流：照 GitHub 給的時間停下，之後不再發請求；一般 403 不算', async () => {
  await github({ repos: [repo(1, 'a/one')] });
  const id = await c.add('a/one');
  skipCooldown(); await github({ fail: { repo: { status: 403, message: 'Forbidden' } } });
  assert.equal((await c.sync(id)).status, 502); assert.equal(sql('select count(*) from api_budget where blocked_until is not null'), '0');
  skipCooldown(); await github({ fail: { repo: { status: 403, headers: { 'retry-after': '120' }, message: 'You have exceeded a secondary rate limit' } } });
  const r = await c.sync(id);
  assert.equal(r.status, 429); const wait = (Date.parse(r.body.error.retryAt) - Date.now()) / 1000; assert.ok(wait > 110 && wait <= 121, String(wait));
  assert.equal(sql(`select count(*) from api_budget where credential = 'anonymous' and blocked_until > now()`), '2', '次要限流停止全部');
  await github({ fail: {} }); const n = (await githubLog()).length;
  skipCooldown(); assert.equal((await c.sync(id)).status, 429); assert.equal((await c.get('/api/explore')).status, 429); assert.equal((await githubLog()).length, n);
});
test('搜尋額度用完只影響搜尋，其他資料照常更新', async () => {
  await github({ repos: [repo(1, 'a/one')], fail: { prs: { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 90) }, message: 'API rate limit exceeded' } } });
  const r = await c.post('/api/repos', { name: 'a/one' });
  assert.equal(r.body.sync.status, 'partial'); assert.equal(r.body.sync.reason, 'rate_limited');
  assert.equal(sql(`select resource from api_budget where blocked_until > now()`), 'search');
  assert.equal((await c.repos())[0].metrics.latestRelease.status, 'not_applicable');
});
test('自己的每小時上限：同時很多請求也不會超用', async () => {
  const out = sql(`update api_budget set used = 38 where credential = 'anonymous' and resource = 'core'; select 1`); assert.equal(out, '1');
  await github({ repos: Array.from({ length: 8 }, (_, i) => repo(i + 1, `a/r${i}`)) });
  await Promise.all(Array.from({ length: 8 }, (_, i) => c.post('/api/repos', { name: `a/r${i}` })));
  assert.equal(sql(`select used from api_budget where credential = 'anonymous' and resource = 'core'`), '40');
  assert.equal((await githubLog()).filter((l) => !l.path.startsWith('/search')).length, 2);
});
test('沒變的內容用 ETag，GitHub 回 304 也算這次成功', async () => {
  await github({ repos: [repo(1, 'a/one', { release: { id: 5, tag: 'v1', at: '2026-01-01T00:00:00Z' } })] });
  const id = await c.add('a/one'); skipCooldown();
  assert.equal((await c.sync(id)).body.status, 'complete');
  assert.ok((await githubLog()).some((l) => l.status === 304 && l.path.endsWith('/releases/latest')));
  assert.equal((await c.repos())[0].metrics.latestRelease.value.tagName, 'v1');
});
test('改名：同一個專案，歷史、標籤都在；舊名給了別人也不會認錯', async () => {
  await github({ repos: [repo(1, 'a/old')] });
  const id = await c.add('a/old'); await c.patch(`/api/repos/${id}`, { tags: ['t'] });
  skipCooldown(); await github({ repos: [repo(1, 'a/new', { stars: 101 })], names: { 'a/old': 1 } });
  assert.equal((await c.sync(id)).status, 200);
  let [r] = await c.repos(); assert.deepEqual([r.id, r.fullName, r.tags, r.snapshotCount], [id, 'a/new', ['t'], 2]);
  assert.deepEqual((await c.get(`/api/repos/${id}`)).body.repo.aliases, ['a/old']);
  assert.equal((await c.post('/api/repos', { name: 'a/old' })).body.error.code, 'already_tracked');
  skipCooldown(); await github({ repos: [repo(2, 'a/new', { stars: 5 }), repo(1, 'b/moved', { stars: 102 })], names: {} });
  assert.equal((await c.sync(id)).status, 200);
  [r] = await c.repos(); assert.deepEqual([r.githubId, r.fullName, r.metrics.stars.value], [1, 'b/moved', 102]);
});
test('Release 通知：第一次只記下，之後新版只通知一次；404 後首發要通知；舊版本不算新的', async () => {
  const at = (d: string) => `2026-${d}T00:00:00Z`;
  await github({ repos: [repo(1, 'a/one', { release: { id: 10, tag: 'v1', at: at('01-01') } }), repo(2, 'a/two')] });
  const one = await c.add('a/one'), two = await c.add('a/two'); assert.equal((await notes()).length, 0);
  const next = async (r1: object | null, r2: object | null) => { skipCooldown(); await github({ repos: [repo(1, 'a/one', { release: r1 }), repo(2, 'a/two', { release: r2 })] }); await c.sync(one); await c.sync(two); };
  await next({ id: 11, tag: 'v2', at: at('02-01') }, { id: 20, tag: 'first', at: at('02-01') });
  assert.deepEqual((await notes()).map((n) => n.body).sort(), ['版本 first', '版本 v2']);
  await next({ id: 11, tag: 'v2', at: at('02-01') }, { id: 20, tag: 'first', at: at('02-01') }); assert.equal((await notes()).length, 2);
  await next({ id: 9, tag: 'v0', at: at('01-01') }, null); await next({ id: 11, tag: 'v2', at: at('02-01') }, { id: 20, tag: 'first', at: at('02-01') });
  assert.equal((await notes()).length, 2, '撤回後退到舊版、再放回來都不算新版');
});
test('Release：加入時沒讀到不算「沒有」；確認沒有後連續失敗，首發仍會通知', async () => {
  const rel = { id: 30, tag: 'v1', at: '2026-01-01T00:00:00Z' };
  await github({ repos: [repo(1, 'a/one', { release: rel })], fail: { release: { status: 500 } } });
  const id = await c.add('a/one'); skipCooldown(); await github({ fail: {} }); await c.sync(id); assert.equal((await notes()).length, 0);
  await github({ repos: [repo(2, 'a/two')] }); const two = await c.add('a/two');
  for (let i = 0; i < 2; i++) { skipCooldown(); await github({ fail: { all: { status: 500 } } }); await c.sync(two); }
  skipCooldown(); await github({ fail: {}, repos: [repo(2, 'a/two', { release: { ...rel, id: 31 } })] }); await c.sync(two);
  assert.equal((await notes()).length, 1);
});
test('封存與 Stars 異常成長：照門檻、同一天只通知一次', async () => {
  await github({ repos: [repo(1, 'a/one', { stars: 100 })] });
  const id = await c.add('a/one'); old(1, 100, 2);
  await c.patch('/api/preferences', { notifyThreshold: 50 });
  const go = async (stars: number, archived = false) => { skipCooldown(); await github({ repos: [repo(1, 'a/one', { stars, archived })] }); await c.sync(id); };
  await go(149); assert.equal((await notes()).length, 0);
  await go(150); await go(180); assert.deepEqual((await notes()).map((n) => n.kind), ['stars']);
  await go(180, true); await go(180, true); assert.deepEqual((await notes()).map((n) => n.kind).sort(), ['archived', 'stars']);
  const list = (await c.get('/api/notifications')).body; assert.equal(list.unread, 2);
  await c.patch('/api/notifications', { ids: [list.items[0].id] }); assert.equal((await c.get('/api/notifications')).body.unread, 1);
  await c.patch('/api/notifications', { all: true }); assert.equal((await c.get('/api/notifications')).body.unread, 0);
});
test('成長：只用接近目標時間的真實採樣，太舊就是資料不足，並寫出實際起迄', async () => {
  await github({ repos: [repo(1, 'a/one', { stars: 200 })] });
  await c.add('a/one');
  old(1, 190, 11); old(7, 150, 23); old(30, 100, 25);
  const g = (await c.repos())[0].growth;
  assert.deepEqual([g.d1.delta, g.d1.pct], [10, 5.26]); assert.deepEqual([g.d7.delta, g.d7.pct], [50, 33.33]); assert.equal(g.d30, null, '早了 25 小時，超過容差');
  assert.ok(g.d7.from < g.d7.to);
  sql(`update repo_snapshots set stars = 0 where generation = -723`); assert.equal((await c.repos())[0].growth.d7.pct, null, '從 0 開始不算百分比');
  sql(`update tracked_repos set current_metrics = jsonb_set(current_metrics, '{stars,fetchedAt}', to_jsonb(now() - interval '25 hours'))`);
  assert.equal((await c.repos())[0].growth.d1, null, '最新值超過一天沒更新，不算成長');
});
test('趨勢：多次採樣都保留，範圍與指標會檢查', async () => {
  await github({ repos: [repo(1, 'a/one')] });
  const id = await c.add('a/one'); old(1, 90); old(1, 91, 1); old(20, 50);
  const t = async (q: string) => (await c.get(`/api/repos/${id}/trends?${q}`));
  assert.equal((await t('days=7')).body.series[0].points.length, 3); assert.equal((await t('days=30')).body.series[0].points.length, 4);
  assert.equal((await t('days=7&metric=openIssues')).body.series[0].points.length, 1, '缺的不補');
  for (const bad of ['days=8', 'metric=x', 'from=2020-01-01T00:00:00Z&to=2026-01-01T00:00:00Z', 'from=bad']) assert.equal((await t(bad)).status, 400, bad);
  assert.equal((await c.get('/api/trends?days=30')).body.series.length, 1);
});
test('工作區：改名、刪除不影響專案；標籤規則', async () => {
  await github({ repos: [repo(1, 'a/one')] });
  const id = await c.add('a/one'), ws = (await c.post('/api/workspaces', { name: ' AI ' })).body.id;
  assert.equal((await c.patch(`/api/repos/${id}`, { workspaceIds: [ws], tags: [' x ', 'x', ''] })).status, 200);
  assert.deepEqual((await c.repos())[0].tags, ['x']);
  assert.deepEqual((await c.get('/api/workspaces')).body.workspaces.map((w: { name: string; repoCount: number }) => [w.name, w.repoCount]), [['AI', 1]]);
  await c.patch(`/api/workspaces/${ws}`, { name: '研究' }); assert.equal((await c.post('/api/workspaces', { name: '  ' })).status, 400);
  await c.del(`/api/workspaces/${ws}`); const [r] = await c.repos(); assert.deepEqual(r.workspaceIds, []); assert.equal(r.tags.length, 1);
  for (const bad of [{ tags: Array.from({ length: 21 }, (_, i) => String(i)) }, { tags: 'x' }, { favorite: 1 }, { nope: 1 }, {}]) assert.equal((await c.patch(`/api/repos/${id}`, bad)).status, 400, JSON.stringify(bad));
});
test('探索、README、偏好設定', async () => {
  await github({ repos: [repo(1, 'a/one', { readme: '# 標題' }), repo(2, 'p/secret', { private: true, stars: 999 })] });
  const e = (await c.get('/api/explore?days=7&minStars=10&topic=llm%20stars:%3E1&lang=Python')).body;
  assert.deepEqual(e.items.map((i: { fullName: string }) => i.fullName), ['a/one']);
  const asked = decodeURIComponent((await githubLog()).at(-1)!.path); assert.match(asked, /stars:>=10 llm stars 1 language:"Python"/);
  for (const bad of ['days=2', 'minStars=-1', 'page=6']) assert.equal((await c.get('/api/explore?' + bad)).status, 400);
  const id = await c.add('a/one'); assert.equal((await c.get(`/api/repos/${id}/readme`)).body.text, '# 標題');
  assert.equal((await c.patch('/api/preferences', { sort: 'stars', theme: 'dark' })).status, 200);
  assert.deepEqual((await (await login('alice')).get('/api/preferences')).body.preferences, { sort: 'stars', theme: 'dark' }, '換裝置登入看得到同樣設定');
  for (const bad of [{ sort: 'x' }, { notifyThreshold: 0 }, { evil: 1 }]) assert.equal((await c.patch('/api/preferences', bad)).status, 400);
});
