import { DbError, rpc } from '../../../../lib/db.ts';
import { GitHub, UpstreamError } from '../../../../lib/github.ts';
import { ApiError, badRequest, body, notFound, only, route, uuid } from '../../../../lib/http.ts';

export const maxDuration = 60;
type Status = { repos: { waiting: number } };
// 每次最多向 GitHub 核對 10 個專案的數字 ID，額度不夠就停下，剩下的留著下次再核對；核對到的在同一次交易寫入。
export const POST = route({ limit: 'import' }, async ({ req, uid }) => {
  const b = await body(req);
  only(b, ['jobId', 'retryPending']);
  const job = uuid(b.jobId);
  if (b.retryPending !== undefined && typeof b.retryPending !== 'boolean') throw badRequest('格式錯誤');
  if (!await rpc('rp_import_status', { p_owner: uid, p_job: job })) throw notFound();
  const todo = await rpc<{ itemId: number; fullName: string; claimedId: number | null }[]>('rp_import_to_verify', { p_owner: uid, p_job: job, p_retry: b.retryPending === true, p_limit: 10 });
  const gh = new GitHub(rpc, AbortSignal.timeout(45000));
  let stopped: { reason: string; retryAt: string | null } | null = null;
  for (const t of todo) {
    let raw = null, reason: string | null = null;
    try { raw = t.claimedId ? await gh.repoByIdentity(t.fullName, t.claimedId) : await gh.repo(t.fullName); } catch (e) {
      if (!(e instanceof UpstreamError)) throw e;
      if (e.code === 'rate_limited' || e.code === 'timeout') { stopped = { reason: e.code, retryAt: e.retryAt }; break; }
      reason = e.code;
    }
    await rpc('rp_import_verified', { p_owner: uid, p_item: t.itemId, p_verified: raw, p_reason: reason });
  }
  const done = await rpc<Status>('rp_import_commit', { p_owner: uid, p_job: job })
    .catch((e) => { throw e instanceof DbError && e.hint === 'limit' ? new ApiError(409, 'repo_limit', '匯入後會超過 200 個專案，沒有寫入任何資料') : e; });
  return { ...done, stopped, more: !stopped && done.repos.waiting > 0 };
});
