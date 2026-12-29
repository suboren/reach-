import { rpc } from '../../../../../lib/db.ts';
import { ApiError, notFound, route, uuid } from '../../../../../lib/http.ts';
import { syncRepo } from '../../../../../lib/sync.ts';

export const maxDuration = 60;
export const POST = route<{ id: string }>({ limit: 'github' }, async ({ uid, params }) => {
  const r = await syncRepo(rpc, uid, uuid(params.id));
  if (r.state === 'not_found') throw notFound();
  if (r.state === 'cooldown') throw new ApiError(409, 'cooldown', '剛同步過，同一個專案一分鐘只能同步一次', { retryAt: r.retryAt });
  if (r.state === 'superseded') throw new ApiError(409, 'superseded', '同步期間專案已移除或重新同步，這次結果沒有寫入');
  if (r.status === 'failed' && r.reason === 'rate_limited') throw new ApiError(429, 'rate_limited', 'GitHub 額度暫時用完，請稍後再試', { retryAt: r.retryAt });
  if (r.status === 'failed') throw new ApiError(502, r.reason === 'not_found' ? 'repo_not_found' : 'upstream', r.reason === 'not_found' ? 'GitHub 上找不到這個公開專案，可能已刪除或改成私人' : '現在讀不到 GitHub 的資料');
  return { status: r.status, reason: r.reason };
});
