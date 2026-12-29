import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { APP, Client, IDS, clean, direct, github, local, login, repo, sql } from './kit.ts';

let alice: Client, bob: Client, mallory: Client;
const none = '00000000-0000-4000-8000-000000000000';
before(async () => {
  await clean();
  alice = await login('alice'); bob = await login('bob'); mallory = await login('mallory');
  await github({ repos: [repo(1, 'a/one'), repo(2, 'b/two')] });
});
test('GitHub 登入完成後認得是誰，cookie 不給網頁程式讀', async () => {
  assert.deepEqual((await alice.get('/api/me')).body, { state: 'ready', userId: IDS.alice, name: 'alice' });
  const c = new Client(), res = await c.raw('/auth/login', { method: 'POST' });
  assert.ok(res.headers.getSetCookie().length > 0);
  assert.ok(res.headers.getSetCookie().every((x) => /httponly/i.test(x) && /samesite=lax/i.test(x)));
});
test('沒登入：所有 API 都是 401', async () => {
  const c = new Client();
  for (const [m, p] of [['GET', '/api/repos'], ['POST', '/api/repos'], ['GET', `/api/repos/${none}`], ['PATCH', `/api/repos/${none}`], ['DELETE', `/api/repos/${none}`], ['POST', `/api/repos/${none}/sync`], ['GET', `/api/repos/${none}/trends`],
    ['GET', `/api/repos/${none}/readme`], ['GET', '/api/trends'], ['GET', '/api/activity'], ['GET', '/api/quota'], ['GET', '/api/workspaces'], ['POST', '/api/workspaces'], ['PATCH', `/api/workspaces/${none}`], ['DELETE', `/api/workspaces/${none}`],
    ['GET', '/api/explore'], ['GET', '/api/notifications'], ['PATCH', '/api/notifications'], ['GET', '/api/preferences'], ['PATCH', '/api/preferences'], ['POST', '/api/import/preview'], ['POST', '/api/import/commit'], ['GET', '/api/export?format=json']] as const) {
    assert.equal((await c.call(m, p, m === 'GET' ? undefined : {})).status, 401, `${m} ${p}`);
  }
});
test('第三個帳號登入成功但不在名單上：看得到自己的識別碼，資料一律 403', async () => {
  assert.deepEqual((await mallory.get('/api/me')).body, { state: 'not_allowed', userId: IDS.mallory, name: 'mallory' });
  for (const p of ['/api/repos', '/api/workspaces', '/api/export?format=json', '/api/notifications']) assert.equal((await mallory.get(p)).status, 403, p);
  assert.equal((await mallory.post('/api/repos', { name: 'a/one' })).status, 403);
});
test('別的網站送來的寫入請求被擋（CSRF）', async () => {
  for (const headers of [{ origin: 'https://evil.test' }, { origin: 'null' }, { origin: '' }]) {
    const r = await alice.raw('/api/repos', { method: 'POST', body: '{"name":"a/one"}', headers: { 'content-type': 'application/json', ...headers } });
    assert.equal(r.status, 403);
  }
  assert.equal((await alice.raw('/auth/logout', { method: 'POST', headers: { origin: 'https://evil.test' } })).status, 403);
  assert.equal((await alice.repos()).length, 0);
});
test('A 看不到也改不了 B 的專案、工作區、通知、匯入工作', async () => {
  const id = await bob.add('b/two');
  const ws = (await bob.post('/api/workspaces', { name: '巴布的' })).body.id;
  sql(`insert into notifications(owner_id, kind, dedupe_key, title, body) values ('${IDS.bob}', 'stars', 'x', 't', 'b')`);
  const note = (await bob.get('/api/notifications')).body.items[0].id;
  const job = (await bob.post('/api/import/preview', { schemaVersion: 2, repos: [] })).body.jobId;
  assert.ok(job);
  for (const [m, p, j] of [['GET', `/api/repos/${id}`], ['PATCH', `/api/repos/${id}`, { pinned: true }], ['DELETE', `/api/repos/${id}`], ['POST', `/api/repos/${id}/sync`], ['GET', `/api/repos/${id}/trends`], ['GET', `/api/repos/${id}/readme`],
    ['PATCH', `/api/workspaces/${ws}`, { name: 'x' }], ['DELETE', `/api/workspaces/${ws}`], ['POST', '/api/import/commit', { jobId: job }]] as [string, string, unknown?][]) {
    assert.equal((await alice.call(m, p, j)).status, 404, `${m} ${p}`);
  }
  assert.equal((await alice.patch('/api/notifications', { ids: [note] })).body.updated, 0);
  const mine = await alice.add('a/one');
  assert.equal((await alice.patch(`/api/repos/${mine}`, { workspaceIds: [ws] })).status, 400);
  assert.equal((await alice.repos()).length, 1);
  assert.equal((await alice.get('/api/export?format=json')).body.repos.length, 1);
  const still = (await bob.repos())[0];
  assert.equal(still.pinned, false); assert.deepEqual(still.workspaceIds, []);
  assert.equal((await bob.get('/api/workspaces')).body.workspaces[0].name, '巴布的');
  assert.equal((await bob.get('/api/notifications')).body.unread, 1);
});
test('同一個 GitHub 專案，兩人各有自己的一份', async () => {
  await alice.add('b/two');
  const [a, b] = [(await alice.repos()).find((r: { githubId: number }) => r.githubId === 2), (await bob.repos())[0]];
  assert.notEqual(a.id, b.id);
  await alice.del(`/api/repos/${a.id}`);
  assert.equal((await bob.repos()).length, 1);
});
test('請求裡夾帶 owner_id 不被接受', async () => {
  assert.equal((await alice.post('/api/repos', { name: 'a/one', owner_id: IDS.bob })).status, 400);
  assert.equal((await alice.post('/api/workspaces', { name: 'x', owner_id: IDS.bob })).status, 400);
});
test('繞過網站直接連資料庫 API：匿名、登入使用者、後端金鑰都不能碰資料表；前兩者也不能呼叫函式', async () => {
  const tables = sql(`select tablename from pg_tables where schemaname = 'public'`).split('\n');
  const fns = sql(`select distinct proname from pg_proc where pronamespace = 'public'::regnamespace`).split('\n');
  assert.ok(tables.length >= 15 && fns.length >= 30);
  const svc = createClient(local.API_URL!, local.SECRET_KEY!, { auth: { persistSession: false } });
  await svc.auth.admin.updateUserById(IDS.alice, { password: 'local-test-only' });
  const user = direct(local.PUBLISHABLE_KEY!);
  assert.equal((await user.auth.signInWithPassword({ email: 'alice@example.test', password: 'local-test-only' })).error, null);
  for (const [who, c] of [['匿名', direct(local.PUBLISHABLE_KEY!)], ['登入使用者', user], ['後端金鑰', svc]] as const) {
    for (const t of tables) {
      assert.ok((await c.from(t).select('*').limit(1)).error, `${who} 讀 ${t}`);
      assert.ok((await c.from(t).insert({})).error, `${who} 寫 ${t}`);
    }
  }
  for (const [who, role] of [['匿名', 'anon'], ['登入使用者', 'authenticated']] as const) {
    assert.equal(sql(`select count(*) from pg_proc where pronamespace = 'public'::regnamespace and has_function_privilege('${role}', oid, 'execute')`), '0', who);
  }
  assert.ok((await user.rpc('rp_list_repos', { p_owner: IDS.alice })).error);
  alice = await login('alice'); // 改密碼會讓舊登入失效
  assert.equal(sql(`select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`), '0');
});
test('登出後舊 cookie 失效', async () => {
  const c = await login('bob'), old = c.cookie();
  assert.equal((await c.raw('/auth/logout', { method: 'POST' })).status, 303);
  assert.equal((await c.get('/api/me')).body.state, 'signed_out');
  assert.equal((await fetch(APP + '/api/repos', { headers: { cookie: old } })).status, 401);
});
test('登入過期會自動換新，不用重新登入', async () => {
  const c = await login('bob');
  const read = () => {
    const names = [...c.jar.keys()].filter((k) => /auth-token(\.\d+)?$/.test(k)).sort();
    return { names, data: JSON.parse(Buffer.from(names.map((n) => decodeURIComponent(c.jar.get(n)!)).join('').replace(/^base64-/, ''), 'base64url').toString()) };
  };
  const { names, data } = read(), back = 'base64-' + Buffer.from(JSON.stringify({ ...data, expires_at: 1, expires_in: 0 })).toString('base64url');
  names.forEach((n) => c.jar.delete(n));
  const base = names[0]!.replace(/\.\d+$/, '');
  if (back.length <= 3180) c.jar.set(base, back); else for (let i = 0; i * 3180 < back.length; i++) c.jar.set(`${base}.${i}`, back.slice(i * 3180, (i + 1) * 3180));
  assert.equal((await c.get('/api/me')).body.state, 'ready');
  const after = read().data;
  assert.ok(after.expires_at > Date.now() / 1000); assert.notEqual(after.refresh_token, data.refresh_token);
});
test('錯誤回應有 request ID、不快取、不洩漏內部訊息', async () => {
  const r = await alice.get('/api/repos/not-a-uuid');
  assert.equal(r.status, 400); assert.equal(r.headers.get('cache-control'), 'no-store'); assert.equal(r.headers.get('x-request-id'), r.body.requestId);
  assert.equal((await alice.raw('/api/repos', { method: 'POST', body: '{bad', headers: { 'content-type': 'application/json' } })).status, 400);
  assert.equal((await alice.post('/api/repos', { name: 'x'.repeat(70000) })).status, 413);
});
test('操作太頻繁會被擋', async () => {
  sql(`insert into owner_rate(owner_id, action, used) values ('${IDS.bob}', 'read', 600) on conflict (owner_id, action) do update set used = 600, window_start = now()`);
  const r = await bob.get('/api/repos');
  assert.equal(r.status, 429); assert.equal(r.body.error.code, 'too_many_requests'); assert.ok(r.headers.get('retry-after'));
});
