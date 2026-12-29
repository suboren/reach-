// 測試用的假 GitHub：REST API 加上 OAuth 登入。資料由測試透過 /__control 設定，全部是虛構的。
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

type FakeRepo = { id: number; full_name: string; stars: number; forks: number; issues: number; prs: number; archived?: boolean; private?: boolean; gone?: boolean;
  release?: { id: number; tag: string; at: string; body?: string } | null; readme?: string; events?: number; description?: string; language?: string; license?: string };
type State = { repos: FakeRepo[]; names: Record<string, number>; fail: Record<string, { status: number; headers?: Record<string, string>; message?: string }>;
  delay: number; user: string; incomplete: boolean; users: Record<string, { id: number; email: string }> };
const initial = (): State => ({ repos: [], names: {}, fail: {}, delay: 0, user: 'alice', incomplete: false,
  users: { alice: { id: 9001, email: 'alice@example.test' }, bob: { id: 9002, email: 'bob@example.test' }, mallory: { id: 9003, email: 'mallory@example.test' } } });
let state = initial(), log: { path: string; auth: boolean; inm: boolean; status: number }[] = [];
const codes = new Map<string, string>();

const repoBody = (r: FakeRepo) => ({ id: r.id, full_name: r.full_name, private: r.private === true, description: r.description ?? `${r.full_name} 的說明`, language: r.language ?? 'TypeScript',
  license: { spdx_id: r.license ?? 'MIT' }, archived: r.archived === true, pushed_at: new Date(Date.now() - 86400000).toISOString().replace(/\.\d+/, ''), created_at: '2020-01-01T00:00:00Z',
  stargazers_count: r.stars, forks_count: r.forks, open_issues_count: r.issues + r.prs, html_url: `https://github.com/${r.full_name}` });

createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://x'), path = decodeURIComponent(url.pathname);
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString();
  const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    const data = status === 304 ? '' : JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(data);
  };
  if (path === '/__control') {
    if (req.method === 'DELETE') { state = initial(); log = []; } else if (req.method === 'POST') Object.assign(state, JSON.parse(raw));
    return send(200, { state, log });
  }
  // OAuth（給本機 Supabase 登入服務用）
  if (path === '/login/oauth/authorize') {
    const code = createHash('sha1').update(String(Math.random())).digest('hex');
    codes.set(code, url.searchParams.get('user') ?? state.user);
    const to = new URL(url.searchParams.get('redirect_uri')!);
    to.searchParams.set('code', code); to.searchParams.set('state', url.searchParams.get('state')!);
    return res.writeHead(302, { location: to.href }).end();
  }
  if (path === '/login/oauth/access_token') {
    const code = new URLSearchParams(raw).get('code') ?? (raw.startsWith('{') ? JSON.parse(raw).code : null);
    return codes.has(code) ? send(200, { access_token: 'fake-' + codes.get(code), token_type: 'bearer', scope: 'user:email' }) : send(400, { error: 'bad_verification_code' });
  }
  if (path.startsWith('/api/v3/user')) {
    const name = (req.headers.authorization ?? '').replace(/^\S+ fake-/, ''), u = state.users[name];
    if (!u) return send(401, { message: 'Bad credentials' });
    return path.endsWith('/emails') ? send(200, [{ email: u.email, primary: true, verified: true }]) : send(200, { id: u.id, login: name, name, email: u.email, avatar_url: '' });
  }

  // REST API
  const search = path.startsWith('/search/');
  const quota = { 'x-ratelimit-limit': search ? '10' : '60', 'x-ratelimit-remaining': '55', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800) };
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    log.push({ path: path + url.search, auth: !!req.headers.authorization, inm: !!req.headers['if-none-match'], status });
    send(status, body, { ...quota, ...headers });
  };
  if (state.delay) await new Promise((r) => setTimeout(r, state.delay));
  const kind = path.endsWith('/releases/latest') ? 'release' : path.endsWith('/events') ? 'events' : path.endsWith('/readme') ? 'readme' : path === '/search/issues' ? 'prs' : search ? 'search' : 'repo';
  const f = state.fail[kind] ?? state.fail.all;
  if (f) return reply(f.status, { message: f.message ?? 'fail' }, f.headers);
  const ok = (body: unknown) => {
    const etag = '"' + createHash('sha1').update(JSON.stringify(body)).digest('hex') + '"';
    return req.headers['if-none-match'] === etag ? reply(304, null, { etag }) : reply(200, body, { etag });
  };
  const byId = (id: number) => state.repos.find((r) => r.id === id && !r.gone);
  const byName = (n: string) => state.repos.find((r) => r.full_name.toLowerCase() === n.toLowerCase() && !r.gone);
  if (path === '/search/issues') {
    const r = byName(/repo:(\S+)/.exec(url.searchParams.get('q')!)![1]!);
    return reply(200, { total_count: r?.prs ?? 0, incomplete_results: state.incomplete, items: [] });
  }
  if (path === '/search/repositories') {
    const items = state.repos.filter((r) => !r.gone).sort((a, b) => b.stars - a.stars).map(repoBody);
    return reply(200, { total_count: items.length, incomplete_results: false, items });
  }
  const id = /^\/repositories\/(\d+)$/.exec(path);
  if (id) { const r = byId(Number(id[1])); return r ? ok(repoBody(r)) : reply(404, { message: 'Not Found' }); }
  const m = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(path);
  if (!m) return reply(404, { message: 'Not Found' });
  const r = byName(m[1]!);
  if (!r) {
    const moved = state.names[m[1]!.toLowerCase()];
    return moved && byId(moved) ? reply(301, { message: 'Moved Permanently' }, { location: `http://${req.headers.host}/repositories/${moved}` }) : reply(404, { message: 'Not Found' });
  }
  if (!m[2]) return ok(repoBody(r));
  if (kind === 'release') return r.release ? ok({ id: r.release.id, tag_name: r.release.tag, name: r.release.tag, published_at: r.release.at, body: r.release.body ?? '## 更新\n- 修正', html_url: `https://github.com/${r.full_name}/releases/tag/${r.release.tag}`, prerelease: false }) : reply(404, { message: 'Not Found' });
  if (kind === 'events') return ok(Array.from({ length: r.events ?? 2 }, (_, i) => ({ id: String(r.id * 100 + i), type: i % 2 ? 'WatchEvent' : 'IssuesEvent', created_at: `2026-12-2${i % 9}T08:00:00Z`, payload: i % 2 ? {} : { issue: { title: `<img src=x onerror=alert(1)> 問題 ${i}`, html_url: `https://github.com/${r.full_name}/issues/${i}` } } })));
  if (kind === 'readme') return r.readme === undefined ? reply(404, { message: 'Not Found' }) : ok({ encoding: 'base64', content: Buffer.from(r.readme).toString('base64') });
  return reply(404, { message: 'Not Found' });
}).listen(Number(process.env.FAKE_GITHUB_PORT ?? 4010), '0.0.0.0', () => console.log('fake github ready'));
