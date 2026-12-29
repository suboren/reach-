import assert from 'node:assert/strict';
import { before, beforeEach, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { sample, v1Repo, v1Snap } from '../backup-sample.ts';
import { v1 } from '../v1-logic.ts';
import { Client, IDS, clean, github, githubLog, login, repo, skipCooldown, sql } from './kit.ts';

let c: Client;
before(async () => { await clean(); c = await login('alice'); });
beforeEach(clean);
const gh = [repo(1, 'a/one'), repo(2, 'a/two'), repo(3, 'never/synced')];
const send = (o: unknown) => c.post('/api/import/preview', o);
const commit = (jobId: string, retryPending = false) => c.post('/api/import/commit', { jobId, retryPending });
const count = () => sql(`select (select count(*) from tracked_repos) || '/' || (select count(*) from repo_snapshots) || '/' || (select count(*) from workspaces) || '/' || (select count(*) from notifications) || '/' || (select count(*) from import_jobs)`);

test('預覽只給看：不寫入清單，也不連 GitHub', async () => {
  const r = await send(sample());
  assert.equal(r.status, 200); assert.deepEqual(r.body.preview.counts, { repos: 3, snapshots: 3, workspaces: 1, notifications: 1, preferences: 2 });
  assert.equal(r.body.status, 'previewed'); assert.equal(count(), '0/0/0/0/1'); assert.equal((await githubLog()).length, 0);
});
test('匯入：逐一核對 GitHub ID，標成匯入，來源不明的 Issues/PR 留空', async () => {
  await github({ repos: gh });
  const done = (await commit((await send(sample())).body.jobId)).body;
  assert.equal(done.status, 'committed'); assert.deepEqual(done.result, { reposAdded: 3, reposMerged: 0, snapshotsAdded: 3, snapshotsAlreadyThere: 0, workspacesAdded: 1, notificationsAdded: 1, preferencesApplied: 1 });
  const [one, two, never] = await c.repos();
  assert.deepEqual([one.pinned, one.tags, one.workspaceIds.length, one.metrics.stars.value, one.metrics.stars.source], [true, ['重要'], 1, 90, 'import']);
  assert.equal(one.metrics.openIssues.source, 'import'); assert.equal(two.favorite, true); assert.equal(never.githubId, 3, '從沒同步過的由 GitHub 補上真的 ID');
  assert.equal(one.growth.d7, null, '匯入的值不當成現在的即時值');
  assert.equal(sql(`select count(*) from repo_snapshots where origin <> 'import' or generation is not null`), '0');
  assert.equal(sql(`select open_issues is null and open_prs is null from repo_snapshots s join tracked_repos r on r.id = s.repo_id where r.github_id = 2`), 't');
  assert.deepEqual((await c.get('/api/preferences')).body.preferences, { sort: 'stars', notifyThreshold: 30 });
  skipCooldown(); await c.sync(one.id);
  const g = (await c.repos())[0].growth; assert.equal(g.d7, null, '8 天前那筆早太多'); assert.equal(g.d1.baseOrigin, 'import');
});
test('同一份送兩次、或重新匯出再送一次，都不會多出資料', async () => {
  await github({ repos: gh });
  const s = sample(), first = await send(s); await commit(first.body.jobId);
  const was = sql(`select md5(string_agg(t::text, '|' order by id)) from tracked_repos t`), n = count();
  const again = await send(s); assert.equal(again.body.jobId, first.body.jobId); assert.equal(again.body.status, 'committed');
  await commit(again.body.jobId); assert.equal(count(), n); assert.equal(sql(`select md5(string_agg(t::text, '|' order by id)) from tracked_repos t`), was);
  const re = (await commit((await send({ ...s, exportedAt: new Date().toISOString() })).body.jobId)).body;
  assert.deepEqual([re.result.reposAdded, re.result.reposMerged, re.result.snapshotsAdded, re.result.snapshotsAlreadyThere, re.result.workspacesAdded, re.result.notificationsAdded], [0, 3, 0, 3, 0, 0]);
});
test('合併不會蓋掉現有資料：較新的數字、標籤、設定都保留', async () => {
  await github({ repos: [repo(1, 'a/one', { stars: 500 }), ...gh.slice(1)] });
  const id = await c.add('a/one'); await c.patch(`/api/repos/${id}`, { tags: ['新的'], favorite: true }); await c.patch('/api/preferences', { sort: 'name' });
  await commit((await send(sample())).body.jobId);
  const one = (await c.repos())[0];
  assert.deepEqual([one.id, one.metrics.stars.value, one.metrics.stars.source, one.tags, one.favorite, one.pinned], [id, 500, 'live', ['新的', '重要'], true, true]);
  assert.equal((await c.get('/api/preferences')).body.preferences.sort, 'name');
});
test('改名、重複使用舊名、查不到的專案', async () => {
  await github({ repos: [repo(1, 'a/renamed'), repo(99, 'a/two'), repo(2, 'b/moved')], names: { 'a/one': 1 } });
  const done = (await commit((await send(sample())).body.jobId)).body;
  assert.equal(done.status, 'partial'); assert.deepEqual(done.pendingRepos, [{ fullName: 'never/synced', reason: 'not_found' }]);
  const list = await c.repos(); assert.deepEqual(list.map((r: { githubId: number; fullName: string }) => [r.githubId, r.fullName]), [[1, 'a/renamed'], [2, 'b/moved']], '以 ID 為準，不會收進冒用舊名的 99');
  assert.deepEqual((await c.get(`/api/repos/${list[0].id}`)).body.repo.aliases, ['a/one']);
  await github({ repos: [repo(1, 'a/renamed'), repo(2, 'b/moved'), repo(3, 'never/synced')] });
  const later = (await commit(done.jobId, true)).body; assert.equal(later.status, 'committed'); assert.equal(later.result.reposAdded, 1);
});
test('額度不夠：先寫入核對好的，其餘保留，之後接著做', async () => {
  await github({ repos: gh }); sql(`update api_budget set used = 38 where credential = 'anonymous' and resource = 'core'`);
  const done = (await commit((await send(sample())).body.jobId)).body;
  assert.equal(done.stopped.reason, 'rate_limited'); assert.equal(done.repos.applied, 2); assert.equal(done.repos.waiting, 1); assert.equal(done.more, false);
  sql(`update api_budget set used = 0`); assert.equal((await commit(done.jobId)).body.status, 'committed');
});
test('寫入途中出錯：整批退回，什麼都沒留下', async () => {
  await github({ repos: gh });
  const job = (await send(sample())).body.jobId;
  sql(`create function boom() returns trigger language plpgsql as $$ begin if new.dedupe_key like 'v1|%' then raise exception 'boom'; end if; return new; end $$; create trigger boom before insert on notifications for each row execute function boom()`);
  try { assert.equal((await commit(job)).status, 500); assert.equal(count(), '0/0/0/0/1'); } finally { sql('drop trigger boom on notifications; drop function boom()'); }
  assert.equal((await commit(job)).body.status, 'committed');
});
test('格式錯誤的檔案整份拒絕', async () => {
  const dupId = sample({ repos: [v1Repo(1, 'a/one'), v1Repo(1, 'a/two')] }), dupName = sample({ repos: [v1Repo(1, 'a/one'), v1Repo(2, 'A/One')] });
  for (const bad of [{}, { schemaVersion: 3, repos: [] }, { schemaVersion: '2', repos: [] }, { schemaVersion: 2, repos: {} }, { schemaVersion: 2, repos: [], snapshots: 5 }, dupId, dupName]) assert.equal((await send(bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  for (const [body, type, status] of [['{"a"', 'application/json', 400], ['x', 'text/plain', 400], ['not gzip', 'application/gzip', 400], ['[1,2]', 'application/json', 400]] as const) assert.equal((await c.raw('/api/import/preview', { method: 'POST', body, headers: { 'content-type': type } })).status, status, body);
  assert.equal(count(), '0/0/0/0/0');
});
test('示範資料、惡意網址、假來源、未來日期、對不到的工作區：逐項拒絕並列出', async () => {
  const p = (await send(sample({ repos: [v1Repo(1, 'a/one', { workspaceIds: ['ws1', 'ghost'] }), v1Repo(7, 'd/demo', { isDemo: true }), v1Repo(8, 'e/evil', { htmlUrl: 'javascript:alert(1)' }), v1Repo(9, 'f/phish', { htmlUrl: 'https://github.com.evil.test/f/phish' }), v1Repo(-1, 'g/bad'), v1Repo(10, '../etc')],
    snapshots: [v1Snap('a/one', -2, 5), v1Snap('a/one', 1, -5), v1Snap('a/one', 1, 5, { source: 'demo' }), v1Snap('gone/repo', 1, 5), v1Snap('a/one', 2, 7)] }))).body.preview;
  assert.equal(p.counts.repos, 1); assert.equal(p.counts.snapshots, 1); assert.equal(p.rejectedTotal, 10); assert.deepEqual([...new Set(p.rejected.map((r: { kind: string }) => r.kind))].sort(), ['專案', '工作區關聯', '歷史紀錄'].sort());
});
test('大檔案：壓縮後上傳，解開超過 5 MB 會擋下', async () => {
  await github({ repos: gh });
  const snapshots = Array.from({ length: 12000 }, (_, i) => v1Snap('a/one', 1 + i / 100, i));
  const big = JSON.stringify(sample({ snapshots })); assert.ok(big.length > 2_500_000 && big.length < 5_242_880, String(big.length));
  const r = await c.raw('/api/import/preview', { method: 'POST', body: gzipSync(big), headers: { 'content-type': 'application/gzip' } });
  const job = await r.json() as { jobId: string; preview: { counts: { snapshots: number } } }; assert.equal(job.preview.counts.snapshots, 12000);
  assert.equal((await commit(job.jobId)).body.result.snapshotsAdded, 12000);
  const t = await c.get('/api/trends?days=365'); assert.equal(t.body.series[0].points.length, 2000); assert.equal(t.body.series[0].truncated, true);
  const back = await c.get('/api/export?format=json'); assert.equal(back.body.snapshots.length, 12000, '分頁匯出沒有漏');
  assert.equal((await c.raw('/api/import/preview', { method: 'POST', body: gzipSync(Buffer.alloc(6_000_000, 32)), headers: { 'content-type': 'application/gzip' } })).status, 413);
});
test('V2 匯出的 JSON：V1.1 收得下，也能再匯入 V2 還原', async () => {
  await github({ repos: gh.map((r) => ({ ...r, release: { id: r.id * 10, tag: 'v9', at: '2026-05-01T00:00:00Z' } })) });
  await commit((await send(sample())).body.jobId); skipCooldown();
  const one = (await c.repos())[0]; await c.sync(one.id);
  const out = (await c.get('/api/export?format=json')).body;
  assert.equal(v1.validateBackup!(out), null, '線上 V1.1 的檢查程式接受這份備份');
  const kept = v1.dedupeSnapshots!(out.snapshots) as unknown[]; assert.ok(kept.length >= 3);
  const before = await c.repos(), hist = (await c.get('/api/trends?days=30')).body.series.map((s: { fullName: string; points: { t: string; v: number }[] }) => [s.fullName, s.points.map((p) => [p.t, p.v])]);
  const same = (await commit((await send(out)).body.jobId)).body; assert.deepEqual([same.result.snapshotsAdded, same.result.workspacesAdded, same.result.notificationsAdded, same.result.reposAdded], [0, 0, 0, 0], '放回同一個帳號不會重複');
  const bob = await login('bob'), pre = (await bob.post('/api/import/preview', out)).body;
  assert.equal((await bob.post('/api/import/commit', { jobId: pre.jobId })).body.status, 'committed');
  const pick = (l: typeof before) => l.map((r: { fullName: string; githubId: number; pinned: boolean; favorite: boolean; tags: string[]; workspaceIds: string[]; metrics: { stars?: { value: number } } }) => [r.fullName, r.githubId, r.pinned, r.favorite, r.tags, r.workspaceIds.length, r.metrics.stars?.value]);
  assert.deepEqual(pick(await bob.repos()), pick(before));
  assert.deepEqual((await bob.get('/api/trends?days=30')).body.series.map((s: { fullName: string; points: { t: string; v: number }[] }) => [s.fullName, s.points.map((p) => [p.t, p.v])]), hist);
});
test('CSV：Excel 開得了、公式不會執行、缺值留空', async () => {
  await github({ repos: [repo(1, 'a/one', { description: '=HYPERLINK("http://evil.test","x"),\n第二行' }), repo(2, 'a/two')], fail: { prs: { status: 500 } } });
  const a = await c.add('a/one'), b = await c.add('a/two');
  const text = async (q: string) => { const r = await c.raw('/api/export?' + q); assert.match(r.headers.get('content-disposition')!, /attachment/); return Buffer.from(await r.arrayBuffer()).toString('utf8'); };
  const list = await text('format=repos'); assert.ok(list.startsWith('\uFEFF')); assert.ok(list.includes(`"'=HYPERLINK(""http://evil.test"",""x""),\n第二行"`)); assert.ok(list.includes(',,unknown,,unknown,'));
  assert.equal((await text('format=history')).trim().split('\r\n').length, 3);
  const cmp = await text(`format=compare&ids=${b},${a}`); assert.match(cmp, /^\uFEFFmetric,a\/two,a\/one\r\nstars,100,100\r\n/); assert.match(cmp, /openIssues,,\r\n/); assert.match(cmp, /known_metrics,2 of 4,2 of 4/);
  assert.equal((await c.get(`/api/export?format=compare&ids=${a}`)).status, 400); assert.equal((await c.get('/api/export?format=x')).status, 400);
  assert.equal(sql(`select count(*) from audit_events where owner_id = '${IDS.alice}' and action = 'export'`), '3');
});
test('超過 200 個專案：整批不寫入', async () => {
  sql(`insert into tracked_repos(owner_id, github_id, full_name) select '${IDS.alice}', 1000 + g, 'x/r' || g from generate_series(1, 199) g`); await github({ repos: gh });
  const r = await commit((await send(sample())).body.jobId); assert.equal(r.status, 409); assert.equal(r.body.error.code, 'repo_limit'); assert.equal(sql('select count(*) from tracked_repos'), '199');
  sql(`insert into tracked_repos(owner_id, github_id, full_name) values ('${IDS.alice}', 5000, 'x/last')`); assert.equal((await c.post('/api/repos', { name: 'a/one' })).body.error.code, 'repo_limit');
});
