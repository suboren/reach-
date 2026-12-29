// 純函式：不碰網路、資料庫或畫面，伺服器與瀏覽器共用。
export type Source = 'live' | 'cache' | 'import' | 'unknown';
export type Status = 'ok' | 'stale' | 'error' | 'not_applicable';
export type Metric<T> = { value: T | null; source: Source; status: Status; fetchedAt: string | null; error?: string | null };
export type Release = { id: number | null; tagName: string; name: string; publishedAt: string | null; body: string; url: string; prerelease: boolean };
export type RepoEvent = { id: string; type: string; title: string; createdAt: string; url: string; repo: string };
export type Metrics = {
  stars: Metric<number>; forks: Metric<number>; openIssues: Metric<number>; openPRs: Metric<number>;
  latestRelease: Metric<Release>; recentActivity: Metric<RepoEvent[]>;
};
export type RawRepo = {
  githubId: number; fullName: string; description: string | null; language: string | null; license: string | null;
  archived: boolean; pushedAt: string | null; createdAt: string | null; stars: number; forks: number; openIssuesTotal: number | null;
};
export type Growth = { delta: number; pct: number | null; from: string; to: string; baseOrigin: 'server' | 'import' };
export type Repo = {
  id: string; githubId: number; fullName: string; description: string | null; language: string | null; license: string | null;
  archived: boolean | null; pushedAt: string | null; createdAt: string | null; favorite: boolean; pinned: boolean; tags: string[];
  workspaceIds: string[]; lastAttemptAt: string | null; lastSuccessAt: string | null;
  lastStatus: 'not_synced' | 'running' | 'complete' | 'partial' | 'failed'; lastError: string | null;
  metrics: Partial<Metrics>; growth: { d1: Growth | null; d7: Growth | null; d30: Growth | null }; snapshotCount: number;
};

export const METRIC_KEYS = ['stars', 'forks', 'openIssues', 'openPRs', 'latestRelease', 'recentActivity'] as const;
export const COUNT_KEYS = ['stars', 'forks', 'openIssues', 'openPRs'] as const;
export type CountKey = (typeof COUNT_KEYS)[number];

export const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
export const isDate = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));
export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export function repoName(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const s = input.trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/i, '');
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9_-]{0,99}))\/([A-Za-z0-9_.-]{1,100})$/.exec(s);
  return m && m[2] !== '.' && m[2] !== '..' ? `${m[1]}/${m[2]}` : null;
}
export function githubUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname === 'github.com' && !u.port && !u.username ? u.href : null;
  } catch { return null; }
}
export function httpsUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  try { const u = new URL(v); return u.protocol === 'https:' && !u.username ? u.href : null; } catch { return null; }
}

export const live = <T>(value: T | null, at: string, status: Status = 'ok'): Metric<T> => ({ value, source: 'live', status, fetchedAt: at });
export const unknown = <T>(error: string | null = null): Metric<T> => ({ value: null, source: 'unknown', status: 'error', fetchedAt: null, error });

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : null);
export function parseRepo(x: unknown): RawRepo {
  const d = x as Record<string, unknown> | null;
  if (!d || d.private !== false || !Number.isSafeInteger(d.id) || (d.id as number) <= 0 || typeof d.full_name !== 'string' ||
    repoName(d.full_name) !== d.full_name || !isCount(d.stargazers_count) || !isCount(d.forks_count)) throw new Error('invalid or nonpublic repo');
  const lic = d.license as { spdx_id?: unknown } | null;
  return {
    githubId: d.id as number, fullName: d.full_name, description: text(d.description, 1000), language: text(d.language, 100),
    license: text(lic?.spdx_id, 100), archived: d.archived === true, pushedAt: isDate(d.pushed_at) ? d.pushed_at : null,
    createdAt: isDate(d.created_at) ? d.created_at : null, stars: d.stargazers_count, forks: d.forks_count,
    openIssuesTotal: isCount(d.open_issues_count) ? d.open_issues_count : null,
  };
}
// GitHub 的 open_issues_count 含 PR。PR 數未知或對不起來時，Issues 就是未知，不估算。
export function issueMetrics(total: number | null, prs: number | null, at: string): Pick<Metrics, 'openIssues' | 'openPRs'> {
  if (!isCount(prs)) return { openIssues: unknown('PR 數未知'), openPRs: unknown('PR 數未知') };
  return { openPRs: live(prs, at), openIssues: isCount(total) && total >= prs ? live(total - prs, at) : unknown('Issues 與 PR 數對不起來') };
}
export function parseRelease(x: unknown): Release {
  const d = x as Record<string, unknown>;
  const url = githubUrl(d?.html_url);
  if (!Number.isSafeInteger(d?.id) || typeof d.tag_name !== 'string' || !d.tag_name || !url || !isDate(d.published_at)) throw new Error('invalid release');
  return { id: d.id as number, tagName: d.tag_name.slice(0, 200), name: text(d.name, 300) || d.tag_name, publishedAt: d.published_at,
    body: text(d.body, 20000) || '', url, prerelease: d.prerelease === true };
}
const EVENT_TITLES: Record<string, string> = {
  PushEvent: '推送 commits', IssuesEvent: 'Issue 活動', PullRequestEvent: 'PR 活動', ReleaseEvent: '發布 Release', WatchEvent: '獲得 Star',
  ForkEvent: '被 Fork', IssueCommentEvent: 'Issue 留言', CreateEvent: '建立分支/標籤', DeleteEvent: '刪除分支/標籤',
  PullRequestReviewEvent: 'PR 審查', PullRequestReviewCommentEvent: 'PR 審查留言',
};
export function parseEvents(x: unknown, fullName: string): RepoEvent[] {
  if (!Array.isArray(x)) throw new Error('invalid events');
  return x.flatMap((e): RepoEvent[] => {
    if (!e || typeof e.type !== 'string' || !isDate(e.created_at)) return [];
    const p = e.payload ?? {}, item = p.release ?? p.issue ?? p.pull_request;
    const label = p.release?.tag_name ?? p.issue?.title ?? p.pull_request?.title;
    return [{ id: String(e.id), type: e.type, title: (EVENT_TITLES[e.type] ?? e.type) + (typeof label === 'string' ? '：' + label.slice(0, 200) : ''),
      createdAt: e.created_at, url: githubUrl(item?.html_url) ?? `https://github.com/${fullName}`, repo: fullName }];
  }).slice(0, 20);
}
// 回傳要等多久（毫秒）；null 代表這不是限流（例如一般 403 權限錯誤）。
export function limitDelay(status: number, headers: Headers, message: unknown, now = Date.now()): { ms: number; primary: boolean } | null {
  const rem = headers.get('x-ratelimit-remaining'), retry = headers.get('retry-after'), reset = Number(headers.get('x-ratelimit-reset'));
  if (status !== 429 && (status !== 403 || (rem !== '0' && retry === null && !/rate limit|abuse detection/i.test(String(message ?? ''))))) return null;
  const wait = retry === null ? 0 : /^\d+$/.test(retry) ? Number(retry) * 1000 : Math.max(0, Date.parse(retry) - now || 0);
  const primary = rem === '0';
  return { ms: Math.max(60000, wait, primary && Number.isFinite(reset) ? reset * 1000 - now : 0), primary };
}
export const isComplete = (m: Metrics) => METRIC_KEYS.every((k) => m[k].source === 'live');

// 自訂健康分：缺的項目不計分並重新分配權重，資料不到一半就不給分。授權不算文件品質。
const WEIGHTS = { activity: 25, issue: 20, pr: 20, release: 15, growth: 10, docs: 10 } as const;
export type HealthPart = keyof typeof WEIGHTS;
export const HEALTH_LABELS: Record<HealthPart, string> = {
  activity: '活躍度（以最後 push 近似）', issue: 'Issue 處理效率', pr: 'PR 合併效率', release: 'Release 維護頻率', growth: '社群成長', docs: '文件品質',
};
export function healthScore(input: Partial<Record<HealthPart, number | null>>) {
  const parts = {} as Record<HealthPart, { score: number | null; weight: number }>;
  let coverage = 0, got = 0;
  for (const k of Object.keys(WEIGHTS) as HealthPart[]) {
    const v = input[k], w = WEIGHTS[k];
    const score = typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : null;
    parts[k] = { score, weight: w };
    if (score !== null) { coverage += w; got += score * w; }
  }
  return { score: coverage < 50 ? null : Math.round(got / coverage), coverage, parts };
}
export function healthOf(r: Repo, now = Date.now()) {
  const days = (iso: string) => (now - Date.parse(iso)) / 86400000;
  const rel = r.metrics.latestRelease, pct = r.growth.d30?.pct ?? null;
  return healthScore({
    activity: r.metrics.stars?.source === 'live' && r.pushedAt ? 100 - days(r.pushedAt) * 1.5 : null,
    release: rel?.source === 'live' && rel.value?.publishedAt ? 100 - days(rel.value.publishedAt) * 0.4 : null,
    growth: pct === null ? null : 50 + pct * 5,
  });
}

export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export const csvLine = (row: unknown[]) => row.map(csvCell).join(',') + '\r\n';

export function formatNum(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '未知';
  return Math.abs(n) >= 1000 ? (n / 1000).toFixed(Math.abs(n) >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(n);
}
export function relTime(iso: string | null | undefined, now = Date.now()): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return '未知';
  const s = (now - t) / 1000;
  if (s < 60) return '剛剛';
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  if (s < 2592000) return `${Math.floor(s / 86400)} 天前`;
  return new Date(t).toLocaleDateString('zh-TW');
}
export function growthText(g: Growth | null): string {
  if (!g) return '資料不足';
  return `${g.delta >= 0 ? '+' : ''}${g.delta.toLocaleString('en-US')}${g.pct === null ? '' : `（${g.pct}%）`}${g.baseOrigin === 'import' ? ' *' : ''}`;
}

export const PREFERENCE_RULES: Record<string, (v: unknown) => boolean> = {
  theme: (v) => v === 'light' || v === 'dark' || v === 'system',
  sort: (v) => ['pinned', 'stars', 'growth', 'pushed', 'name'].includes(v as string),
  favOnly: (v) => typeof v === 'boolean',
  trendRange: (v) => [7, 30, 90, 365].includes(v as number),
  trendMetric: (v) => (COUNT_KEYS as readonly string[]).includes(v as string),
  notifyThreshold: (v) => Number.isSafeInteger(v) && (v as number) >= 1 && (v as number) <= 1e9,
};
export type Preferences = {
  theme?: 'light' | 'dark' | 'system'; sort?: 'pinned' | 'stars' | 'growth' | 'pushed' | 'name'; favOnly?: boolean;
  trendRange?: 7 | 30 | 90 | 365; trendMetric?: CountKey; notifyThreshold?: number;
};
export function badPreference(o: unknown): string | null {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return '格式';
  return Object.entries(o).find(([k, v]) => !Object.hasOwn(PREFERENCE_RULES, k) || !PREFERENCE_RULES[k]!(v))?.[0] ?? null;
}
export function cleanTags(v: unknown): string[] | null {
  if (!Array.isArray(v) || !v.every((t) => typeof t === 'string')) return null;
  const tags = [...new Set(v.map((t: string) => t.trim()).filter(Boolean))];
  return tags.length <= 20 && tags.every((t) => t.length <= 40) ? tags : null;
}
export function exploreQuery(o: { days: number; topic: string; lang: string; minStars: number }, now = Date.now()): string {
  // 去掉限定詞語法，避免查詢內容改變排行的定義。
  const clean = (s: string) => s.replace(/[^\p{L}\p{N} _.+#-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const since = new Date(now - o.days * 86400000).toISOString().slice(0, 10);
  const topic = clean(o.topic), lang = clean(o.lang);
  return [`created:>=${since}`, `stars:>=${o.minStars}`, topic, lang && `language:"${lang}"`].filter(Boolean).join(' ');
}
