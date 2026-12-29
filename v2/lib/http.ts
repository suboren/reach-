import 'server-only';
import { randomUUID } from 'node:crypto';
import { appOrigin, session } from './auth.ts';
import { DbError, rpc } from './db.ts';
import { isUuid } from './domain.ts';
import { UpstreamError } from './github.ts';

export class ApiError extends Error {
  status: number; code: string; extra: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
export const badRequest = (m: string) => new ApiError(400, 'bad_request', m);
export const notFound = () => new ApiError(404, 'not_found', '找不到，或你沒有權限');

const LIMITS = { read: [600, 60], write: [120, 60], github: [60, 60], explore: [20, 60], import: [30, 300], export: [20, 300] } as const;
type Options = { limit?: keyof typeof LIMITS; auth?: boolean };
type Ctx<P> = { req: Request; uid: string; params: P; url: URL };

const wait = (iso: unknown) => (typeof iso === 'string' ? Math.max(1, Math.ceil((Date.parse(iso) - Date.now()) / 1000)) : null);

// 所有 API 共用：同源檢查、登入與允許名單、每人使用上限、錯誤格式、request ID、不快取。
export function route<P = Record<string, never>>(options: Options, handler: (c: Ctx<P>) => Promise<unknown>) {
  return async (req: Request, context: { params: Promise<P> }): Promise<Response> => {
    const requestId = randomUUID(), started = Date.now(), url = new URL(req.url);
    let status = 200, code = 'ok', res: Response;
    try {
      const write = req.method !== 'GET' && req.method !== 'HEAD';
      if (write && req.headers.get('origin') !== appOrigin()) throw new ApiError(403, 'bad_origin', '請求來源不正確');
      const me = await session();
      if (!me) throw new ApiError(401, 'unauthorized', '請先登入');
      if (!me.allowed) throw new ApiError(403, 'not_allowed', '這個帳號還沒有使用權限');
      const kind = options.limit ?? (write ? 'write' : 'read'), [max, seconds] = LIMITS[kind];
      if (!await rpc<boolean>('rp_owner_rate', { p_owner: me.userId, p_action: kind, p_max: max, p_seconds: seconds })) {
        throw new ApiError(429, 'too_many_requests', '操作太頻繁，請稍後再試', { retryAfter: seconds });
      }
      const out = await handler({ req, uid: me.userId, params: await context.params, url });
      res = out instanceof Response ? out : Response.json(out);
    } catch (e) {
      const err = toApiError(e);
      status = err.status; code = err.code;
      if (err.code === 'internal' || err.code === 'database') console.error(JSON.stringify({ level: 'error', requestId, code, kind: e instanceof Error ? e.name : 'unknown', db: e instanceof DbError ? e.code : undefined, message: e instanceof DbError ? undefined : e instanceof Error ? e.message : undefined }));
      res = Response.json({ error: { code: err.code, message: err.message, ...err.extra }, requestId }, { status });
      if (typeof err.extra.retryAfter === 'number') res.headers.set('Retry-After', String(err.extra.retryAfter));
    }
    res.headers.set('Cache-Control', 'no-store');
    res.headers.set('X-Request-Id', requestId);
    console.log(JSON.stringify({ level: 'info', requestId, method: req.method, path: url.pathname, status: res.status, code, ms: Date.now() - started }));
    return res;
  };
}
function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  if (e instanceof UpstreamError) {
    if (e.code === 'rate_limited') return new ApiError(429, 'rate_limited', 'GitHub 額度暫時用完，請稍後再試', { retryAt: e.retryAt, retryAfter: wait(e.retryAt) ?? 60 });
    if (e.code === 'not_found') return new ApiError(404, 'repo_not_found', 'GitHub 上找不到這個公開專案');
    return new ApiError(502, 'upstream', '現在連不到 GitHub，請稍後再試');
  }
  if (e instanceof DbError) return new ApiError(500, 'database', '資料庫暫時無法使用');
  return new ApiError(500, 'internal', '伺服器發生錯誤');
}
export function uuid(v: unknown): string {
  if (!isUuid(v)) throw badRequest('識別碼格式錯誤');
  return v;
}
export async function body(req: Request, max = 65536): Promise<Record<string, unknown>> {
  const raw = new TextDecoder().decode(await readLimited(req.body, max));
  let o: unknown;
  try { o = JSON.parse(raw); } catch { throw badRequest('內容不是有效的 JSON'); }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw badRequest('內容格式錯誤');
  return o as Record<string, unknown>;
}
export async function readLimited(stream: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array> {
  if (!stream) throw badRequest('沒有內容');
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); throw new ApiError(413, 'too_large', '內容太大'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
export function only(o: Record<string, unknown>, allowed: string[]) {
  const bad = Object.keys(o).find((k) => !allowed.includes(k));
  if (bad) throw badRequest(`不接受的欄位：${bad.slice(0, 40)}`);
}
