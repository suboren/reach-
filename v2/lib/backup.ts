// V1.1 備份（schemaVersion 1/2）的驗證、整理與匯出。匯入內容一律視為使用者的聲明，不是伺服器驗證過的資料。
import { COUNT_KEYS, METRIC_KEYS, PREFERENCE_RULES, githubUrl, isCount, isDate, repoName } from './domain.ts';
import type { Metric, Repo } from './domain.ts';

export const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
type Obj = Record<string, unknown>;
export type ImportItem = { kind: 'repo' | 'workspace' | 'notification' | 'preferences'; key: string; payload: Obj };
export type Rejected = { kind: string; name: string; reason: string };
export type Preview = {
  schemaVersion: 1 | 2; exportedAt: string | null;
  counts: { repos: number; snapshots: number; workspaces: number; notifications: number; preferences: number };
  rejectedTotal: number; rejected: Rejected[]; clearedFields: number;
};
export class BackupError extends Error {}

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max && !v.includes('\u0000') ? v : null);
const EARLIEST = Date.parse('2008-01-01T00:00:00Z');
const goodDate = (v: unknown, now: number): v is string => isDate(v) && Date.parse(v) >= EARLIEST && Date.parse(v) <= now + 300000;
const iso = (v: string) => new Date(v).toISOString();

function metricValue(key: string, v: unknown, now: number): unknown {
  if ((COUNT_KEYS as readonly string[]).includes(key)) return isCount(v) ? v : undefined;
  if (key === 'recentActivity') {
    if (!Array.isArray(v)) return undefined;
    return v.filter((e) => isObj(e) && str(e.title, 500) !== null && goodDate(e.createdAt, now) && githubUrl(e.url)).slice(0, 20)
      .map((e) => ({ id: String(e.id ?? ''), type: str(e.type, 60) ?? '', title: e.title, createdAt: iso(e.createdAt), url: githubUrl(e.url), repo: str(e.repo, 201) ?? '' }));
  }
  if (!isObj(v) || !str(v.tagName, 200) || !githubUrl(v.url) || (v.publishedAt != null && !goodDate(v.publishedAt, now))) return undefined;
  return { id: null, tagName: v.tagName, name: str(v.name, 300) || v.tagName, publishedAt: v.publishedAt ? iso(v.publishedAt as string) : null,
    body: typeof v.body === 'string' ? v.body.slice(0, 20000) : '', url: githubUrl(v.url), prerelease: v.prerelease === true };
}

export function parseBackup(input: string, now = Date.now()): { preview: Preview; items: ImportItem[] } {
  let o: unknown;
  try { o = JSON.parse(input); } catch { throw new BackupError('這不是 JSON 檔'); }
  if (!isObj(o)) throw new BackupError('備份格式錯誤');
  if (o.schemaVersion !== 1 && o.schemaVersion !== 2) throw new BackupError('不支援這個備份版本（只收 V1.0 和 V1.1 的備份）');
  const list = (k: string, max: number): unknown[] => {
    const v = o[k];
    if (v === undefined && k !== 'repos') return [];
    if (!Array.isArray(v)) throw new BackupError(`備份裡的 ${k} 格式錯誤`);
    if (v.length > max) throw new BackupError(`備份裡的 ${k} 超過 ${max} 筆`);
    return v;
  };
  const rawRepos = list('repos', 500), rawSnaps = list('snapshots', 60000), rawWs = list('workspaces', 50), rawNotes = list('notifications', 1000);
  const dup = (keys: unknown[], what: string) => { if (new Set(keys).size !== keys.length) throw new BackupError(`備份裡有重複的${what}`); };
  const named = rawRepos.filter(isObj);
  dup(named.filter((r) => r.isDemo !== true && typeof r.id === 'number').map((r) => r.id), ' GitHub ID');
  dup(named.filter((r) => typeof r.fullName === 'string').map((r) => (r.fullName as string).toLowerCase()), '專案');
  dup(rawWs.filter(isObj).map((w) => w.id), '工作區');

  const rejected: Rejected[] = [];
  let rejectedTotal = 0, clearedFields = 0;
  const reject = (kind: string, name: unknown, reason: string) => {
    rejectedTotal++;
    if (rejected.length < 100) rejected.push({ kind, name: String(name ?? '（沒有名稱）').slice(0, 120), reason });
  };
  const items: ImportItem[] = [];

  const wsIds = new Set<string>();
  for (const w of rawWs) {
    const id = isObj(w) ? str(w.id, 200) : null, name = isObj(w) ? str(w.name, 120)?.trim() : null;
    if (!id || !name) { reject('工作區', isObj(w) ? w.name : null, '欄位無效'); continue; }
    wsIds.add(id); items.push({ kind: 'workspace', key: id, payload: { name } });
  }

  const byName = new Map<string, Obj[]>();
  for (const r of rawRepos) {
    if (!isObj(r) || typeof r.fullName !== 'string' || repoName(r.fullName) !== r.fullName) { reject('專案', isObj(r) ? r.fullName : null, '名稱無效'); continue; }
    const name = r.fullName;
    if (r.isDemo === true) { reject('專案', name, '示範資料，不匯入'); continue; }
    const flags = ['pinned', 'favorite'].every((k) => r[k] === undefined || typeof r[k] === 'boolean');
    const lists = ['tags', 'workspaceIds'].every((k) => r[k] === undefined || (Array.isArray(r[k]) && (r[k] as unknown[]).every((x) => typeof x === 'string')));
    const idOk = typeof r.id === 'string' || (Number.isSafeInteger(r.id) && (r.id as number) > 0);
    if (!flags || !lists || !idOk) { reject('專案', name, '欄位無效'); continue; }
    if (r.htmlUrl != null && githubUrl(r.htmlUrl)?.replace(/\/$/, '').toLowerCase() !== `https://github.com/${name}`.toLowerCase()) {
      reject('專案', name, '網址不是這個 GitHub 專案'); continue;
    }
    const metrics: Obj = {};
    for (const k of METRIC_KEYS) {
      const m = r[k];
      if (m === undefined || (isObj(m) && m.source === 'unknown')) continue;
      if (!isObj(m) || (m.source !== 'live' && m.source !== 'cache') || (m.fetchedAt != null && !goodDate(m.fetchedAt, now))) { clearedFields++; continue; }
      const at = m.fetchedAt ? iso(m.fetchedAt as string) : null;
      if (k === 'latestRelease' && m.value === null && m.status === 'not_applicable') { metrics[k] = { value: null, source: 'import', status: 'not_applicable', fetchedAt: at }; continue; }
      if (m.value == null) continue;
      const value = metricValue(k, m.value, now);
      if (value === undefined) { clearedFields++; continue; }
      metrics[k] = { value, source: 'import', status: 'stale', fetchedAt: at };
    }
    const wanted = [...new Set((r.workspaceIds as string[] | undefined) ?? [])];
    wanted.filter((w) => !wsIds.has(w)).forEach(() => reject('工作區關聯', name, '找不到對應的工作區'));
    const snapshots: Obj[] = [];
    byName.set(name.toLowerCase(), snapshots);
    items.push({ kind: 'repo', key: name.toLowerCase(), payload: {
      fullName: name, githubId: typeof r.id === 'number' ? r.id : null, favorite: r.favorite === true, pinned: r.pinned === true,
      tags: [...new Set(((r.tags as string[] | undefined) ?? []).map((t) => t.trim().slice(0, 40)).filter(Boolean))].slice(0, 20),
      workspaceKeys: wanted.filter((w) => wsIds.has(w)), metrics, snapshots,
    } });
  }

  let snapCount = 0;
  const seen = new Set<string>();
  for (const s of rawSnaps) {
    const name = isObj(s) && typeof s.repositoryId === 'string' ? s.repositoryId : null;
    if (!isObj(s) || !name || s.source !== 'live' || !goodDate(s.capturedAt, now) || !COUNT_KEYS.every((k) => s[k] == null || isCount(s[k]))) {
      reject('歷史紀錄', name, '欄位、日期或來源無效'); continue;
    }
    const target = byName.get(name.toLowerCase());
    if (!target) { reject('歷史紀錄', name, '專案不在備份的清單裡，無法確認身分'); continue; }
    const at = iso(s.capturedAt as string), key = name.toLowerCase() + '|' + at;
    if (seen.has(key)) continue;
    seen.add(key);
    const from = isObj(s.fieldSources) ? s.fieldSources : {};
    // V1 沒有記錄 Issues/PR 的來源時，數字不可信，保留空值。
    const trusted = (k: string) => (s[k] != null && ((k !== 'openIssues' && k !== 'openPRs') || from[k] === 'live') ? s[k] : null);
    target.push({ capturedAt: at, stars: trusted('stars'), forks: trusted('forks'), openIssues: trusted('openIssues'), openPRs: trusted('openPRs'),
      fieldSources: Object.fromEntries(COUNT_KEYS.filter((k) => typeof from[k] === 'string').map((k) => [k, String(from[k]).slice(0, 20)])) });
    snapCount++;
  }

  const noteKeys = new Set<string>();
  for (const n of rawNotes) {
    const title = isObj(n) ? str(n.title, 500) : null, body = isObj(n) ? str(n.body, 2000) : null, key = isObj(n) ? str(n.dedupeKey, 500) : null;
    if (!isObj(n) || !title || body === null || !key || typeof n.read !== 'boolean' || !goodDate(n.createdAt, now)) { reject('通知', title, '欄位無效'); continue; }
    if (noteKeys.has(key)) continue;
    noteKeys.add(key); items.push({ kind: 'notification', key, payload: { title, body, read: n.read, createdAt: iso(n.createdAt as string) } });
  }

  const prefs = isObj(o.prefs) ? Object.fromEntries(Object.entries(o.prefs).filter(([k, v]) => k !== 'theme' && Object.hasOwn(PREFERENCE_RULES, k) && PREFERENCE_RULES[k]!(v))) : {};
  if (Object.keys(prefs).length) items.push({ kind: 'preferences', key: 'preferences', payload: prefs });

  const count = (k: ImportItem['kind']) => items.filter((i) => i.kind === k).length;
  return { items, preview: {
    schemaVersion: o.schemaVersion, exportedAt: goodDate(o.exportedAt, now) ? iso(o.exportedAt as string) : null,
    counts: { repos: count('repo'), snapshots: snapCount, workspaces: count('workspace'), notifications: count('notification'), preferences: Object.keys(prefs).length },
    rejectedTotal, rejected, clearedFields } };
}

// 匯出成 V1.1 看得懂的格式：可以放回 V1.1，也可以再匯入 V2。V1.1 沒有「匯入」來源，所以寫成快取。
export function toV1Repo(r: Repo) {
  const conv = <T>(m: Metric<T> | undefined, na = false) => (!m || m.source === 'unknown'
    ? { value: null, source: 'unknown', status: 'unavailable', fetchedAt: null, error: null }
    : { value: m.value, source: m.source === 'import' ? 'cache' : m.source, status: na && m.status === 'not_applicable' ? 'not_applicable' : m.source === 'live' ? 'ok' : 'stale', fetchedAt: m.fetchedAt, error: m.error ?? null });
  const m = r.metrics;
  return { id: r.githubId, fullName: r.fullName, description: r.description, language: r.language, htmlUrl: `https://github.com/${r.fullName}`,
    license: r.license, archived: r.archived === true, pushedAt: r.pushedAt, createdAt: r.createdAt, pinned: r.pinned, favorite: r.favorite,
    tags: r.tags, workspaceIds: r.workspaceIds, stars: conv(m.stars), forks: conv(m.forks), openIssues: conv(m.openIssues), openPRs: conv(m.openPRs),
    latestRelease: conv(m.latestRelease, true), recentActivity: conv(m.recentActivity), lastAttemptAt: r.lastAttemptAt, lastSuccessfulSyncAt: r.lastSuccessAt, isDemo: false };
}
export type ExportSnapshot = { id: number; githubId: number; fullName: string; active: boolean; origin: 'server' | 'import'; capturedAt: string;
  stars: number | null; forks: number | null; openIssues: number | null; openPRs: number | null };
export function toV1Snapshot(s: ExportSnapshot) {
  return { repositoryId: s.fullName, capturedAt: s.capturedAt, source: 'live', stars: s.stars, forks: s.forks, openIssues: s.openIssues, openPRs: s.openPRs,
    fieldSources: Object.fromEntries(COUNT_KEYS.map((k) => [k, s[k] === null ? 'unknown' : 'live'])), origin: s.origin, githubId: s.githubId };
}
