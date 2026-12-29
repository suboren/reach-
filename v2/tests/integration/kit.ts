import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

export const APP = 'http://localhost:3000', GH = 'http://127.0.0.1:4010';
export const IDS = { alice: 'aaaaaaaa-0000-4000-8000-000000000001', bob: 'bbbbbbbb-0000-4000-8000-000000000002', mallory: 'cccccccc-0000-4000-8000-000000000003' };
export type User = keyof typeof IDS;
export const local = JSON.parse(execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) as Record<string, string>;

// 直接對本機測試資料庫下 SQL，用來調整時間或檢查寫入結果。
export const sql = (q: string): string => execFileSync('docker', ['exec', '-i', 'supabase_db_repopulse-v2', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-XqAt'], { input: q, encoding: 'utf8' }).trim();
export const github = (state: object) => fetch(GH + '/__control', { method: 'POST', body: JSON.stringify(state) });
export const githubLog = async () => ((await (await fetch(GH + '/__control')).json()) as { log: { path: string; status: number; inm: boolean }[] }).log;

export type R = { id: number; full_name: string; stars: number; forks: number; issues: number; prs: number; [k: string]: unknown };
export const repo = (id: number, full_name: string, more: Partial<R> = {}): R => ({ id, full_name, stars: 100, forks: 10, issues: 7, prs: 3, release: null, ...more });

export async function clean() {
  sql(`delete from tracked_repos; delete from workspaces; delete from preferences; delete from notifications; delete from import_jobs; delete from owner_rate; delete from audit_events; delete from api_cache;
       update api_budget set used = 0, blocked_until = null, window_start = now(), gh_remaining = null;`);
  await fetch(GH + '/__control', { method: 'DELETE' });
}
export const skipCooldown = () => sql(`update tracked_repos set last_attempt_at = last_attempt_at - interval '61 seconds'`);

// 走完真正的登入流程：網站 → 本機 Supabase 登入服務 → 假 GitHub → 回到網站。
export class Client {
  jar = new Map<string, string>();
  cookie = () => [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
  private keep(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [kv, ...rest] = c.split(';'), i = kv!.indexOf('='), name = kv!.slice(0, i), v = kv!.slice(i + 1);
      if (!v || rest.some((x) => /max-age=0/i.test(x))) this.jar.delete(name); else this.jar.set(name, v);
    }
  }
  async raw(path: string, init: RequestInit = {}) {
    const res = await fetch(APP + path, { redirect: 'manual', ...init, headers: { cookie: this.cookie(), ...(init.method && init.method !== 'GET' ? { origin: APP } : {}), ...(init.headers as Record<string, string>) } });
    this.keep(res);
    return res;
  }
  async call(method: string, path: string, json?: unknown) {
    const res = await this.raw(path, { method, ...(json === undefined ? {} : { body: JSON.stringify(json), headers: { 'content-type': 'application/json' } }) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: await res.json().catch(() => null) as any, headers: res.headers };
  }
  get = (p: string) => this.call('GET', p);
  post = (p: string, j?: unknown) => this.call('POST', p, j);
  patch = (p: string, j: unknown) => this.call('PATCH', p, j);
  del = (p: string) => this.call('DELETE', p);
  repos = async () => (await this.get('/api/repos')).body.repos;
  async add(name: string): Promise<string> { const r = await this.post('/api/repos', { name }); if (r.status !== 201) throw new Error(JSON.stringify(r)); return r.body.id; }
  sync = (id: string) => this.post(`/api/repos/${id}/sync`);
  async login(user: User) {
    await github({ user });
    let url = (await this.post('/auth/login')).body.url as string;
    for (let i = 0; i < 5; i++) {
      const res = url.startsWith(APP) ? await this.raw(url.slice(APP.length)) : await fetch(url, { redirect: 'manual' });
      const next = res.headers.get('location');
      if (!next) throw new Error(`login stopped at ${url} ${res.status} ${await res.text()}`);
      url = new URL(next, url).href;
      if (url === APP + '/') return this;
    }
    throw new Error('login loop ' + url);
  }
}
export const login = (u: User) => new Client().login(u);
export const direct = (key: string) => createClient(local.API_URL!, key, { auth: { persistSession: false } });
