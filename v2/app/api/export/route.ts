import { toV1Repo, toV1Snapshot } from '../../../lib/backup.ts';
import type { ExportSnapshot } from '../../../lib/backup.ts';
import { rpc } from '../../../lib/db.ts';
import { COUNT_KEYS, csvLine, growthText, healthOf, isUuid } from '../../../lib/domain.ts';
import type { Repo } from '../../../lib/domain.ts';
import { badRequest, route } from '../../../lib/http.ts';

type Export = { repos: Repo[]; workspaces: { id: string; name: string }[]; preferences: Record<string, unknown>; notifications: unknown[] };
async function* snapshots(uid: string) {
  for (let after = 0; ;) {
    const page = await rpc<ExportSnapshot[]>('rp_export_snapshots', { p_owner: uid, p_after: after, p_limit: 2000 });
    if (!page.length) return;
    yield page;
    after = page.at(-1)!.id;
  }
}
async function* json(uid: string) {
  const d = await rpc<Export>('rp_export', { p_owner: uid });
  const { theme: _t, ...prefs } = d.preferences;
  const head = { schemaVersion: 2, app: 'RepoPulse V2', exportedAt: new Date().toISOString(), repos: d.repos.map(toV1Repo),
    workspaces: d.workspaces.map(({ id, name }) => ({ id, name })), prefs, notifications: d.notifications };
  yield JSON.stringify(head).slice(0, -1) + ',"snapshots":[';
  let first = true;
  for await (const page of snapshots(uid)) { yield (first ? '' : ',') + page.map((s) => JSON.stringify(toV1Snapshot(s))).join(','); first = false; }
  yield ']}';
}
async function* reposCsv(uid: string) {
  yield '\uFEFF' + csvLine(['fullName', 'githubId', 'description', 'language', 'stars', 'stars_source', 'stars_fetchedAt', 'forks', 'forks_source', 'openIssues', 'openIssues_source', 'openPRs', 'openPRs_source',
    'latestRelease', 'pushedAt', 'license', 'archived', 'tags', 'pinned', 'favorite', 'lastStatus', 'lastSuccessAt']);
  for (const r of (await rpc<Export>('rp_export', { p_owner: uid })).repos) {
    const m = r.metrics, src = (k: 'stars' | 'forks' | 'openIssues' | 'openPRs') => m[k]?.source ?? 'unknown';
    yield csvLine([r.fullName, r.githubId, r.description, r.language, m.stars?.value, src('stars'), m.stars?.fetchedAt, m.forks?.value, src('forks'), m.openIssues?.value, src('openIssues'), m.openPRs?.value, src('openPRs'),
      m.latestRelease?.value?.tagName, r.pushedAt, r.license, r.archived, r.tags.join(';'), r.pinned, r.favorite, r.lastStatus, r.lastSuccessAt]);
  }
}
async function* historyCsv(uid: string) {
  yield '\uFEFF' + csvLine(['fullName', 'githubId', 'tracking', 'capturedAt', 'stars', 'forks', 'openIssues', 'openPRs', 'origin']);
  for await (const page of snapshots(uid)) yield page.map((s) => csvLine([s.fullName, s.githubId, s.active, s.capturedAt, s.stars, s.forks, s.openIssues, s.openPRs, s.origin])).join('');
}
async function* compareCsv(uid: string, ids: string[]) {
  const all = await rpc<Repo[]>('rp_list_repos', { p_owner: uid });
  const sel = ids.flatMap((id) => all.find((r) => r.id === id) ?? []);
  yield '\uFEFF' + csvLine(['metric', ...sel.map((r) => r.fullName)]);
  for (const k of COUNT_KEYS) {
    yield csvLine([k, ...sel.map((r) => r.metrics[k]?.value)]);
    yield csvLine([k + '_source', ...sel.map((r) => r.metrics[k]?.source ?? 'unknown')]);
    yield csvLine([k + '_fetchedAt', ...sel.map((r) => r.metrics[k]?.fetchedAt)]);
  }
  yield csvLine(['stars_7d', ...sel.map((r) => r.growth.d7?.delta)]);
  yield csvLine(['stars_7d_note', ...sel.map((r) => growthText(r.growth.d7))]);
  yield csvLine(['health', ...sel.map((r) => healthOf(r).score)]);
  yield csvLine(['health_coverage_percent', ...sel.map((r) => healthOf(r).coverage)]);
  yield csvLine(['known_metrics', ...sel.map((r) => `${COUNT_KEYS.filter((k) => r.metrics[k]?.value != null).length} of ${COUNT_KEYS.length}`)]);
}
export const GET = route({ limit: 'export' }, async ({ uid, url }) => {
  const format = url.searchParams.get('format'), day = new Date().toISOString().slice(0, 10);
  const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean);
  if (format === 'compare' && !(ids.length >= 2 && ids.length <= 5 && ids.every(isUuid))) throw badRequest('請選 2 到 5 個專案');
  const kinds = { json: () => json(uid), repos: () => reposCsv(uid), history: () => historyCsv(uid), compare: () => compareCsv(uid, ids) };
  if (!format || !Object.hasOwn(kinds, format)) throw badRequest('匯出格式錯誤');
  const gen = kinds[format as keyof typeof kinds]();
  // 先取第一段，讓資料庫錯誤能回正常的錯誤碼，而不是半個檔案。
  const first = await gen.next(), enc = new TextEncoder();
  await rpc('rp_audit', { p_owner: uid, p_action: 'export', p_detail: { format } });
  const stream = new ReadableStream<Uint8Array>({
    start(c) { if (!first.done) c.enqueue(enc.encode(first.value)); },
    async pull(c) { try { const n = await gen.next(); if (n.done) c.close(); else c.enqueue(enc.encode(n.value)); } catch (e) { c.error(e); } },
  });
  const isJson = format === 'json';
  return new Response(stream, { headers: { 'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="repopulse-${isJson ? 'backup' : format}-${day}.${isJson ? 'json' : 'csv'}"` } });
});
