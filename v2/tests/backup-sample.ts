// 合成的 V1.1 備份，欄位照線上 V1.1 的匯出格式。
const now = Date.now();
export const ago = (days: number) => new Date(now - days * 86400000).toISOString();
const m = (value: unknown, status = 'ok', source = 'live') => ({ value, source, status, fetchedAt: value === null && status !== 'not_applicable' ? null : ago(1), error: null });
export const v1Repo = (id: number | string, fullName: string, more: object = {}) => ({ id, fullName, description: '說明', language: 'Python', htmlUrl: 'https://github.com/' + fullName, license: 'MIT', archived: false,
  pushedAt: ago(2), createdAt: '2020-01-01T00:00:00Z', pinned: false, favorite: false, tags: [], workspaceIds: [], stars: m(90), forks: m(9), openIssues: m(5, 'stale', 'cache'), openPRs: m(null, 'error', 'unknown'),
  latestRelease: m({ tagName: 'v1', name: 'v1', publishedAt: ago(40), body: '內容', url: `https://github.com/${fullName}/releases/tag/v1`, prerelease: false }), recentActivity: m([]), lastAttemptAt: ago(1), lastSuccessfulSyncAt: ago(1), isDemo: false, ...more });
export const v1Snap = (repositoryId: string, days: number, stars: number, more: object = {}) => ({ repositoryId, capturedAt: ago(days), source: 'live', stars, forks: 9, openIssues: 4, openPRs: 1, fieldSources: { stars: 'live', forks: 'live', openIssues: 'live', openPRs: 'live' }, ...more });
export const sample = (more: object = {}) => ({
  schemaVersion: 2, exportedAt: ago(0.5),
  repos: [v1Repo(1, 'a/one', { pinned: true, tags: ['重要'], workspaceIds: ['ws1'] }), v1Repo(2, 'a/two', { favorite: true }), v1Repo('never/synced', 'never/synced', { stars: m(null, 'unavailable', 'unknown') })],
  snapshots: [v1Snap('a/one', 8, 80), v1Snap('a/one', 1, 90), v1Snap('A/Two', 3, 50, { fieldSources: undefined })],
  workspaces: [{ id: 'ws1', name: 'AI' }], prefs: { sort: 'stars', notifyThreshold: 30, search: 'x', autoSyncMin: 30 },
  notifications: [{ id: 1.5, dedupeKey: 'release|1|v1', title: '新 Release：a/one', body: '版本 v1', createdAt: ago(1), read: false }], ...more });
