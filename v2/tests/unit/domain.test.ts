import assert from 'node:assert/strict';
import { test } from 'node:test';
import { badPreference, cleanTags, csvCell, exploreQuery, formatNum, githubUrl, growthText, healthOf, healthScore, httpsUrl, isDate, issueMetrics, limitDelay, parseEvents, parseRelease, parseRepo, relTime, repoName } from '../../lib/domain.ts';
import type { Repo } from '../../lib/domain.ts';
import { v1 } from '../v1-logic.ts';

const raw = { id: 1, full_name: 'a/b', private: false, stargazers_count: 0, forks_count: 0, open_issues_count: 8 };
const at = '2026-01-01T00:00:00Z', now = Date.parse(at);
test('專案網址整理成 owner/repo', () => { for (const s of ['a/b', ' https://github.com/a/b.git ', 'http://www.github.com/a/b/', 'github.com/a/b?tab=readme#x']) assert.equal(repoName(s), 'a/b', s); });
test('不接受別的網域、路徑跳脫、多餘路徑', () => { for (const s of ['https://evil.test/a/b', 'a/..', 'a/.', '../a', 'a/b/c', '-a/b', 'a', '', null, 3, 'a/b c', 'a/' + 'x'.repeat(101)]) assert.equal(repoName(s), null, String(s)); });
test('0 是合法值，私人或格式不對的不收', () => {
  assert.equal(parseRepo(raw).stars, 0);
  for (const bad of [{ private: true }, { private: undefined }, { id: 0 }, { id: 1.5 }, { stargazers_count: -1 }, { stargazers_count: null }, { full_name: 'a/../b' }]) assert.throws(() => parseRepo({ ...raw, ...bad }), JSON.stringify(bad));
  assert.throws(() => parseRepo(null));
});
test('Issues 只在 PR 數已知且合理時才算', () => {
  assert.equal(issueMetrics(8, 5, at).openIssues.value, 3); assert.equal(issueMetrics(8, 8, at).openIssues.value, 0);
  for (const [t, p] of [[8, null], [1, 5], [null, 2], [8, -1]] as const) assert.equal(issueMetrics(t, p, at).openIssues.value, null);
  assert.equal(issueMetrics(1, 5, at).openPRs.value, 5);
});
test('限流判斷和 V1.1 一致，並看得懂日期格式的 Retry-After', () => {
  const h = (o: Record<string, string>) => new Headers(o);
  assert.deepEqual(limitDelay(403, h({ 'retry-after': '120' }), '', now), { ms: 120000, primary: false });
  assert.equal(limitDelay(403, h({}), 'Forbidden', now), null); assert.equal(limitDelay(500, h({ 'retry-after': '9' }), '', now), null);
  assert.deepEqual(limitDelay(403, h({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(now / 1000 + 600) }), '', now), { ms: 600000, primary: true });
  assert.equal(limitDelay(429, h({}), '', now)!.ms, 60000); assert.equal(limitDelay(403, h({}), 'secondary rate limit', now)!.ms, 60000);
  assert.equal(limitDelay(429, h({ 'retry-after': new Date(now + 90000).toUTCString() }), '', now)!.ms, 90000);
  for (const [st, rem, ra, reset, msg] of [[403, 0, null, 600, ''], [403, 5, '300', 0, ''], [429, null, null, 0, ''], [403, 5, null, 0, 'Forbidden'], [200, 0, null, 0, '']] as const) {
    const hs = h({ ...(rem === null ? {} : { 'x-ratelimit-remaining': String(rem) }), ...(ra ? { 'retry-after': ra } : {}), 'x-ratelimit-reset': String(now / 1000 + reset) });
    assert.equal(limitDelay(st, hs, msg, now)?.ms ?? null, v1.rateLimitWait!(st, rem, ra, now + reset * 1000, msg, now), `${st} ${rem} ${ra}`);
  }
});
test('Release 與事件：只收 GitHub 網址，缺欄位就當沒讀到', () => {
  const rel = { id: 1, tag_name: 'v1', html_url: 'https://github.com/a/b/releases/tag/v1', published_at: at, body: 'x'.repeat(30000) };
  assert.equal(parseRelease(rel).body.length, 20000); assert.equal(parseRelease(rel).name, 'v1');
  for (const bad of [{ html_url: 'https://evil.test' }, { published_at: null }, { tag_name: '' }, { id: 'x' }]) assert.throws(() => parseRelease({ ...rel, ...bad }));
  const e = parseEvents([{ id: 1, type: 'IssuesEvent', created_at: at, payload: { issue: { title: 't', html_url: 'javascript:alert(1)' } } }, { type: 'X' }, null], 'a/b');
  assert.deepEqual(e.map((x) => [x.title, x.url]), [['Issue 活動：t', 'https://github.com/a/b']]); assert.throws(() => parseEvents({}, 'a/b'));
});
test('健康分和 V1.1 同樣算法：不到一半不給分，授權不算', () => {
  for (const i of [{}, { activity: 100 }, { activity: 80, release: 60, growth: 50 }, { activity: 200, issue: -5, pr: 10 }]) {
    const a = healthScore(i), b = v1.healthScore!(i) as { score: number | null; coverage: number };
    assert.deepEqual([a.score, a.coverage], [b.score, b.coverage]);
  }
  const m = { value: 1, source: 'live', status: 'ok', fetchedAt: at };
  const r = { license: 'MIT', pushedAt: at, metrics: { stars: m, latestRelease: { ...m, value: { publishedAt: at } } }, growth: { d30: { pct: 0 } } } as unknown as Repo;
  assert.deepEqual([healthOf(r, now).score, healthOf(r, now).coverage, healthOf(r, now).parts.docs.score], [90, 50, null]);
});
test('CSV 防公式注入，負數仍是數字', () => { assert.equal(csvCell('=1+1'), "'=1+1"); assert.equal(csvCell(-5), '-5'); assert.equal(csvCell('a"b,c'), '"a""b,c"'); assert.equal(csvCell(null), ''); assert.equal(csvCell('@x\n'), '"\'@x\n"'); });
test('網址檢查', () => {
  assert.equal(githubUrl('https://github.com.evil.test/a'), null); assert.equal(githubUrl('https://u:p@github.com/a'), null); assert.equal(githubUrl('http://github.com/a'), null); assert.ok(githubUrl('https://github.com/a'));
  assert.equal(httpsUrl('javascript:alert(1)'), null); assert.equal(httpsUrl('data:text/html,x'), null);
});
test('日期、數字、時間文字', () => {
  assert.equal(isDate('2026-01-01'), false); assert.equal(isDate('2026-13-01T00:00:00Z'), false); assert.equal(isDate(at), true);
  for (const n of [0, 999, 1000, 12345, null, NaN]) assert.equal(formatNum(n), v1.formatNum!(n));
  assert.equal(relTime(null), '未知'); assert.equal(relTime(at, now + 7200000), '2 小時前'); assert.equal(growthText(null), '資料不足');
  assert.equal(growthText({ delta: 1200, pct: null, from: at, to: at, baseOrigin: 'import' }), '+1,200 *');
});
test('探索查詢不能偷改排行條件', () => assert.equal(exploreQuery({ days: 7, topic: 'llm stars:>99999 "', lang: 'C++', minStars: 5 }, now), 'created:>=2025-12-25 stars:>=5 llm stars 99999 language:"C++"'));
test('設定與標籤的檢查', () => {
  assert.equal(badPreference({ sort: 'stars', trendRange: 90 }), null); assert.equal(badPreference({ sort: 'x' }), 'sort'); assert.equal(badPreference(JSON.parse('{"__proto__":1}')), '__proto__'); assert.equal(badPreference({ constructor: 1 }), 'constructor');
  assert.deepEqual(cleanTags([' a', 'a', '']), ['a']); assert.equal(cleanTags(['x'.repeat(41)]), null); assert.equal(cleanTags('a'), null);
});
