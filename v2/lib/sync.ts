import 'server-only';
import type { Rpc } from './db.ts';
import type { RawRepo } from './domain.ts';
import { GitHub, UpstreamError } from './github.ts';

export type SyncResult =
  | { state: 'done'; status: 'complete' | 'partial' | 'failed'; reason: string | null; retryAt: string | null }
  | { state: 'not_found' } | { state: 'superseded' } | { state: 'cooldown'; retryAt: string };

// 先在資料庫取得世代與 60 秒冷卻，再連 GitHub，最後在同一次交易核對世代並寫入。
export async function syncRepo(rpc: Rpc, owner: string, repo: string, known?: RawRepo): Promise<SyncResult> {
  const start = await rpc<{ state: 'ok' | 'not_found' | 'cooldown'; retryAt: string; generation: number; fullName: string; githubId: number }>('rp_begin_sync', { p_owner: owner, p_repo: repo });
  if (start.state === 'not_found') return { state: 'not_found' };
  if (start.state === 'cooldown') return { state: 'cooldown', retryAt: start.retryAt };
  const finish = (status: string, raw: RawRepo | null, captured: string, metrics: unknown, reason: string | null) =>
    rpc<boolean>('rp_finish_sync', { p_owner: owner, p_repo: repo, p_generation: start.generation, p_status: status, p_raw: raw, p_captured: captured, p_metrics: metrics, p_reason: reason });
  try {
    const r = await new GitHub(rpc, AbortSignal.timeout(45000)).collect(start.fullName, start.githubId, known);
    const saved = await finish(r.status, r.raw, r.captured, r.metrics, r.reason);
    return saved ? { state: 'done', status: r.status, reason: r.reason, retryAt: null } : { state: 'superseded' };
  } catch (e) {
    const reason = e instanceof UpstreamError ? e.code : 'internal';
    const saved = await finish('failed', null, new Date().toISOString(), {}, reason);
    if (!(e instanceof UpstreamError)) throw e;
    return saved ? { state: 'done', status: 'failed', reason, retryAt: e.retryAt } : { state: 'superseded' };
  }
}
