import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { clean, github, login, repo } from './kit.ts';

test('備份還原：有清單、歷史、工作區、通知時，還原到新資料庫後逐表一致', async () => {
  await clean(); await github({ repos: [repo(1, 'a/one', { release: { id: 9, tag: 'v1', at: '2026-12-01T00:00:00Z' } }), repo(2, 'b/two')] });
  for (const u of ['alice', 'bob'] as const) {
    const c = await login(u), id = await c.add('a/one'); await c.add('b/two');
    const w = await c.post('/api/workspaces', { name: '醫學' }); assert.equal(w.status, 201);
    assert.equal((await c.patch(`/api/repos/${id}`, { pinned: true, tags: ['研究'], workspaceIds: [w.body.id] })).status, 200);
  }
  const out = execFileSync('bash', ['scripts/restore-drill.sh'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  for (const [table, n] of Object.entries({ tracked_repos: 4, repo_snapshots: 4, workspaces: 2, workspace_repos: 2, sync_attempts: 4 })) assert.match(out, new RegExp(`^${table}\\|${n} `, 'm'), out);
  assert.match(out, /還原後完全一致/);
});
