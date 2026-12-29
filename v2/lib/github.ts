import 'server-only';
import type { Rpc } from './db.ts';
import { isComplete, issueMetrics, limitDelay, live, parseEvents, parseRelease, parseRepo, unknown } from './domain.ts';
import type { Metrics, RawRepo, Release } from './domain.ts';

type Resource = 'core' | 'search';
export type UpstreamCode = 'rate_limited' | 'not_found' | 'upstream' | 'identity' | 'timeout';
export class UpstreamError extends Error {
  code: UpstreamCode; status: number; retryAt: string | null;
  constructor(code: UpstreamCode, status = 0, retryAt: string | null = null) { super(`GitHub: ${code}`); this.code = code; this.status = status; this.retryAt = retryAt; }
}

// 只連官方 API。測試時可以改到本機迴路位址，其他位址一律不接受。
function apiBase(): URL {
  const t = process.env.GITHUB_API_BASE_FOR_TESTS;
  return new URL(t && /^http:\/\/127\.0\.0\.1:\d+$/.test(t) ? t : 'https://api.github.com');
}
// 有設定 OAuth App 的 client ID/secret 時，用它讀公開資料，額度比匿名高很多。它不帶任何使用者權限。
function credential(): { name: 'anonymous' | 'oauth_app'; auth?: string } {
  const id = process.env.GITHUB_CLIENT_ID, secret = process.env.GITHUB_CLIENT_SECRET;
  return id && secret ? { name: 'oauth_app', auth: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64') } : { name: 'anonymous' };
}
export const credentialName = () => credential().name;

export class GitHub {
  private rpc: Rpc; private signal: AbortSignal | undefined;
  constructor(rpc: Rpc, signal?: AbortSignal) { this.rpc = rpc; this.signal = signal; }

  // map 會把回應整理成要用的欄位；快取存的是整理後的結果。
  async get<T>(path: string, map: (body: unknown) => T, resource: Resource = 'core'): Promise<T> {
    if (!/^\/[^/]/.test(path)) throw new Error('bad path');
    const base = apiBase(), cred = credential();
    let url = new URL(path, base);
    const cacheKey = resource === 'core' ? 'v1:' + path.toLowerCase() : null;
    const cached = cacheKey ? await this.rpc<{ etag: string; body: T } | null>('rp_cache_get', { p_key: cacheKey }) : null;
    for (let hop = 0; hop < 3; hop++) {
      if (url.origin !== base.origin) throw new UpstreamError('upstream');
      const claim = await this.rpc<{ ok: boolean; retryAt?: string }>('rp_claim_budget', { p_credential: cred.name, p_resource: resource });
      if (!claim.ok) throw new UpstreamError('rate_limited', 429, claim.retryAt ?? null);
      const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'RepoPulse-V2', 'X-GitHub-Api-Version': '2022-11-28' };
      if (cred.auth) headers.Authorization = cred.auth;
      if (cached) headers['If-None-Match'] = cached.etag;
      let res: Response;
      const timeout = AbortSignal.timeout(8000);
      try {
        res = await fetch(url, { headers, redirect: 'manual', cache: 'no-store', signal: this.signal ? AbortSignal.any([this.signal, timeout]) : timeout });
      } catch { throw new UpstreamError('timeout'); }
      if ([301, 302, 307, 308].includes(res.status)) {
        const to = res.headers.get('location');
        if (!to) throw new UpstreamError('upstream', res.status);
        url = new URL(to, url);
        continue;
      }
      await this.noteQuota(cred.name, resource, res.headers);
      if (res.status === 304 && cached) return cached.body;
      const body = await res.json().catch(() => null);
      const delay = limitDelay(res.status, res.headers, body?.message);
      if (delay) {
        const until = new Date(Date.now() + delay.ms).toISOString();
        await this.rpc('rp_block_budget', { p_credential: cred.name, p_resource: delay.primary ? resource : null, p_until: until });
        throw new UpstreamError('rate_limited', 429, until);
      }
      if (res.status === 404 || res.status === 451) throw new UpstreamError('not_found', res.status);
      if (!res.ok || body === null) throw new UpstreamError('upstream', res.status);
      let out: T;
      try { out = map(body); } catch { throw new UpstreamError('upstream', res.status); }
      const etag = res.headers.get('etag');
      if (cacheKey && etag) await this.rpc('rp_cache_put', { p_key: cacheKey, p_etag: etag, p_body: out });
      return out;
    }
    throw new UpstreamError('upstream');
  }
  private async noteQuota(cred: string, resource: Resource, h: Headers) {
    const rem = Number(h.get('x-ratelimit-remaining') ?? NaN), limit = Number(h.get('x-ratelimit-limit')), reset = Number(h.get('x-ratelimit-reset'));
    if (Number.isSafeInteger(rem) && limit && reset) {
      await this.rpc('rp_note_quota', { p_credential: cred, p_resource: resource, p_remaining: rem, p_limit: limit, p_reset: new Date(reset * 1000).toISOString() });
    }
  }

  repo(name: string) { return this.get(`/repos/${name}`, parseRepo); }
  // 身分以 GitHub 數字 ID 為準：名稱找不到，或名稱已經換成別的專案時，改用 ID 找。
  async repoByIdentity(name: string, id: number): Promise<RawRepo> {
    let first: unknown;
    try {
      const r = await this.repo(name);
      if (r.githubId === id) return r;
    } catch (e) { if (!(e instanceof UpstreamError) || e.code !== 'not_found') throw e; first = e; }
    try {
      const r = await this.get(`/repositories/${id}`, parseRepo);
      if (r.githubId === id) return r;
    } catch (e) { if (!(e instanceof UpstreamError) || e.code !== 'not_found') throw e; throw first ?? new UpstreamError('identity'); }
    throw new UpstreamError('identity');
  }

  // 每個指標各自成功或失敗；失敗的在這次結果裡就是未知，不拿舊值補。
  async collect(name: string, id: number, known?: RawRepo): Promise<{ raw: RawRepo; captured: string; metrics: Metrics; status: 'complete' | 'partial'; reason: string | null }> {
    const raw = known ?? await this.repoByIdentity(name, id);
    const captured = new Date().toISOString(), now = () => new Date().toISOString();
    let reason: string | null = null;
    const attempt = async <T>(fn: () => Promise<T>): Promise<T | string> => {
      try { return await fn(); } catch (e) {
        if (!(e instanceof UpstreamError)) throw e;
        if (e.code !== 'not_found') reason = reason === 'rate_limited' ? reason : e.code;
        return e.code;
      }
    };
    const q = encodeURIComponent(`repo:${raw.fullName} is:pr is:open`);
    const prs = await attempt(async () => ({ n: await this.get(`/search/issues?q=${q}&per_page=1`, (b) => {
      const d = b as { incomplete_results?: unknown; total_count?: unknown };
      if (d.incomplete_results !== false || !Number.isSafeInteger(d.total_count)) throw new Error('incomplete');
      return d.total_count as number;
    }, 'search') }));
    const issues = typeof prs === 'string' ? { openIssues: unknown<number>(prs), openPRs: unknown<number>(prs) } : issueMetrics(raw.openIssuesTotal, prs.n, now());
    const release = await attempt(() => this.get(`/repos/${raw.fullName}/releases/latest`, parseRelease));
    const events = await attempt(() => this.get(`/repos/${raw.fullName}/events?per_page=20`, (b) => parseEvents(b, raw.fullName)));
    const metrics: Metrics = {
      stars: live(raw.stars, captured), forks: live(raw.forks, captured), ...issues,
      latestRelease: release === 'not_found' ? live<Release>(null, now(), 'not_applicable') : typeof release === 'string' ? unknown(release) : live(release, now()),
      recentActivity: typeof events === 'string' ? unknown(events) : live(events, now()),
    };
    const complete = isComplete(metrics);
    return { raw, captured, metrics, status: complete ? 'complete' : 'partial', reason: complete ? null : reason ?? 'mismatch' };
  }
}
