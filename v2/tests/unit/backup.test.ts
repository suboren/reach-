import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BackupError, parseBackup } from '../../lib/backup.ts';
import { sample, v1Repo, v1Snap } from '../backup-sample.ts';
import { v1 } from '../v1-logic.ts';

const parse = (o: unknown) => parseBackup(JSON.stringify(o));
const repoOf = (o: object) => parse(sample({ repos: [v1Repo(1, 'a/one', o)] })).items.find((i) => i.kind === 'repo')!.payload as { metrics: Record<string, { value: unknown; source: string; status: string } | undefined> };
test('測試用的備份本身就是 V1.1 認可的格式', () => assert.equal(v1.validateBackup!(sample()), null));
test('V1.1 會拒絕的整份錯誤，這裡也拒絕', () => {
  for (const bad of [null, [], {}, { schemaVersion: 9, repos: [] }, { schemaVersion: 2 }, sample({ workspaces: [{ id: 'w', name: 'a' }, { id: 'w', name: 'b' }] })]) {
    assert.ok(v1.validateBackup!(bad)); assert.throws(() => parse(bad), BackupError);
  }
});
test('匯入的數值一律標成匯入，不冒充即時', () => {
  const m = repoOf({}).metrics;
  assert.deepEqual([m.stars!.value, m.stars!.source, m.stars!.status], [90, 'import', 'stale']); assert.equal(m.openPRs, undefined);
  assert.equal(repoOf({ latestRelease: { value: null, source: 'live', status: 'not_applicable', fetchedAt: null, error: null } }).metrics.latestRelease!.status, 'not_applicable');
});
test('單一欄位壞掉只清掉那一欄', () => {
  const bad = parse(sample({ repos: [v1Repo(1, 'a/one', { stars: { value: -1, source: 'live', status: 'ok', fetchedAt: null }, latestRelease: { value: { tagName: 'v', url: 'https://evil.test/', body: '' }, source: 'live', status: 'ok', fetchedAt: null } })] }));
  assert.equal(bad.preview.clearedFields, 2); assert.equal(bad.preview.counts.repos, 1);
});
test('同一時間的歷史只留一筆，歷史照時間保留全部', () => {
  const p = parse(sample({ snapshots: [v1Snap('a/one', 1, 5), v1Snap('a/one', 1, 5), v1Snap('a/one', 1.1, 6)] }));
  assert.equal(p.preview.counts.snapshots, 2);
});
test('數量上限', () => assert.throws(() => parse({ schemaVersion: 2, repos: Array.from({ length: 501 }, (_, i) => v1Repo(i + 1, `a/r${i}`)) }), /超過 500/));
